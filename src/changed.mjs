import path from "node:path";
import { realpath } from "node:fs/promises";
import { runCommand } from "./exec.mjs";

/**
 * Decide which Actions a working-tree change can affect.
 *
 * The rule this module exists to enforce: work is skipped only when the plan
 * proves it is safe to skip. A changed file that cannot be attributed to an
 * Action widens the run back to everything. Narrowing by accident would let a
 * scoped pass stand in for evidence it never produced.
 */
export async function resolveChangedScope(manifest, plan, options = {}) {
  // Every path below is compared for equality or made relative to another. Git
  // reports physical paths (on macOS `/var` arrives as `/private/var`) while the
  // caller's paths keep whatever symlinked spelling it was handed. Comparing the
  // two spellings directly makes every file look unattributable, which silently
  // widens every run -- safe, but it destroys the narrowing this module exists
  // for. Canonicalizing both sides once, here, keeps the comparisons meaningful.
  const planDirectory = await canonicalPath(path.resolve(options.planDirectory ?? process.cwd()));
  const manifestPath = await canonicalPath(path.resolve(options.manifestPath));
  const planPath = options.planPath ? await canonicalPath(path.resolve(options.planPath)) : null;
  const base = options.base ?? "HEAD";

  const git = await changedFiles(planDirectory, base);
  if (git.error) {
    return {
      mode: "changed",
      base,
      error: git.error,
      full: true,
      full_reason: git.error,
      changed_files: [],
      affected_action_ids: [],
      unattributed_files: [],
      tests: []
    };
  }

  const allActionIds = manifest.actions.map((action) => action.id);
  const ignore = (plan.scope_ignore ?? []).map((pattern) => globToRegExp(pattern));
  const sources = plan.sources ?? {};
  const declaredSourceIds = Object.keys(sources);

  const testRefToActions = new Map();
  for (const action of manifest.actions) {
    for (const binding of action.bindings) {
      if (!binding.test) continue;
      if (!testRefToActions.has(binding.test)) testRefToActions.set(binding.test, new Set());
      testRefToActions.get(binding.test).add(action.id);
    }
  }

  // Test refs get the same canonical treatment as the paths they are compared
  // against, so a symlinked spelling of the plan directory cannot hide a match.
  const canonicalTestRef = new Map();
  for (const ref of testRefToActions.keys()) {
    canonicalTestRef.set(await canonicalPath(path.resolve(planDirectory, ref)), ref);
  }

  const affected = new Set();
  const unattributed = [];
  const attribution = [];
  let full = false;
  let fullReason = null;

  for (const absolute of git.files) {
    const relativeToPlan = toPosix(path.relative(planDirectory, absolute));

    // Order matters: ignore patterns exist so docs churn does not trigger runs,
    // but the plan, the Manifest, and declared test files are load-bearing for
    // the scope decision itself. An ignore pattern that happens to match one of
    // them must not silently produce a zero-action scoped pass, so every
    // attribution branch below is checked before scope_ignore gets a vote.

    if (planPath && absolute === planPath) {
      full = true;
      fullReason = "the verification plan changed, so every Binding is measured differently";
      attribution.push({ file: relativeToPlan, via: "plan", action_ids: allActionIds });
      continue;
    }

    if (absolute === manifestPath) {
      const manifestScope = await manifestActionDelta(manifestPath, base, manifest, planDirectory);
      if (manifestScope.full) {
        full = true;
        fullReason = manifestScope.reason;
      } else {
        for (const id of manifestScope.action_ids) affected.add(id);
      }
      attribution.push({
        file: relativeToPlan,
        via: "manifest",
        action_ids: manifestScope.full ? allActionIds : manifestScope.action_ids
      });
      continue;
    }

    // Sources and test references are not exclusive: a declared test file that
    // also matches another Action's source glob must reach both Actions, not
    // let whichever branch is checked first swallow the other.
    const matchedSourceIds = declaredSourceIds.filter((id) =>
      (sources[id] ?? []).some((pattern) => globToRegExp(pattern).test(relativeToPlan))
    );
    const testRef = canonicalTestRef.get(absolute) ?? null;
    if (matchedSourceIds.length > 0 || testRef) {
      const viaTest = testRef ? [...testRefToActions.get(testRef)] : [];
      const ids = [...new Set([...matchedSourceIds, ...viaTest])];
      for (const id of ids) affected.add(id);
      attribution.push({
        file: relativeToPlan,
        via: matchedSourceIds.length > 0 && viaTest.length > 0 ? "sources+test" : matchedSourceIds.length > 0 ? "sources" : "test",
        action_ids: ids
      });
      continue;
    }

    if (ignore.some((pattern) => pattern.test(relativeToPlan))) {
      attribution.push({ file: relativeToPlan, via: "ignored", action_ids: [] });
      continue;
    }

    unattributed.push(relativeToPlan);
    attribution.push({ file: relativeToPlan, via: "unattributed", action_ids: [] });
  }

  if (unattributed.length > 0 && !full) {
    full = true;
    fullReason = `${unattributed.length} changed file(s) could not be attributed to an Action`;
  }

  const affectedIds = full ? allActionIds : [...affected];
  const requiredTests = new Set();
  for (const action of manifest.actions) {
    if (!affectedIds.includes(action.id)) continue;
    for (const binding of action.bindings) {
      if (binding.test) requiredTests.add(binding.test);
    }
  }

  return {
    mode: "changed",
    base,
    error: null,
    full,
    full_reason: fullReason,
    changed_files: git.files.map((file) => toPosix(path.relative(planDirectory, file))),
    attribution,
    unattributed_files: unattributed,
    affected_action_ids: affectedIds.sort(),
    skipped_action_ids: allActionIds.filter((id) => !affectedIds.includes(id)).sort(),
    tests: [...requiredTests].sort()
  };
}

