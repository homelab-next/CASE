# Registers (slice 21) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development or superpowers:executing-plans. Steps use checkbox syntax.

**Goal:** CASE 0.23.0 adds the roadmap's P5 registers, P7's criterion stage and P8's `controls` and `baseline`, so the stack setup can run continuous control monitoring: a weekly assessment tests declared controls in code, a waiver (exception) with an owner, a reason and an expiry is written only at a gate a person passes, the expiry opens a case through the trigger machinery, and a closure a case claims is checked against measured evidence so a false closure is caught. Loops #27, #28, #42 (reduced), #17 (closure) and an `exception-review` loop. After it: in a stack setup a simulated 3 weeks where a deviation is waived and still shown, a POA&M item is opened, one claimed fix is verified and one false closure is rejected on the record, the waiver lapses and reopens exactly one case, replay and verify clean, every gate passed by a person or, synthetic only, a persona.

**Architecture:** One repository (CASE, branch `slice-21-registers` off main 36ac7e2; PATH stays v0.8.3). A register is a ledger of its own (`registers/`, chain `registers`, the lessons store's pattern), written only by the host from a source case's publish commit: `register.requested` (source, in the commit that holds the person's `gate.signed`, `gate.passed`, `decision.recorded`), `register.entered` (store, idempotent), `register.settled` (source, a mirror), joined and verified from both sides as handoffs are. Owner, reason, expiry and conditions are the signed decision's; the subject `{control, entities}` comes from received handoff inputs or `trigger.fired.register`, never a model. A case reads a register only by `register.bound` (a hash-bound snapshot blob, like `memory.bound`). Status (active, expired, revoked, closed) is computed at an instant, never written: an expiry is an event (`register.expiry`) that fires a case and writes nothing. The `criterion` role is compare plus declared controls plus a waiver flag; closure is its re-evaluation, and only measured `conform` can be closed by a gate option (a person may attest against evidence: recorded, flagged `OVERRULED`).

**Tech Stack:** Bun 1.3.14, TypeScript 7 (strict), `bun test`, `bun:sqlite`. No new dependency.

**Inputs:** the owner's roadmap (section 4 P5, P7, P8; section 3 kinds DR and CR; section 2 loops #27, #28, #29, #42, #21, #17; section 6 slice 21 and its "After it"; section 7); the agent-file design (it defines no register or store vocabulary beyond "state stays in its services, the ledger is CASE's own": nothing taken from it, nothing to report back); CASE at 36ac7e2 and the slice 20 plan as the style model. Decisions: `slice-21-briefs/rulings.md`; limits and process: `global-constraints.md`; each task's brief: `task-N-brief.md`.

## Global Constraints
Full list: `global-constraints.md`. In short: a register entry only at a gate a person passes (a persona only in synthetic setups, `simulated`); expiry, clock, trigger, script and model never write, sign, renew or close; a closure is checked against measured evidence; replay == live (a case reads a bound snapshot); verify recomputes and EVERY check has a forgery test with recomputed hashes and a full payload shape check from the start; every count has a per-item and a total cap; judge blind; old ledgers, goldens, score sheets byte-identical; synthetic only; generic overlay unchanged; entries written together are one commit. Tests: real RED on an assertion, `state.skipped` `[]`, foreground suite, no waits, nothing left running, temp folders by exact path.

## Tasks and order

| # | Task | Wave | Mechanical? | Consumes |
|---|---|---|---|---|
| 1 | Register model, store, the gated write, verify of both sides | 1 | no | none |
| 2 | Bound register snapshot, `controls` and `baseline` kinds, new compare rules, `criterion` stage, waiver flag, verify | 2 | no | 1 |
| 3 | `register.expiry` and `register.claim` events, `reopens` link, closure check and options, fan-out per controls, verify | 3 | no (largest: split after step 3 if needed) | 1, 2 |
| 4 | Stack loops, controls month acceptance, `synth claims`, known answers | 4 | no | 1 to 3 |
| 5 | `docs/registers.md` and the other documents, 0.23.0, privacy scan, full suite | 5 | **yes (cheaper model)** | 1 to 4 |

All sequential: each task touches `src/core/verify.ts`, `types.ts` and `state/index.ts` and builds on the one before. Each ends with the full suite and typecheck green.

### Task 1: The register, its store, the gated write
Brief `task-1-brief.md`. **Files:** new `src/core/register.ts`, `src/core/regstore.ts`, `src/core/state/register.ts`; modified `types.ts`, `state/{types,index}.ts`, `pipeline/publish.ts` (`approve`), `pipeline/manifests.ts` and `loops.ts` (the `registers` clause), `workbench.ts` (accessor, `reconcileRegisters`, `registerVersion`), `verify.ts`, `cli/{verify,preflight}.ts`, `modules/config.ts`. **Real RED:** a pin of an old ledger first; guards and caps at and over (per entry, 32 versions a key, 2000 a register); a human accept with expiry writes `requested` in the publish commit and the store enters it once; a stop between is completed; a persona entry only in a synthetic store; no note, no subject, 400-day expiry, an unnamed option all refuse the gate; forgery with recomputed hashes: entered with no source, differing body, a source with no person gate, a persona with no `simulated`, edited owner, later expiry, edited reason, skipped n, another option, a settled naming another head, plus a shape forgery per entry type.

### Task 2: A case reads a register version; criterion, controls, baseline
Brief `task-2-brief.md`. **Files:** `core/{compare,envelope,register}.ts`, `modules/registry-record.ts` and loader, `pipeline/{manifests,memory-style binding}.ts`, new `pipeline/stages/criterion.ts`, `core/state/register.ts`, `verify.ts`, `workbench.ts`. **Real RED:** old compare and CR goldens pinned; each new rule (`no-rows`, `max`, `baseline`) conform, deviate, unknown, at the item cap and over; 25 controls and 501 baseline members refused; a model-stated verdict refused; a waiver only for the same control and entity and an active entry at the item's instant; two runs on one head bind one hash and a later register change never changes the case; 201 active entries refuse the bind; forgery: an extra waiver in the snapshot, a waived item with no entry, a waiver on an expired entry, a flipped item, a swapped controls hash, a `stated` item carrying `control`, a snapshot that disagrees with the store.

### Task 3: Expiry and claim events, reopening, closure
Brief `task-3-brief.md`. **Files:** `core/{trigger,register,handoff}.ts`, `core/state/trigger.ts`, `pipeline/{triggers,publish,subloop,fire}.ts`, `synth/{events,clock-run}.ts`, `server/links.ts`, `verify.ts`. **Real RED:** one case fires at an expiry and none on a second tick, none when renewed first, the store unchanged by the tick; a claim of two items gives conform and deviate, `accept-verification` writes one `close` and one `reject` in the publish commit, `close` against a deviate item and an unnoted attestation refused, an attestation verifies as `OVERRULED`; fan-out cap 6 of 7; forgery: an expiry that had not passed, a superseded entry, one occurrence in two cases, a `reopens` link to another case, a `close` over a deviate item, an attested close with no note, a `reject` of a conform item, a claim for a key not open, a swapped criterion inputs blob.

### Task 4: Stack loops, the controls month, known answers
Brief `task-4-brief.md`. **Files:** `synth/layouts/stack/{loops,stages,context,case-types.yaml,orgs}`, `src/synth/{claims,answer,seed-script,events,clock-run}.ts`, `src/cli/synth.ts`, `tests/synth/registers.acceptance.test.ts`. **Real RED:** the acceptance test (the month above, strict verify clean, a second `clock run` writing nothing, no truth read) and a layout test (loops load, seats match the roles index, the generic overlay's hash unchanged) fail first because the loops do not exist.

### Task 5: Documents, 0.23.0, scan (mechanical)
Brief `task-5-brief.md`. `docs/registers.md` and edits to the others, version, privacy scan, full suite. Cheaper model.

## Review Focus (most likely first)
1. Old ledgers, the slice 15 to 20 goldens and parts pins after each task: same bytes and state hashes. (Every task)
2. Anything that writes, closes, renews or revokes a register entry without a gate: the tick, the expiry, the stage, the settle. (Tasks 1, 3)
3. Owner, reason, expiry or subject taken from a model's text instead of the signed decision and the received inputs. (Task 1)
4. A case reading the live store instead of its bound snapshot; a register change after the bind moving a result. (Task 2)
5. A waiver hiding an item (verdict must stay `deviate`), or applied on the wrong control or entity or after expiry. (Task 2)
6. A crash between `requested` and `entered`, between `entered` and `settled`, between a fired case and its `reopens` link: completes once. (Tasks 1, 3)
7. A `close` that rests on an unmeasured, stated or `unknown` item, or an attestation that is silent. (Task 3)
8. A persona entry in a store that is not synthetic. (Task 1)
9. Truth read by a claim source, an event source or a loop; claims chosen by anything but `synth claims`. (Task 4)
10. Caps: per item and total, at and over, for each new list. (Every task)

## Owner's open questions this slice hits (not decided)
Q1 (personas pass the risk, closure and request gates in the synthetic month; in a one-person org the same person may hold the assessor and risk seats, so an SoD gate is single-signer by policy only if the owner says so), Q2 (the first target construct is GRC continuous control monitoring, slices 20 to 22; the plan follows the roadmap order), Q5 (a `reopens` link reveals that the source case exists; hiding waits for compartments). Q3, Q4, Q6 not hit.

## Things to confirm before building
- Deferred from the roadmap's slice 21 list: #29 (its data, `hr_events` and a role matrix, arrive in slice 22), #21 `pir-register` and the `pir` and `systems` registers (the PL product kind exists in no slice; `not-system-owner` stays reserved). The roadmap says POA&M is written by "DR/PL publish": here POA&M items open from a DR `mitigate` option with a due date, which needs no new kind.
- #28 is one case that evaluates the catalogue in code with a capped request per deviating control, not a child case per control (the roadmap's "fan out and collate"); a child per control can follow with no change to the registers.
- #42 is reduced to one `baseline` control and is dropped if the stack lake has no observed host key for it (Task 4 checks first).
- Closure truth for the month comes from the lake's weekly scan (finding gone in a later scan), as slice 20's status answers come from the lake. A truly independent planted fix needs the simulated response connector (slice 25) or a PATH change; claims are planted by `synth claims` and their truth kept in `synth-truth/`.
- The two-chain design (store plus source case) is a ruling (R2), the largest one; the alternative is a fold over source cases with no store of its own, simpler and atomic but with no head to bind.
- No pack, export or import of a register in this slice.
