# Handoffs and links on the stack (slice 19) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development or superpowers:executing-plans. Steps use checkbox syntax.

**Goal:** Cases hand work to each other, on the record. CASE 0.21.0 adds the roadmap's P4 edges (`child-async`, `spawn`, `request`, `notify`, `escalate`), first-class case links shown on both sides, fan-out with a per-loop cap and a collect stage, and the action-request (AR) and after-action (AA) product kinds. In the stack setup: a triage note `tp-escalate` requests an incident hub (#4, without actions), which the incident commander seat accepts; the hub fans out scope investigations and publishes an incident assessment; an after-action (#59) asks one owned AR per change, each accepted by its owner's seat. After it: a SOC queue item escalates to a hub that fans out scope children, and an after-action spawns owned ARs, every handoff recorded in both ledgers, gated where a seat must agree, replayable and verified. #27/#28 are deferred (rulings R9).

**Architecture:** One repository (CASE, branch `slice-19-handoffs` off main b2080ee; PATH stays v0.8.0). Two mechanisms, deliberately separate: (1) **in-run** `child-async` plus fan-out and collect extend today's sub-loop stage (`subloop.started` gains an optional `slot`); (2) **cross-case** handoffs after a signed publish are six new system-only entries (`handoff.made/received/accepted/declined/settled/capped`) written by the host, idempotently. Links are a fold over both. No gate kind is added; a `request` is accepted by a seat under the slice 17 rules (seat, `not-requester`, simulated only in synthetic setups).

**Tech Stack:** Bun 1.3.14, TypeScript 7 (strict), `bun test`, `bun:sqlite`. No new dependency.