/**
 * Files changed against `base`, plus anything uncommitted or untracked. A quick
 * loop is run on a dirty tree, so a committed-only diff would miss the edit the
 * developer is actually asking about.
 */
async function changedFiles(cwd, base) {
  try {
    const root = await runCommand(["git", "rev-parse", "--show-toplevel"], { cwd, timeoutMs: 5_000 });
    if (root.exit_code !== 0) return { error: "not a git repository", files: [] };
    const repoRoot = await canonicalPath(root.stdout.trim());

    const diff = await runCommand(
      // --no-renames keeps a move as delete+add. With rename detection the old
      // path disappears from the file list, so moving an implementation into an
      // ignored directory (or out of one) could hide the deletion from
      // attribution; both endpoints must be attributed instead.
      // -z keeps paths raw: without it git wraps any path containing a space --
      // and, under the default core.quotePath, any non-ASCII character -- in
      // C-style quotes, and the quoted spelling matches no glob.
      ["git", "diff", "--no-renames", "--name-only", "-z", base],
      { cwd, timeoutMs: 15_000 }
    );
    if (diff.exit_code !== 0) {
      return { error: `git diff against ${base} failed`, files: [] };
    }
    const status = await runCommand(["git", "status", "--porcelain", "-z"], { cwd, timeoutMs: 15_000 });
    if (status.exit_code !== 0) return { error: "git status failed", files: [] };

    const names = new Set();
    for (const record of diff.stdout.split("\0")) {
      if (record) names.add(record);
    }
    // -z status records are "XY <path>", and a rename or copy is followed by a
    // separate NUL-terminated record holding the original path.
    const fields = status.stdout.split("\0");
    for (let index = 0; index < fields.length; index += 1) {
      const record = fields[index];
      if (!record) continue;
      const code = record.slice(0, 2);
      const name = record.slice(3);
      if (name) names.add(name);
      if (code.includes("R") || code.includes("C")) {
        const original = fields[index + 1];
        if (original) {
          names.add(original);
          index += 1;
        }
      }
    }
    return {
      error: null,
      files: [...names].map((name) => path.resolve(repoRoot, name)).sort()
    };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error), files: [] };
  }
}

/**
 * Which Actions changed in the Manifest itself. Anything outside the action
 * list -- surfaces, spec version, application identity -- widens to a full run,
 * because those change what every Binding is measured against.
 */
async function manifestActionDelta(manifestPath, base, current, cwd) {
  const relative = await runCommand(["git", "ls-files", "--full-name", "-z", manifestPath], {
    cwd,
    timeoutMs: 5_000
  });
  // -z so a Manifest path with a space or non-ASCII character is not quoted.
  const tracked = (relative.stdout.split("\0")[0] ?? "").trim();
  if (relative.exit_code !== 0 || !tracked) {
    return { full: true, reason: "the Manifest is not tracked, so no base version exists", action_ids: [] };
  }
  const show = await runCommand(["git", "show", `${base}:${tracked}`], { cwd, timeoutMs: 10_000 });
  if (show.exit_code !== 0) {
    return { full: true, reason: `no Manifest at ${base} to compare against`, action_ids: [] };
  }
  let previous;
  try {
    previous = JSON.parse(show.stdout);
  } catch {
    return { full: true, reason: "the Manifest at the base revision is not valid JSON", action_ids: [] };
  }

  // Anything outside the action list -- surfaces, spec version, application
  // identity, state declarations, conformance targets -- changes what every
  // Binding is measured against, so any top-level difference beyond `actions`
  // widens to a full run. Comparing only a hand-picked subset would let a
  // changed shared-state declaration pass as an empty scoped run.
  const withoutActions = (manifest) => {
    const copy = {};
    for (const key of Object.keys(manifest ?? {}).sort()) {
      if (key !== "actions") copy[key] = manifest[key];
    }
    return copy;
  };
  if (JSON.stringify(withoutActions(previous)) !== JSON.stringify(withoutActions(current))) {
    return { full: true, reason: "the Manifest changed outside its action list", action_ids: [] };
  }

  const previousById = new Map((previous.actions ?? []).map((action) => [action.id, action]));
  const currentById = new Map(current.actions.map((action) => [action.id, action]));
  for (const id of previousById.keys()) {
    if (!currentById.has(id)) {
      return { full: true, reason: `Action ${id} was removed`, action_ids: [] };
    }
  }

  const changed = [];
  for (const [id, action] of currentById) {
    const before = previousById.get(id);
    if (!before || JSON.stringify(before) !== JSON.stringify(action)) changed.push(id);
  }
  return { full: false, reason: null, action_ids: changed };
}

/**
 * A deliberately small glob: `**` spans directories, `*` and `?` stay inside a
 * segment. Patterns are matched against plan-relative POSIX paths.
 */
export function globToRegExp(pattern) {
  let source = "";
  const normalized = toPosix(pattern);
  for (let index = 0; index < normalized.length; index += 1) {
    const character = normalized[index];
    if (character === "*") {
      if (normalized[index + 1] === "*") {
        const skipSlash = normalized[index + 2] === "/";
        source += skipSlash ? "(?:.*/)?" : ".*";
        index += skipSlash ? 2 : 1;
      } else {
        source += "[^/]*";
      }
    } else if (character === "?") {
      source += "[^/]";
    } else {
      source += character.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${source}$`);
}

function toPosix(value) {
  return value.split(path.sep).join("/");
}

/**
 * The physical spelling of a path, falling back to the given one when it cannot
 * be resolved (a path that does not exist yet is still useful for comparison as
 * long as both sides agree on it).
 */
async function canonicalPath(value) {
  try {
    return await realpath(value);
  } catch {
    return value;
  }
}
