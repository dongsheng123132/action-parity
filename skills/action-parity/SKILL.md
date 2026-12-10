---
name: action-parity
description: Default workflow for new apps and CLIs that must be operable by both humans and AI — one headless Action Core, with GUI, CLI, MCP, and tests as shadows. Also refactors existing GUI Actions so CLI, MCP, and automation share the same execution. | 新 app / 新 CLI 的默认起手式：业务动作只在动作核心里实现一次，GUI、CLI、MCP、测试都只是影子；也用于把已有 GUI 能力拆出无界面核心。
---

# ActionParity Development Skill

Use the project's executable Action Registry and verification commands to add or change business Actions without duplicating behavior across GUI, CLI, or MCP. This skill does not replace UI design or visual testing; it keeps every interface bound to the same headless Action Core.

## When to Use

Use this skill when the task includes any of these:

- scaffold a new app or CLI that should also be callable by AI agents;
- add a CLI, MCP, or API surface to an app that currently only has a GUI;
- add or change a business operation in an ActionParity or ShadowCore project;
- expose an existing GUI capability through CLI, MCP, API, IPC, or automation;
- refactor Tauri, Electron, desktop, or legacy GUI behavior into a headless core;
- fix Action ID, generated Manifest, Binding, or cross-interface drift;
- prove that GUI, CLI, and MCP reach the same execution.

Do not use it for purely visual layout, animation, tab switching, window movement, or other interface-only behavior.

## Default Gate: Before Scaffolding an App or CLI

Every new app or CLI passes this gate first; it is the default, not an optional refactor.

1. **Decide adoption by surface count, not by taste.** If the product will have a second interface (GUI + CLI/MCP/API), or an AI agent must operate it, adopt ActionParity from the first commit: Registry → Action Core → interface shadows. If it is a single-interface throwaway tool, do not adopt — the standard's own pilot data says the first conversion is a net cost that only pays back at the second interface or the first important behavior change.
2. **Start from one vertical slice.** Pick the action a CLI user actually needs, implement it in the Core, then bind the CLI. Do not generate a full Registry from the UI inventory on day one.
3. **A CLI is a shadow, never a second implementation.** It parses arguments, invokes the Action, and renders stdout/stderr. Business rules, authorization, confirmation, idempotency, and state mutation stay in the Core. A CLI that branches on business conditions has forked the behavior.
4. **The AI-facing CLI contract is not defined here.** TTY detection, `--json`, exit codes, and evidence-building rules live in the `ai-cli-design` skill; this skill only guarantees that the CLI reaches the same Action and execution ID as the GUI and MCP.
5. **"Ships with a CLI for AI" is now the baseline expectation.** Adding it at scaffold time costs one binding; adding it after the product ships costs a refactor plus a drift audit.

## Prerequisites

- Work inside the target repository.
- An adopted repository should contain `action-parity.config.json`; an unadopted repository can still be scanned with Doctor.
- Use the host agent's terminal or shell tool to run the CLI.
- Preserve unrelated changes and inspect Git status before editing.

If the profile is missing, run `action-parity doctor . --json` first. Use its observations to classify existing machine surfaces and select one vertical slice. Then read [references/agent-profile.md](references/agent-profile.md) and create the smallest profile that points to real executable commands. Do not mechanically turn every Tauri/Electron command into an Action, and do not invent passing commands or evidence.

If the project has no runtime Registry yet, do not hand-write one. Use the SDK for its language — `action-parity-sdk` for Node, Electron, and TypeScript, or `action-parity-core` for Rust — so the CLI, MCP, IPC, and Manifest are derived from the registration instead of written per interface. Keep the transports as forwarding shims; a transport that branches on an Action ID is a second implementation.

## How to Run

In an unadopted repository, start with:

```text
action-parity doctor . --json
```

Doctor is a read-only structural inventory, not conformance evidence. After an Agent Profile exists, start every Action task with:

```text
action-parity context . --json
```

The JSON envelope's `data` object is the project map. Treat these fields as authoritative:

