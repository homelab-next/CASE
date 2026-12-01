# Org-shaped synthetic data (slice 22) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development or superpowers:executing-plans. Steps use checkbox syntax.

**Goal:** The synthetic company gets an org: an org chart over 3 business units (one with an OT segment), HR events, helpdesk tickets, entitlements and unit assets, storylines for borrowed credentials, leavers, planted control failures and connectivity faults, storyline variants, and truth for routing, edges, populations and variants. CASE builds an org setup from it with unit-owner seats, loops #29 `access-review` (full strength), #53 `connectivity-diagnose` and #46 `capability-rnd` (discrimination over variants), and scores routing accuracy, edge correctness and discrimination. After it: in an org setup, a simulated month with leaver and innocent-holder cases, each request routed to the right unit's owner seat, and the three sheets printed; replay and verify clean; every gate passed by a person or, synthetic only, a persona.

**Architecture:** Two repositories, PATH first. PATH (v0.8.3 to v0.9.0) owns data and truth: new parameters `org: true` (stack only) and `variants: 2..4` (org only), absent means every byte as before; a second catalogue folder and a second storylines folder loaded only with `org`; five MODELLED tables (`org_people`, `hr_events`, `helpdesk_tickets`, `org_entitlements`, `org_unit_assets`; no real names exist for them, so they are invented and documented as modelled); `truth/org/{routing,populations,variants}.json` behind a strict `readOrgTruth`; storyline truths keep format 2, with one new label field `category`. CASE (0.23.0 to 0.24.0) pins `v0.9.0` and owns the people-facing side: an org overlay (`synth/layouts/stack-org/`) with 3 unit-owner seats, the three loops on slice 21's `criterion` and handoff machinery, the declared role matrix and controls, and three person-run commands (`synth answer` for the new cases, `synth route-score`, `synth discriminate`). Routing and edges are ledger structure, so they are scored by sheet, not as product parts.

**Tech Stack:** Bun 1.3.14, TypeScript 7 (strict), `bun test`, `bun:sqlite`. No new dependency.

**Inputs:** the owner's roadmap (section 2 loops #29, #53, #46; section 5 the org chart, `hr_events`, `tickets`, `borrowed-credentials`, control-state and variants rows; section 6 slice 22 and its "After it"; section 7); PATH at main (synth, stack layout, queue, ITSM from v0.7.0, truths); CASE at main 8ac2919 and the slice 21 plan as the style model; the stack's table and field names (names only). Decisions: `slice-22-briefs/rulings.md`; limits and process: `global-constraints.md`; each task's brief: `task-N-brief.md`.

## Global Constraints
Full list: `global-constraints.md`. In short: synthetic and seeded; the new behaviour only under new parameters, every old byte, digest, golden and score sheet unchanged (pinned first, green first); storylines indistinguishable from background (a tells test suite is written BEFORE the storylines: no id or verdict in any analyst-visible field, shared rule ids, sizes inside the background range); truth only through the readers by person-run commands; only the person passes gates (personas synthetic only, `simulated`); per-item and total caps with a test at and over each; real RED on assertions; CASE suite run in foreground chunks per folder (it exceeds 10 minutes), `state.skipped` `[]`; no waits, nothing left running, temp folders by exact path.

## Tasks and order

| # | Repo | Task | Wave | Mechanical? | Consumes |
|---|------|------|------|-------------|----------|
| 1 | PATH | `org`/`variants` params, org model, five tables, noise, catalogue, `readOrgTruth` | 1 | no | none |
| 2 | PATH | org storylines, variants, routing/edges/populations truth, tells tests, `category` part field | 2 | no (largest) | 1 |
| 3 | PATH | docs, version 0.9.0, privacy scan, LOCAL tag | 3 | **yes (cheaper model)** | 1, 2 |
| 4 | CASE | pin v0.9.0, org setup and seats, role matrix and controls, loops #29, #53, #46, `category` in the envelope | 4 | no | 3 (and the person's push of the PATH tag) |
| 5 | CASE | `answer` for org cases, `route-score`, `discriminate`, org month acceptance; then docs, 0.24.0, scan | 5 | steps 5 to 7 yes | 4 |

All sequential: each repo's tasks touch the same build, truth and verify code. Between Tasks 3 and 4 the PERSON pushes PATH and its tag (a publish gate; the agents never push). Each task ends with its repo's suite and typecheck green.

### Task 1 (PATH): the org flag, model, tables
Brief `task-1-brief.md`. **Files:** `src/synth/params.ts`, `build.ts`, `tables.ts`, new `src/synth/org/{model,tables,truth}.ts`, `synth/catalogue-stack-org/*`, package exports, tests under `tests/synth/`. **Real RED:** golden pins of a TINY stack and generic build (lake digest, every truth and root byte, recorded params) green first; `org` with generic and `variants` without `org` refused; model properties (acyclic chains of at most 4, one unit per user, host and app, 3 units, OT hosts only as `org_unit_assets` rows, existing hosts, MACs and addresses untouched); table rows and rates (background leavers always deprovisioned within 2 days, notices then leaves 14 days later, every leave-of-absence returns); caps at and over; the catalogue loads and names real columns; the reader refuses a wrong format, an extra key, 65 keys.

