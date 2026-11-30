# Triggers, recurrence and a simulated clock (slice 20) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development or superpowers:executing-plans. Steps use checkbox syntax.

**Goal:** Cases start on their own, on the record, and the synthetic company has a calendar. CASE 0.22.0 adds the roadmap's P6: loop `triggers` (schedule, event, manual, in the agent-file design's vocabulary), linked runs that bind the previous run's last published product as their baseline, a standing budget granted by a person at a plan gate, deadline clocks, and a simulated clock that clamps every query window in synthetic setups. Two report kinds, status-report (ST) and sitrep (SR); loops #38 (posture report), #16 reduced to a weekly VM report, and #20 (warning watch). After it: in a stack setup a simulated month in which closed alert groups open triage cases as time passes, weekly posture and VM reports diff against last week in code, and a warning is scored on lead time, every run stopping at its gates for a person or, in a synthetic setup, a persona.

**Architecture:** One repository (CASE, branch `slice-20-triggers` off main e39a8c1; PATH stays v0.8.3). The clock is a synthetic-only option of the workbench (`sim_clock`), recorded per case (`clock.bound`) and per query (`clamped` inside `query.issued`), so verify recomputes every clamp from the entry's own time. Triggers are a pure fold (declared occurrences minus fired ids) executed by a tick that makes each new case in ONE commit (`case.created`, `clock.bound`, `trigger.fired`, the baseline blob) and starts its run to its first gate. The previous case is told by `trigger.followed` (the slice 19 sender-settle pattern). A standing budget is `standing.granted` (in the grantor's `plan.accepted` commit), `bound` and `drew` (in the later case's commits) and `settled`/`revoked` (in the grantor's ledger). A deadline is `deadline.started/met/lapsed`; lapse may fire a declared notify. Nothing here passes a gate.

**Tech Stack:** Bun 1.3.14, TypeScript 7 (strict), `bun test`, `bun:sqlite`. No new dependency.

**Inputs:** the owner's roadmap (section 4 P6; section 3 kinds ST and SR; section 2 loops #38, #20, #16, #17; section 6 slice 20 and its "After it"; section 7 open questions); the homelab-next agent-file design (its `triggers`: `schedule` with `oncalendar`, `priority`, `coalesce`, `event` a subject, `inbox` a lane, `manual`; the stage shape of CASE's `kind: loop`; the schedule table's `cron`, `oncalendar`, `priority`, `coalesce`; `overlap` in the agent's `runtime`); CASE at e39a8c1 and the slice 19 plan as the style model. Decisions: `slice-20-briefs/rulings.md`; limits and process: `global-constraints.md`; each task's brief: `task-N-brief.md`.

## Global Constraints
Full list: `global-constraints.md`. In short: only a person passes a gate (persona only in synthetic setups, `simulated`); a trigger, tick, clock, standing budget or lapse never passes, signs, accepts or publishes; a standing budget is person-only, bounded, recorded and revocable; the sim clock exists only in synthetic setups and every clamp is recorded; replay == live (a second tick fires nothing); verify recomputes and each check has forgery tests with recomputed hashes; judge blind; every addition optional so old ledgers, goldens and score sheets are byte-identical; the generic overlay unchanged; synthetic only; anything written together is one commit. Tests: real RED, `state.skipped` `[]`, no waits, nothing left running, temp folders by exact path.

## Tasks and order

| # | Task | Wave | Mechanical? | Consumes |
|---|---|---|---|---|
| 1 | Sim clock, window clamping, `clock.bound`, `synth clock`, verify | 1 | no | none |
| 2 | Triggers, firing, linked runs with a bound baseline, `synth clock run`, verify | 2 | no | 1 |
| 3 | Standing budget (A), deadline clocks (B), verify | 3 | no | 1, 2 |
| 4 | ST and SR kinds, code-computed metrics, the `lead` part | 3 (parallel with 3 in a second worktree) | no | 1, 2 (`baselineOf`) |
| 5 | Stack loops, simulated-month acceptance, known answers; then documents, 0.22.0, privacy scan | 4 | Part A no; **Part B yes (cheaper model)** | 1 to 4 |

Tasks 3 and 4 touch different files except `src/core/types.ts`, `src/core/verify.ts` and `src/core/state/index.ts` (different regions): two worktrees merged by the controller, or one after the other. Everything else is sequential. Each task ends with the full suite and typecheck green.

### Task 1: The simulated clock
Brief `task-1-brief.md`. **Files:** new `src/core/clock.ts`, `src/core/state/clock.ts`, `src/synth/clock.ts`; modified `types.ts`, `state/{types,index}.ts`, `workbench.ts`, `src/modules/runner.ts`, `verify.ts`, `src/synth/workbench.ts`, `src/cli/synth.ts`. **Real RED:** a pin of an old ledger's state hash first; a sim-bound query past now is clamped and recorded, today it runs unclamped; `sim_clock` on a real workbench throws; the case and its `clock.bound` are one commit; forgery with recomputed hashes: a window past its ts with no `clamped`, a lying `clamped`, `clock.bound` by a person or in a later commit or twice, an entry before the start.

