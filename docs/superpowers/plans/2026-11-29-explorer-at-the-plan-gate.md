# PATH explorer v2 in CASE's Plan stage (slice 19) Implementation Plan

> For agentic workers: use superpowers:subagent-driven-development. Steps use checkbox syntax.

**Goal:** At the plan gate the person sees PATH's explorer workbench (three columns; All/Layers/Path views; category and real-field choosers; final plan with summary and gate markers) pre-filled with the agent's proposed starts, goals and routes. They add or remove starts and goals (categories or `source.table.column`), pick a path per goal, and apply; the result is a new person-authored `plan.proposed`, which they accept exactly as today (person-only, seats, budgets for non-free steps).

**Architecture:** PATH's pure planner runs on CASE's server; the browser draws with CASE-side views. One new entry payload shape (new optional fields), no new entry type. Details: `case-explorer-briefs/rulings.md` (R1-R11). Constraints: `case-explorer-briefs/global-constraints.md`.

**Tech Stack:** Bun, TypeScript strict, `bun test`, happy-dom. PATH v0.8.0 by git tag.

## How the hard questions are answered

1. **Reuse vs CASE-side.** Pure modules reused (R1); DOM CASE-side. Reason: PATH's views are bound to its Api (has `run`), Store and css, and are outside `pivot/web`.
2. **Mapping, both ways (R3-R8).** `Plan -> ExplorerEdit` (pre-fill) and `ExplorerEdit -> Plan` live in `src/pipeline/explorer.ts`. Steps are built through the existing `hopStep` (exported) from the `ExploreHop` (which extends `Hop`), so a step for an unchanged route is byte-identical to the planner's. Round-trip test: for the stack's and sample's plans, `planFromEdit(prefillOf(plan))` has the same steps (ids, pivots, values, free, weight, pins) as `plan`; only `id` and `explorer` differ.
3. **What the agent proposes and how it shows.** Same planner output as today (R3). The panel opens with the derived starts/goals chosen and each sub-goal's route already in the final plan, badged "agent"; a pick the person adds is badged "you"; a removed agent pick is listed struck through until Apply. `Plan.explorer.basis` names the plan edited.
4. **Gates and budgets (R9).** The final plan shows the PATH summary line plus "N need a budget" (= non-free steps). Apply writes the proposal; the Steps lens (unchanged accept UI) takes the budgets and seats.
5. **Ledger.** `plan.proposed` gains `plan.explorer?` and `steps[].via?`. Old ledgers unchanged; fold's `isPlan` tolerates extras; replay == live; `verify` unchanged (a human `plan.proposed` before `plan.accepted` is already legal).
6. **Safety.** Command is human-only, at the plan gate with status proposed, refused in a probe child, refused when `basis` is not the current plan ("a newer plan arrived"). Planning endpoints are read-only; no lookup runs before acceptance.

## What can run in parallel

| Wave | Tasks |
|---|---|
| 1 | Task 1 (pins, PATH 0.8.0, shared types) |
| 2 | Task 2 (server: mapping, command, endpoints) ∥ Task 3 (web panel, built against the Task 1 types and fixtures) |
| 3 | Task 4 (acceptance, boundaries, docs, 0.20.0) |

Disjoint files in wave 2: Task 2 touches `src/pipeline/*`, `src/server/*`, `src/core/state/run.ts`, `src/core/types.ts` (only the two optional fields, added in Task 1); Task 3 touches `src/web/*` only.

## File Structure

| File | Change |
|---|---|
| `src/core/explorer.ts` | new (Task 1): types only: `ExplorerStartIn`, `ExplorerPickIn`, `ExplorerEdit`, `ExplorerPrefill`, `ExplorerExploreReq`, `PlanExplorerNote` |
| `src/core/types.ts` | `Plan.explorer?`, `PlanStep.via?` (Task 1) |
| `package.json`, `bun.lock`, `README.md`, seam + version tests | pin v0.8.0 (Task 1) |
| `src/pipeline/explorer.ts` | new (Task 2): `prefillOf`, `planFromEdit` |
| `src/pipeline/plans.ts` | export `hopStep`; add `proposeExplorerPlan` (Task 2) |
| `src/pipeline/engine.ts`, `contract.ts`, `src/server/plan-commands.ts` or `commands.ts`, `app.ts` | command `propose_explorer_plan`; `GET /api/explorer/graph`, `GET /api/explorer/prefill`, `POST /api/explorer/explore` (Task 2) |
| `src/web/panels/explorer.ts`, `explorer-canvas.ts`, `explorer-state.ts`, `style.css`, `lenses/steps.ts` | the panel and its entry in the Steps lens (Task 3) |
| `tests/...`, `docs/`, `README.md`, `package.json` version | Task 4 |

## Task 1: Pins before any change, PATH v0.8.0, shared types