**Inputs:** the roadmap (the owner's notes: section 2 loops #1, #2, #4, #27, #28, #59; section 3 kinds AR and AA; section 4 P4; section 6 slice 19; section 7), the agent-file design (checked for handoff vocabulary: it defines loops, stage `gate`, `triggers` and approvals but no handoffs, so field names reuse CASE's `loop`, `inputs`, `signers`, `on_pass`, and `handoffs`/`on_product`/`fan_out` are CASE's own, noted for a later vendoring), and CASE at b2080ee. Decisions are in `slice-19-briefs/rulings.md`; exact limits and process in `slice-19-briefs/global-constraints.md`; each task's brief is `slice-19-briefs/task-N-brief.md`.

## Global Constraints
Full list: `global-constraints.md`. In short: only a person passes a gate (persona only in synthetic setups, `simulated`; the probe child's code-passed plan gate unchanged); a handoff that starts work elsewhere is recorded in both ledgers and a `request` waits for a named seat; per-loop fan-out caps (`cap <= loops.max_fan_out`, default 16, max 64); the judge stays blind; hash-chained ledgers, replay == live, `verify` checks both sides; every addition optional and unwritten by old loops, so old ledgers, goldens and score sheets are byte-identical; the generic overlay unchanged (new loops in `synth/layouts/stack/`); synthetic only. Tests: real RED, `state.skipped` `[]`, no waits, nothing left running, temp folders by exact path.

## Tasks and order

| # | Task | Wave | Mechanical? | Consumes |
|---|---|---|---|---|
| 1 | AR and AA kinds, draft tools, Assemble, publish text | 1 | no | none |
| 2 | Handoff ledger, fold, links, accept at a seat's gate, verify of both sides | 1 (or after 1) | no | none |
| 3 | `child-async`, fan-out with a cap, collect | 2 | no | 2 (slot key) |
| 4 | `handoffs` declaration, firing after publish, accept routes, links in the GUI | 3 | no | 1, 2, 3 |
| 5 | Stack loops, acceptance; then documents, roles index, 0.21.0, privacy scan | 4 | Part A no; **Part B yes (cheaper model)** | 1 to 4 |

Tasks 1 and 2 touch different files except `src/core/types.ts` and `src/pipeline/manifests.ts` (different regions): run in two worktrees merged by the controller, or one after the other in one. Everything after is sequential. Each task ends with the full suite and typecheck green.

### Task 1: AR and AA kinds
Brief `task-1-brief.md`. **Files:** `src/core/envelope.ts`, `types.ts`, `state/shapes.ts`, `src/agents/tools/{analysis,index}.ts`, `src/agents/draft.ts`, `src/pipeline/stages/assemble.ts`, `manifests.ts`, `publish.ts`, `src/cli/preflight.ts`, tests beside each. **Real RED:** an AR without `rollback`, with `fix_by` "tomorrow" or 17 changes, an AA change of type `other`, a blank summary, a dead-card cite: each refused with its sentence today because the kinds are unknown; both kinds refused the other families' fields; owner not a seat kind refused at Assemble. Old products byte-identical.

### Task 2: The handoff ledger
Brief `task-2-brief.md`. **Files:** new `src/core/handoff.ts`, `src/core/state/handoffs.ts`, `src/pipeline/handoffs.ts`; modified `types.ts`, `state/{types,index,loops}.ts`, `org.ts` (`handoffRule`), `workbench.ts` (`handOff`, `acceptHandoff`, reconcile), `verify.ts`. **Real RED:** a pin of one old ledger's state hash first (must stay equal); `handOff` of a spawn writes made and received and links on both sides, twice makes one receiver; a request has no run until a seat holder accepts, the publish signer is refused (`not-requester`), a persona accept is `simulated` and refused by a non-synthetic workbench; out-of-order, agent-written, double accept and unknown settle are skipped with reasons; verify names a tampered delivered blob, a broken origin, a missing sender record; an unloaded receiver is not a failure.

### Task 3: child-async, fan-out, collect
Brief `task-3-brief.md`. **Files:** `src/pipeline/{manifests,loops,subloop}.ts`, `stages/subloop.ts`, `src/modules/config.ts` (`loops.max_fan_out`), `src/cli/preflight.ts`, `verify` link lines for slots. **Real RED:** 4 affected entities with cap 3 start 3 children and record the 4th as capped; the collect stage holds then finishes; a stop between two starts adopts, no duplicate; cap 17 refused by default, accepted with the key raised; plain `child` still stalls at 8 as today; old ledgers' state hashes unchanged.

### Task 4: Declaration, firing, routes, GUI
Brief `task-4-brief.md`. **Files:** `manifests.ts`, `loops.ts`, `publish.ts`/host (`runner.ts`, `compose.ts`), `src/server/links.ts` (+ `app.ts`), `src/web/views/{links,brief,queue}.ts`, `src/web/app.ts`, `src/cli/synth.ts`, `preflight.ts`. **Real RED:** a fixture loop's spawn appears only after the publish is signed; a request waits, accept by seat only, decline leaves the receiver stopped; a 3-item fan-out with cap 2 makes 2 and records 1 capped; a stop between made and received completes on load without duplicate; sender replay equals live links; links read and panel hold no content; `synth sign` accepts as a persona only when synthetic; a cyclic handoff graph or unknown receiver refused at load; `src/web` imports nothing server-side.

### Task 5: Stack loops, acceptance, documents
Brief `task-5-brief.md`. **Part A files:** `synth/layouts/stack/{loops,stages,context}` (`incident-response`, `after-action`, `action-request`, `intake-triage` v2), `case-types.yaml`, `src/synth/{build,seed-script}.ts`, `tests/synth/handoffs.acceptance.test.ts`. **Real RED:** the whole chain on the scripted model (triage `tp-escalate` -> requested hub -> accepted -> plan gate -> 6 of 7 scope children, 1 capped -> collect -> incident assessment -> AA -> one request per change -> owners accept -> AR drafts), `verify` link lines all `matches`, replay == live, `state.skipped` `[]`, no truth read, generic setup and older stack setups unchanged. **Part B (mechanical, cheaper model):** `docs/handoffs.md`, README, triage/seats/gui/synthetic docs, version 0.21.0, privacy scan of the diff.

## Review Focus (most likely first)
1. Old ledgers, the slice 15 to 18 goldens and parts pins after each task: same bytes and state hashes. (Tasks 2, 3, every full run)
2. A `request` whose receiver already queried before acceptance; the publish signer accepting their own request. (Tasks 2, 4)
3. A fan-out of 7 under cap 6: exactly 6 started, 1 recorded, none lost silently. (Tasks 3, 5)
4. A crash between `handoff.made` and `handoff.received`, and between `product.published` and the last made: completes once. (Tasks 2, 4)
5. A persona acceptance reaching a non-synthetic workbench. (Tasks 2, 4)
6. Receiver cases carrying sender queries, sources or `[c3]`-style citations: none (`foreignText`). (Tasks 2, 5)
7. Any truth read by a hub, AA or AR run. (Task 5)

## Owner's open questions this slice hits (not decided)
Q1 (single-signer SoD in a real one-person org: the triage publisher and the hub's accepting commander coincide; personas stay synthetic-only), Q2 (first target construct: the plan follows the roadmap order), Q4 (ARs stay prose plus a verify plan), Q5 (links reveal a case's existence; hiding waits for compartments). Details in `rulings.md`.

## Things to confirm before building
- #27/#28 are deferred (they need P7 `criterion` and P8 `controls`, slice 21); the roadmap lists them under slice 19.
- `escalate` is same-case per P4, so the triage-to-hub step is a `request`; `escalate` and `notify` are built but no stack loop uses them.
- AR's receiver loop `action-request` is a stand-in until #13/#14/#32 exist.