### Task 2 (PATH): storylines, variants, truth
Brief `task-2-brief.md`. **Files:** `src/synth/storyline.ts` (pool filters `unit`, `kind`), `stack/{triage,...}`, `truth.ts` (`category`), `src/synth/org/truth.ts`, `synth/storylines-stack-org/*.yaml`, `tests/synth/*`. **Real RED:** the tells tests first (no id or verdict in any analyst-visible field of any new table or public task; shared rule ids per pair; row counts inside the background range and twins within 25 percent; ticket templates indistinguishable); the original eleven stack storylines' truths unchanged with and without `org`; variant 1 byte-identical to a no-variants org build; V=3 gives distinct casts and neutral `v-NNN` keys ordered by hash; `expectedEdges` pin; caps (128 placements, queue 1000) at and over; second build byte-identical.

### Task 3 (PATH): release 0.9.0 (mechanical)
Brief `task-3-brief.md`. Version, docs, privacy scan, suite, local tag. Cheaper model.

### Task 4 (CASE): the org setup, seats, loops
Brief `task-4-brief.md`. **Files:** `package.json` (pin, last), `src/synth/{build,setup,events,seed-script}.ts`, `src/cli/synth.ts`, `synth/layouts/stack-org/{orgs,loops,stages,context,pivots-org.yaml,case-types.yaml}`, `src/core/{envelope,parts}.ts` (`category`), possibly `src/pipeline/fire.ts` (unit-owner lookup), `src/core/verify.ts` (category shape). **Real RED:** pins (old ledgers, goldens, overlay hashes, case-type lists) green first; `--org` refusals and lists; an org setup loads clean; role-matrix drift test against PATH's export; seats consistent with the roles index; each loop loads and its triggers parse; a request lands on the unit's owner seat, one case per unit; `category` accepted, refused outside the enum, forgery test with recomputed hashes; old assessments verify unchanged.

### Task 5 (CASE): scoring, the month, documents
Brief `task-5-brief.md`. **Files:** `src/synth/{answer,route-score,discriminate}.ts`, `src/cli/synth.ts`, `tests/synth/org.month.acceptance.test.ts`, `docs/org-data.md` and the others, version. **Real RED:** the acceptance and the sheet tests fail first; a holder named as actor hits the `forbid`, a clean product does not; a perfect, an always-fire and a never-fire detection give the expected matrices; 1000 items and 64 variants at the cap, one over refused; no module but the three commands imports the truth readers; a second `clock run` writes nothing. Part B (docs, 0.24.0, scan, chunked suite) is mechanical.

## Review Focus (most likely first)
1. Old bytes after every task: flag-off PATH builds, old CASE setups, goldens, parts pins, score sheets. (Every task)
2. Tells: any storyline id, verdict word, unique rule id or size giveaway in an analyst-visible field of the new tables, tasks and catalogue. (Task 2, again in 4)
3. Truth read outside the person's commands; a `variants.json` key or a unit label leaking into a task title or a case card. (Tasks 2, 4, 5)
4. The original storylines' casts and rows moving when `org` or `variants` is on (shared streams). (Task 2)
5. A persona signing outside a synthetic setup; any path where code signs, closes or waives. (Tasks 4, 5)
6. Routing wrong by unit (an owner lookup that picks the wrong seat), or an edge table that hides a mismatch between PATH's abstract edges and CASE's loops. (Tasks 4, 5)
7. Caps: per item and total, at and over, for each new list. (Every task)
8. HR, ticket and entitlement tables present in a build or setup without `org`, or readable by a real setup. (Tasks 1, 4)
9. A PATH/CASE field-list drift (`category`, `ROLE_MATRIX`): the equality and drift tests. (Tasks 2, 4)

## Owner's open questions this slice hits (not decided)
Q1 (personas pass the assessor, unit-owner and plan gates in the month; single-signer SoD in a one-person org), Q2 (this slice finishes the GRC continuous-monitoring track, slices 20 to 22; the plan follows the roadmap order), Q3 (HR events, tickets and entitlements are person-level data: built only under `org`, TLP:AMBER, invented people; whether to include them at all is the owner's; a compartment waits for slice 23), Q5 (3 units in one lake, not tenants; a request to a unit owner shows the source case exists, hiding waits for slice 23). Q4 and Q6 not hit.

## Things to confirm before building
- PATH must be pushed and tagged `v0.9.0` by the person before CASE's pin commit can install; Task 4 develops against an uncommitted `file:` link meanwhile.
- `badge` (needed by the roadmap's "holder badged out") is deferred with Q3 and slice 23: borrowed-credentials proves "away" with a recorded leave-of-absence in `hr_events` and the holder's own workstation showing no logon.
- #29 "asks credit": built only if the existing ask machinery already scores it; Task 4 reports.
- `departing-insider` / `role-change` stay in slice 23 (the insider inquiry); leaver-access here is the access-review side only.
- Edges are a pure function in PATH (`expectedEdges`) mapped to CASE's handoff kinds in one table; a mismatch with what the loops can make is reported by Task 5, not patched silently.
- #46's candidate detection is a declared controls-style test over variant windows (no model verdict); the slice 21 `criterion` stage may need the smallest per-window option (Task 4 checks).