Brief: `case-explorer-briefs/task-1-brief.md`. Files: `tests/pipeline/plan-goldens.test.ts` (new), `tests/fixtures/plan-goldens/*.json` (new), `src/core/explorer.ts`, `src/core/types.ts`, `package.json`, `bun.lock`, `README.md`, `tests/repo/pivot-seam.test.ts`, `tests/synth/build.test.ts`, `tests/synth/stack.acceptance.test.ts`.
- [ ] T0 goldens on v0.7.0: `buildPlan` output (sample and stack catalogues, a route plan, a playbook plan, a profile plan), the `plan.proposed`/`plan.accepted` payload canonical hashes of a seeded case, `/api/routes` output, `verify` of the seeded ledger. Commit. They pass on 0.7.0 (they are pins, not RED).
- [ ] Add `Plan.explorer?`, `PlanStep.via?`, and `src/core/explorer.ts` types. Goldens still pass byte for byte.
- [ ] RED: update the seam test and version asserts to 0.8.0 (`PIVOT_VERSION === "0.8.0"`, `pkg.dependencies`, `setup.pivot`, README tag); fail on 0.7.0. Then `bun add github:homelab-next/PATH#v0.8.0`, lock updated, tests GREEN. Seam test: add the allowed-deep-module list assertion (loaded set contains `plan/explore`, `plan/finalplan`... and still no `run/`, `service/`, `cli/`, `index.ts`).
- [ ] Goldens unchanged after the pin (the proof that 0.8.0 changes nothing here); only the `pivot` version strings move.

## Task 2: Server: mapping, command, endpoints

Brief: `case-explorer-briefs/task-2-brief.md`. Files: `src/pipeline/explorer.ts`, `src/pipeline/plans.ts`, `src/pipeline/engine.ts`, `src/pipeline/contract.ts`, `src/server/commands.ts` (or `plan-commands.ts`), `src/server/app.ts`, `src/server/explorer.ts`, `src/core/state/run.ts` (only if `isPlan` rejects extras), tests under `tests/pipeline/explorer*.test.ts`, `tests/server/explorer*.test.ts`.
- [ ] RED then GREEN: `prefillOf` (starts, goals, picks, opaque playbook steps), `planFromEdit` (R5-R8 validation, every refusal sentence), round-trip equality, step identity with the planner's, column start and mixed goals, a refused route not offered by `explore`.
- [ ] RED then GREEN: `proposeExplorerPlan` and the command: human only; not at the gate; not status proposed; probe child; stale basis; empty picks; unknown pivot/goal; value not matching type; writes one `plan.proposed` human actor; `replay == live`; `verify` ok; then `accept_plan` with budgets/seats on the new plan works and a non-free step without budget is still refused to run.
- [ ] RED then GREEN: endpoints are read-only (ledger unchanged after calls), need the same read role as `/api/routes`, graph equals `explorerGraph(registry)`, explore equals `explore()` on the case's window, caps from `EXPLORE_CAPS` give a sentence not a crash.

## Task 3: Web: the explorer panel in the Steps lens

Brief: `case-explorer-briefs/task-3-brief.md`. Files: `src/web/panels/explorer.ts`, `src/web/panels/explorer-canvas.ts`, `src/web/panels/explorer-state.ts`, `src/web/style.css`, `src/web/api.ts`, `src/web/lenses/steps.ts`, `tests/web/explorer-*.test.ts`.
- [ ] RED then GREEN, with fixtures from Task 1 types (a literal `ExplorerGraph`, `ExplorerPrefill`, `ExplorePlan` in `tests/web/explorer-fixture.ts`): state module (starts/goals add/remove of either kind, picks, hop-by-hop chain via `taken`, `assemblePlan` summary, dirty vs agent's, view state in storage with try/catch).
- [ ] RED then GREEN: the DOM: three columns; chooser lists each category with its real fields grouped under it (searchable); All/Layers (depth control)/Path views; badges agent/you; gate marker; summary line plus "N need a budget"; Apply calls `propose_explorer_plan`; shown only at the plan gate for a person, read-only otherwise and in replay; no innerHTML; hostile catalogue text is escaped.
- [ ] Steps lens: an "Edit in explorer" toggle at the gate; the accept UI unchanged beneath; after Apply the Steps list shows the new plan (with `via` columns and a gate tag).

## Task 4: Acceptance on the stack, boundaries, docs, 0.20.0

Brief: `case-explorer-briefs/task-4-brief.md`. Files: `tests/synth/explorer.acceptance.test.ts`, `tests/repo/*`, `README.md`, `docs/*`, `package.json`, `tests/web/browser-explorer.test.ts` (Chromium, if the existing browser tests run in this environment; else happy-dom only and say so).
- [ ] RED then GREEN, on the stack synthetic company with a scripted planner: agent proposes; person adds an email start and a column goal, picks a path, Apply, accepts with a budget on the one costly step; the run executes only through `runQuery`; the ledger has one human `plan.proposed`, one `plan.accepted`; replay == live; verify ok.
- [ ] Boundaries: probe child untouched (code accepts free steps of the agent plan, refuses the explorer command); seats still required where the gate has a rule; judge blindness test still passes; old-ledger fixtures verify; seam test; synthetic-only scan; privacy scan of the diff.
- [ ] Docs (explorer in the guide, rulings R1-R11), README, version 0.20.0, ledger of the build.

## Review Focus

1. The client never supplies evidence, cost or gate; the server rebuilds them.
2. Round-trip: an unedited pre-fill re-proposes identical steps.
3. Byte identity of every pre-slice output (goldens unchanged except `pivot` version strings).
4. No `pivot` index or run/service import; no lookup before acceptance.
5. Escaping; replay and read-only modes.