- `registry.source_paths`: normal edit locations;
- `generated_paths`: never edit directly;
- `actions` and `surfaces`: current protocol inventory;
- `commands`: exact project commands;
- `agent_policy.completion_command`: required final proof.

Commands in the profile are argument arrays. Execute the program and arguments without rewriting them into a different shell pipeline.

## Procedure

1. Inspect `git status` and recent commits. Do not overwrite concurrent work.
2. Run `action-parity context . --json` and stop if the Manifest is invalid for reasons unrelated to the task.
3. Decide whether the requested behavior is a business Action. Pure presentation stays in the interface.
4. Reuse the existing stable Action ID when behavior is unchanged. For a new business capability, add one namespaced Action ID to the Registry.
5. Implement authorization, confirmation, state mutation, and side effects in the headless Action Core. A GUI dialog alone is never a security boundary.
6. Bind GUI, CLI, MCP, and other required surfaces to that Action. Keep interface code limited to input collection, invocation, and presentation.
   If the Action is not really exposed on every registered Surface, declare its explicit Surface subset in the Registry. Never generate a Binding for a UI or MCP tool that does not exist.
7. Give GUI controls a stable semantic identifier such as `data-action-id` or an automation/accessibility ID.
8. Run the profile's `generate` command. Use generated Action constants and input/output types in TypeScript; never repeat raw Action ID strings when the generated client exists. Do not hand-edit any path listed in `generated_paths`.
9. Run `generate_check`. A drifted or missing generated artifact is a failure.
10. Add or update executable Binding observations. Every required surface must show the request execution ID reaching the same core execution ID.
11. Run `verify_changed` when the profile provides it; otherwise run `verify`.
12. Run the project's normal focused tests, then broader tests in proportion to risk.

## Shipping a CLI by default

When the task is "give this app a CLI" rather than one Action, apply the
[`cli-min` profile](https://github.com/dongsheng123132/action-parity/blob/main/docs/CLI-PROFILE.md). The minimum is:

- a stable entry point and `--version --json` with the application and manifest
  versions (toolchain version only when a toolchain generated the project);
- non-interactive `action list`, `describe`, `manifest`, and `run`;
- one envelope, `{ok, execution_id, data, error, meta}`, for success and failure;
- exit `1` for runtime failure and `2` for invalid usage;
- `--yes` as the only CLI confirmation channel; `input.confirm` does not count;
- large or sensitive input through a file or stdin, never argv;
- the complete manifest, with a binding for every Action on each required
  Surface — no silent projection of a subset;
- the L0–L8 matrix in the profile run against the shipped artifact.

Keep the CLI a forwarding shim. If it starts deciding policy, the second
implementation is back.

## Quick Reference

```text
Discover project     action-parity context . --json
Inventory unadopted  action-parity doctor . --json
Static declarations action-parity validate <manifest> --json
Executable evidence action-parity verify <manifest> --plan <plan> --json
Generated drift     run commands.generate_check from the project profile
```

## Pitfalls

- Never create separate GUI and CLI business implementations.
- Never copy Rust Action IDs into TypeScript when `action-client.ts` is generated; import `ACTION` and the typed client.
- Never treat a Tauri or Electron webview bridge as an externally reachable Agent interface.
- Never claim a named test is verified evidence until `verify` executes it.
- Never bypass core authorization or confirmation from a machine surface.
- Never hide a parity failure by demoting a required surface without a stated exception.
- Never put secrets in stdout, command arguments, evidence output, or generated examples.
- Do not read the full specification by default. Load only the relevant section when a validator code or architectural decision requires it.

## Verification

Work is complete only when all of these are true:

- the Registry is the only business implementation;
- generated files match the Registry;
- required surfaces bind the same Action ID;
- executable observations carry the same execution ID into the core;
- the profile's completion command exits successfully;
- for CLI adoption, the `cli-min` checklist and its L0–L8 tests pass against the
  shipped artifact;
- the final report names the Action IDs changed, commands executed, and remaining unverified surfaces.