### Task 2: Triggers and linked runs
Brief `task-2-brief.md`. **Files:** new `src/core/trigger.ts`, `src/core/state/trigger.ts`, `src/pipeline/triggers.ts`, `src/synth/events.ts`; modified `workbench.ts`, `pipeline/loops.ts`, `modules/config.ts`, `server/{hub,links}.ts`, `cli/{synth,serve,preflight}.ts`, `synth/clock.ts`, `verify.ts`. **Real RED:** the OnCalendar subset (accepted and refused forms); 3 weeks fire 3 cases once each and a second tick none; coalesce 1 against 3; overlap skip recorded in the open case; the baseline is the previous last product, none in week 1; the per-tick cap defers, never drops; the new run stops at its first gate with no gate entry; inbox refused; forgery: an off-calendar occurrence, `at` before `occurrence`, a swapped baseline, a fake `previous`, one id fired in two cases, a person-written `fired`.

### Task 3: Standing budget and deadline clocks
Brief `task-3-brief.md`. **Files:** `pipeline/{plans,loops,fire,triggers}.ts`, `workbench.ts`, `core/handoff.ts` (`on_deadline`), new `core/state/{standing,deadline}.ts`, server plan routes and the web plan panel, `config.ts`, `verify.ts`, `cli/synth.ts`. **Real RED:** a persona, agent or system grant refused; the grant and `plan.accepted` are one commit; week 2 draws and still waits for a person at its gate; use 3 of 2, expired, revoked each refused; settle idempotent after a crash; a deadline met, lapsed (one notify, none on the second tick, nothing signed); forgery: a persona-signed grant, a draw over `per_step` or after revoke, more settled draws than uses, a `due` moved later, `met` with no product, `lapsed` before due.

### Task 4: ST and SR kinds and the lead part
Brief `task-4-brief.md`. **Files:** `core/{envelope,parts}.ts`, `types.ts`, `state/shapes.ts`, `agents/tools/{analysis,index}.ts`, `agents/draft.ts`, `pipeline/stages/assemble.ts`, `manifests.ts`, `publish.ts`, `verify.ts`. **Real RED:** old products and score sheets byte-identical (pin); a wrong `delta`/`previous`/`value`, 25 metrics, 201 members, an analyst-stated `as_of`, a warning with level `clear`: refused; `lead` table 0 / 0 / 0 / 500 / 1000; forbid zeroes the task; forgery: an edited ST value, an SR `as_of` moved earlier, an edited `lead` score.

### Task 5: Stack loops, the month, documents
Brief `task-5-brief.md`. **Part A files:** `synth/layouts/stack/{loops,stages,context,case-types.yaml,orgs}`, `src/synth/{seed-script,answer,triage,tasks}.ts`, `tests/synth/month.acceptance.test.ts`. **Real RED:** the acceptance test (a month on the scripted model; clock run; personas and the human pass every gate; weekly diffs; a standing draw that still waits for a person; a scored warning; a lapse; revoke; verify clean; a second run fires nothing; no truth read) and a layout test. **Part B (mechanical, cheaper model):** `docs/triggers.md` and the other documents, version 0.22.0, privacy scan, full suite.

## Review Focus (most likely first)
1. Old ledgers, the slice 15 to 19 goldens and parts pins after each task: same bytes and state hashes. (Every task)
2. Anything a tick or a trigger writes that a person should have signed: the plan gate must wait even with a bound standing grant. (Tasks 2, 3, 5)
3. A query window past its entry's time in a sim case, an open `to`, and the estimate and proposal paths. (Task 1)
4. A crash between case creation and `trigger.fired`, between `drew` and `settled`, between a signed gate and `deadline.started`: completes once. (Tasks 2, 3)
5. A persona reaching a standing grant, or a sim clock reaching a real workbench. (Tasks 1, 3)
6. An ST number or an SR `as_of` that a model could state or move. (Task 4)
7. Any truth read by a trigger, event source, loop or indicator; indicators named after storylines. (Task 5)
8. The event trigger firing at the item's window end, not before: no future rows in a triage case. (Tasks 1, 5)

## Owner's open questions this slice hits (not decided)
Q1 (personas pass seat gates in the synthetic month; a one-person org's weekly publisher is also the trigger's owner; standing budgets are person-only regardless), Q2 (first target construct: the plan follows the roadmap order), Q5 (recurrence links reveal that a case exists; hiding waits for compartments). Q3, Q4, Q6 not hit. Details in `rulings.md`.

## Things to confirm before building
- #17 is deferred to slice 21 (closing an item is a register write) and #16 is reduced to a weekly VM report without ranking (NDCG is not in P1's smallest set); the roadmap lists both under slice 20.
- The roadmap's "standing budget" reads as unattended spend; with person-only gates it can only supply the budget a person would type at the plan gate (R2). A true unattended weekly run needs a new gate kind and an owner ruling.
- The agent-file design gives no field for a trigger id, `overlap` per trigger, row-trigger parameters, a window, a baseline link, or the OnCalendar subset and zone; CASE adds them (R3) and must report them to the format's owner before vendoring.
- Event `alert.item` fires at the item's window end (R5): a triage case waits out the grouping window, as a real queue would.
- The warning truth convention (R12) is CASE's, derived from PATH's ground truth; a better one needs PATH to emit a time of impact.
