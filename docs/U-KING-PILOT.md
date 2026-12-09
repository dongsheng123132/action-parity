# U-King ActionParity Pilot

> Status update, 2026-12-09: this document began as a pre-implementation plan. U-King is a Tauri application, not Electron, and it now has 89 host Actions shared by GUI, generic CLI, and MCP, with 89 CLI/MCP bindings and 23 verified GUI bindings. The measured current baseline and revised priorities are in [REAL-PROJECT-BASELINE.zh-CN.md](REAL-PROJECT-BASELINE.zh-CN.md); the machine-surface contract is in [CLI-PROFILE.md](CLI-PROFILE.md). The phases below remain as the historical safety and evidence checklist. Earlier 46-Action / 21-binding figures describe the 2026-08 pilot and are kept as history.

U-King is the first reference implementation for ActionParity.

The pilot must improve real release confidence; it is not only a documentation example.

## Objectives

1. Make the existing Tauri GUI inspectable and operable through Windows UI Automation.
2. Extract a small set of business actions from GUI event handlers.
3. Expose those actions through GUI, CLI, MCP, and tests.
4. Prove cross-surface state synchronization.
5. Publish a reproducible ActionParity report.

## Safety boundary

The pilot MUST run against isolated U-King data and configuration.

It MUST NOT:

- alter a customer's real OpenClaw configuration;
- stop or replace a real production gateway;
- perform an actual upgrade;
- delete real logs or credentials;
- silently disable security controls.

Use a dedicated test home, deterministic fixture data, mock providers where practical, and an explicit test gateway port.

## Phase A — GUI automation baseline

Before refactoring, launch U-King and inspect it with Microsoft WinApp CLI:

```powershell
winapp ui status -a U-King --json
winapp ui inspect -a U-King --interactive
winapp ui screenshot -a U-King --output artifacts/uking-home.png
```

Record:

- number of visible meaningful controls;
- number with stable accessible names;
- number with unique stable automation identifiers;
- controls exposed only as anonymous containers;
- controls requiring coordinate clicks;
- critical workflows currently testable.

For Electron markup:

- use semantic HTML controls;
- give icon-only controls accessible names;
- maintain correct roles and focus behavior;
- avoid click-only `div` elements;
- expose enabled, selected, expanded, and value state;
- assign stable test identifiers without coupling tests to layout.

## Phase B — Action inventory

Create an inventory with:

```text
Action ID
User intent
Current GUI control
Current implementation location
Inputs
Outputs
Side effects
Risk
Rollback
Required surfaces
Tests
```

Classify presentation-only interactions separately.

## Phase C — First vertical slice

Implement these lower-risk actions first:

```text
environment.diagnose
gateway.status
gateway.start
gateway.stop
provider.test
logs.export
```

Each Action must:

- run without the GUI;
- return structured results;
- use isolated test state;
- emit an execution ID;
- declare timeout and cancellation behavior;
- produce testable state transitions;
- have GUI and CLI bindings;
- gain an MCP binding after the core behavior stabilizes.

## Phase D — Adapter shape

Recommended conceptual layout:

```text
packages/
  action-core/
    registry
    actions
    state
    events
    policy
  action-cli/
  action-mcp/
  action-electron/
  action-tests/
```

The exact folders may differ. The invariant is that the Electron handlers, CLI commands, and MCP tools remain thin adapters.

## Phase E — Tests

### Core test

Invoke `environment.diagnose` directly with fixture state and validate its schema and findings.

### Binding test

Invoke the GUI diagnosis control and prove that `environment.diagnose` is recorded with the resulting execution ID.

### Cross-surface test

Start the test gateway through CLI and observe running state in the open GUI.

### Real-GUI test

Use WinApp CLI or Appium to:

- launch U-King;
- reach the diagnosis page;
- invoke diagnosis;
- inspect progress and final result;
- capture screenshot evidence;
- verify accessible state.

### Failure test

Inject a known invalid provider configuration and prove GUI, CLI, and MCP receive the same stable error code and remediation data.

## Metrics

Publish before-and-after:

- strict ActionParity score;
- headless action coverage;
- stable GUI selector coverage;
- test duration;
- flake rate across repeated runs;
- number of screenshot-only steps;
- mean time to locate a failed layer;
- number of duplicated implementations removed.

## Exit criteria

The first pilot milestone is complete when:

- at least six actions satisfy AP-2;
- at least three satisfy AP-3;
- critical GUI bindings have stable semantic selectors;
- one cross-surface state synchronization test passes repeatedly;
- one clean Windows machine reproduces the report;
- no test touches real user state;
- the report and lessons are published.

## 2026-12-09 conformance pass (current)

U-King's public repository is now the source of truth:
[github.com/dongsheng123132/u-king](https://github.com/dongsheng123132/u-king). The
current registry has 89 Actions:

- 62 `runtime.*`, 19 `browser.*`, 7 `doc.*`, 1 `media.*`;
- 38 read, 48 write, 3 destructive; 38 require confirmation; all declare
  idempotent; 9 emit progress;
- 89 CLI bindings and 89 MCP bindings; 23 verified GUI bindings; 0 stale;
- `action conformance`: 72 pass, 0 fail, 17 skip, 5 not-ready.

Four gaps found while checking the CLI against Manifest `0.5.0` were fixed in the
application rather than documented as exceptions:

1. **Result envelope.** `action run` success returned raw action data while
   failure returned `{ok:false,error}`. Both now return
   `{ok, execution_id, data, error, meta}`; the execution ID is shared by the
   audit record and any upstream idempotency key.
2. **Exit codes.** Every `action run` error exited `2`. Runtime failures now exit
   `1`; invalid usage (`unknown_action`, `invalid_input`,
   `confirmation_required`) exits `2`.
3. **MCP surface.** `mcp serve` existed but the manifest declared only `desktop`
   and `cli`. The manifest now declares an `mcp` surface and generates
   `mcp:tool/<name>` bindings for every Action. The validator requires a binding
   for every Action on a surface declared `required_for_parity: true`; declaring
   the surface without the bindings invalidates the whole manifest.
4. **Projected manifest.** The checked-in file contained 63 Actions while
   `action manifest` returned 89: the generator silently kept only
   `runtime.*`, `media.*`, and `target.*`. The file now contains all 89, so a
   file-based agent sees the same Action ID set as a CLI-based one.

Remaining gaps are tracked rather than hidden: MCP tool results still carry raw
action data inside a content block instead of the envelope; 
`generated_from.revision` is the application version rather than a source
revision; and 66 Actions have no GUI binding yet (some are intentionally
CLI/agent-only). See [CLI-PROFILE.md §10](CLI-PROFILE.md#10-reference-implementation-u-king)
for the evidence and commands.

