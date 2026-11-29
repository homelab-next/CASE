# Scored known answers and the compare stage (slice 16) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A known answer can be more than claims. It gains **parts**: a `label` (a verdict, with a credit row), a `set` (entities or conformance items, F-beta, with interval IoU), an `interval` (IoU with slack), a `metric` (an integer within a tolerance), and one hard-fail scorer, `forbid`. All are scored in code after Compose, read only by the Judge, and recomputed exactly by `verify`. Products gain a small **envelope**: a `kind`, the assessment's optional `verdict`, `entities` and `window`, and a new kind, the **conformance report** (`items`, `coverage`, `method`). Two deterministic script stages arrive. `profile` proposes a plan of aggregate-only profile pivots. `compare` turns their stored results and the sources' structured quality notes into conform/deviate/unknown items, with cites. Loop #14 `source-health` uses them. pivot v0.4.0 writes parts into every storyline's truth and turns the mess into source-health truths, one per week. So `synth tasks`, `synth answer` and `seed-tasks` give source-health tasks scored against what the mess really did, and the improve loop can tune them.

**Architecture:** Two repositories, two parts, one hand-over (as in slice 15).
- **Part A, pivot v0.4.0** (Tasks 0 to 2), in `<pivot>`, branch `slice-16-parts` off tag `v0.3.2`. The local `main` is behind `origin/main`; do not base on it. It adds three things. The part types and GroundTruth format 2 go in `src/synth/truth.ts`, and `truth.parts` in storyline manifests. Structured quality notes (`kind`, `amount`, `unit`) and profile pivots (`profile: true`, `from: source`) go in the catalogue. Source-health truths from the mess, parts on the nine storylines, and the build go last. It ends with an annotated tag `v0.4.0`, not pushed. The owner pushes it.
- **Part B, the workbench 0.16.0** (Tasks 3 to 13), in `<repo>`, branch `slice-16-parts` off `main` (a6bc622). Tasks 3 to 9 need no new pivot and start alongside Part A. Task 10 pins the tag once the owner has pushed it, and Tasks 11 to 13 follow it. No entry type, gate or route is added. Two stage roles (`profile`, `compare`), two stage tools (`propose_facts`, `propose_item`) and optional payload and manifest fields are added, each absent from everything that exists today.

**Tech Stack:** Bun 1.3.14, TypeScript 7 (strict), `bun test`, `bun:sqlite`. No new dependency.

**Inputs:** the roadmap (the owner's lake notes, sections 4 and 6), `io.md` (L8 `source-health`, R2 `conformance-report`, cross-cutting need 1), `pd.md` and `og.md` (scorer needs). They are not copied into either repository. Decisions the roadmap left open are the "Ruling:" lines in `rulings.md` beside the briefs. The exact values and rules every task keeps are in `global-constraints.md`. Each task's brief is `slice-16-briefs/task-N-brief.md`.

## Global Constraints

The full list, with every exact value, is `global-constraints.md`. Every task keeps all of it. In short:

- **Rules kept.** Only a person passes a gate; the probe child's code-accepted free-steps plan gate and its passed-over questions stay the only exceptions and are not widened. The Judge is blind until it runs. Replay == live. verify and rescore are exact, in integers. Old ledgers fold and hash unchanged. Markings are floors. Synthetic data never meets real data. Public repositories hold synthetic names and documentation ranges only.
- **Byte identity of today.** An `answer.known` without `parts`, a product without the new fields, a card without `derived`, a stage manifest without `profile`/`compare`/`product`, and a score sheet over answers without parts: each is written, hashed and scored exactly as at a6bc622. Task 4 Step 1 pins the hashes of a slice 14 run before any code changes.
- **No entry type is added.** New fields: `answer.known.parts?`, `answer.known.claims_weight?`; `Product.kind?`, `variant?`, `verdict?`, `entities?`, `window?`, `items?`, `coverage?`, `method?`; `Card.derived?`; `OutputScore.parts?`, `claims?`, `failed?`; `AnswerCopy.parts?`, `claims_weight?`; stage manifest `profile?`, `compare?`, `product?`.
- **Tests:** real RED first, then green; `state.skipped` is `[]`; tiny synthetic builds in temporary folders; no absolute durations.
- **Process:** no `pgrep` or `until` wait loops; nothing left running; commits on `slice-16-parts`, `git add` by path, never pushed.

## How the hard questions are answered

**1. Where a part lives, and why today's answers do not move.** A part is a JSON object inside `answer.known`:

```ts
// src/core/parts.ts (workbench) — the same JSON shape as pivot's TruthPart
export type AnswerPart =
  | { id: string; scorer: "label"; field: "verdict"; weight: number; truth: string; credit?: Record<string, number> }
  | { id: string; scorer: "set"; field: "entities" | "items"; weight: number; truth: SetItem[]; role?: EntityRole; beta2?: 1 | 2 | 4; iou_min?: number }
  | { id: string; scorer: "interval"; field: "window"; weight: number; truth: Interval; slack_ms?: number }
  | { id: string; scorer: "metric"; field: "items" | "coverage"; weight: number; truth: number; tolerance: number; select?: string }
  | { id: string; scorer: "forbid"; field: "verdict" | "entities" | "items"; values: string[]; role?: EntityRole };
export interface SetItem { key: string; interval?: Interval }
export interface Interval { from: string; to: string }   // ISO UTC, [from, to)
// Payloads["answer.known"] gains: parts?: AnswerPart[]; claims_weight?: number   (both present or both absent)
```
`setKnownAnswer` writes `parts` and `claims_weight` only when `parts` is a non-empty list, so a single-claim answer's payload, its entry hash, `KnownAnswerState`, `knownAnswerOf`'s result and the Judge's `AnswerCopy` are unchanged. `scoreOutput` branches at its first line: no `answer.parts`, the slice 14 body, untouched, so the OutputScore has no new key. The golden test (Task 4 Step 1) records the answers blob and sheet blob hashes of a slice 14 fixture run on unmodified a6bc622 code, and Task 4 keeps them.

**2. How a product states a label, a set, an interval or a number.** In fields the envelope defines, not in prose:
- An **assessment** (today's product, `kind` absent) may carry `verdict` (`hostile | benign | undetermined`), `entities` (`{ role, type, value, cites }[]`, role from `ENTITY_ROLES`) and `window` (`{ from, to, cites }`). The analyst sets them with the stage tool `propose_facts`, which a stage manifest must list. The sample's stage files list it nowhere, so the sample is unchanged.
- A **conformance report** (`kind: "conformance-report"`, `variant` e.g. `"coverage"`) must carry `items` (`{ entity, cause, check, expected, observed, verdict, basis, interval, amount, cites }[]`), `coverage` (`{ checked, in_scope }`) and `method`. Code copies measured and declared items from the compare card into the product. The analyst adds stated items with `propose_item`.
A part names one field from `PART_FIELDS`; each field has its kind, its scorers, and how a produced value is read:

| field | kind | scorers | what is read | key |
|---|---|---|---|---|
| `verdict` | assessment | label, forbid | `product.verdict` | the label |
| `entities` | assessment | set, forbid | `product.entities`, filtered by the part's `role` | `lower(type) + ":" + lower(trim(value))` |
| `window` | assessment | interval | `product.window` | — |
| `items` | conformance-report | set, metric, forbid | `product.items` with verdict `deviate` | `lower(entity) + "\|" + cause`; metric: the one item whose key is `select`, its `amount.value` |
| `coverage` | conformance-report | metric | `roundDiv(1000 * checked, in_scope)` (permille) | — |
| `disposition`, `route` | triage-note (slice 18) | refused now | — | — |

A product of another kind, or one with the field missing or malformed, has no produced value: the part scores 0 (forbid: no hit).

**3. How each part is scored, exactly.** Pure functions in `src/core/parts.ts`, integers only, every ratio through `roundDiv`. An interval is `[Date.parse(from), Date.parse(to))` in ms; an unparsable or reversed one is missing.
- `label`: produced = truth → 1000; else `credit[produced] ?? 0`; missing → 0.
- `set`: pairs (truth i, produced j) with equal keys. When truth i has an interval, j must have one with `IoU ≥ iou_min` (default 500); the pair's weight is its IoU, or 1000 without an interval. Greedy: highest weight first, then lower i, then lower j, each used once. TP = pairs, FN = |truth| − TP, FP = |produced| − TP (produced keys deduplicated first, first kept). Both empty → 1000. Else `roundDiv(1000 * (1+b) * TP, (1+b) * TP + b * FN + FP)` with `b = beta2`.
- `IoU(t, p)` = `roundDiv(1000 * overlap, union)`, where `overlap = max(0, min(t1,p1) − max(t0,p0))` and `union = max(t1,p1) − min(t0,p0)`; a zero union is 1000 when the two are equal, else 0.
- `interval`: each produced end within `slack_ms` of the truth's same end is taken as the truth's; score = IoU; missing → 0.
- `metric`: `|v − truth| ≤ tolerance` → 1000, else 0; missing → 0.
- `forbid`: any produced value (the label, or any set key, with the role filter) in `values` → a hit.
- An output: not drafted → 0, every part row 0, `failed: []`. Drafted: any forbid hit → score 0, `failed` = the ids that hit, in part order. Otherwise `roundDiv(Σ wᵢ·sᵢ, Σ wᵢ)` over the claims (weight `claims_weight`, score the slice 14 number, skipped when null or the weight is 0) and the non-forbid parts; null when Σw = 0. The row keeps `claims` (the slice 14 number or null) and `parts: { id, score, hit? }[]`.
- Summary rows, repeats and `repeatedRow` are unchanged: they read `OutputScore.score`.

**4. Who reads a part, and the Judge's blindness.** `knownAnswerOf` (the one reader in `src/pipeline` and `src/agents`) returns the parts too. `answersOf` copies them into `AnswerCopy` only when present. `matcherParts` is unchanged: a part is never shown to a model, and parts need no model. `answeredProducts`, Select, Probe, Propose, Compose and Reflect see none. A source-health task's question names its window and nothing the mess did. A product field (`verdict`, `items`) is the analyst's or code's own output, never the truth.

**5. How verify recomputes.** `rescore` already reruns `scoreOutput` over the recorded outputs and the answers blob; with parts in `AnswerCopy`, parts are recomputed with no new path. `verifyScores` keeps its checks. The canonical comparison of rows already covers `parts`, `claims` and `failed`. A new `verifyCompare(caseDir)` recomputes every compare card: it takes the inputs blob the card names, reads each result blob it lists by hash, runs `compareRows`, and requires the canonical rows and the card's `coverage` to be equal. It also checks that each listed blob is the `query.result` of a step of the plan the person or `improve-probe` accepted. Lines: `compare: ok, N cards recomputed` or `compare: BROKEN: <card>: <first difference>`.

**6. How `profile` runs aggregate queries under the guard, custody and cost.** It does not run them itself. Profile queries are **pivots** in the source's catalogue (pivot v0.4.0: `profile: true`, `from: source`, `to: source`, `needs_window: true`, a query in the source's dialect with `group by`, checked statically when the catalogue loads, never offered by `find_routes`). The `profile` stage (`runs: script`, role `profile`, `gate: plan`) writes `plan.proposed` in code, as `{ kind: "system", id: "engine" }`:
- one sub-goal per profiled source (`Profile <source title>`);
- one step per profile pivot of that source, from `{ type: "source", value: <source id> }`, over the case window;
- free and weight as the registry says; estimates as the plan module makes them.
The stage manifest's `profile: { sources: [ids] }` (or `"all"`) says which sources. Then the run waits at the plan gate. A person accepts it, giving the costly steps a budget or leaving them out. In a probe child, `probeAcceptPlan` accepts the free steps, unchanged. The existing `research` stage runs the accepted steps through `runQuery`, so every query is `query.issued`, then `query.result` or `query.failed`, priced, budgeted and hashed as any step is. `profile` itself issues no query.

**7. How `compare` decides, in code.** `compare` (`runs: script`, role `compare`, no gate) reads the stage manifest's `compare: { rules: [...], declared: true|false }`. Rule kinds:
- `gap { pivot, entity, bucket, count, bucket_ms, min }`: over the window's buckets, each maximal run of buckets whose count is below `min` (a missing bucket counts 0) becomes a `deviate` item. Its cause is `gap`, its interval is [first bucket, last bucket + bucket_ms), and its amount is `{ value: run × bucket_ms / 3_600_000, unit: "hours" }` (bucket_ms must divide an hour or be a whole number of hours). With no run, one `conform` item.
- `coverage { pivot, entity, key, count, expected_pivot, expected_key }`: each expected key value with no observed row becomes `deviate`, cause `coverage`, no interval. Otherwise `conform`.
- `duplicate { pivot, entity, at, count }`: rows with count > 1 become one `deviate` item, cause `duplicate`, interval [min at, max at + 1 s). With none, `conform`.
- `declared` (when `declared: true`): every quality note of a profiled source with a `kind` becomes a `declared` `deviate` item: the note's kind as cause, its from/to as interval, its amount and unit.
A rule whose pivot's step did not finish gives `unknown`, cause `other`, observed `"not measured"`. Items are sorted by entity, then cause, then interval start, with `<`. `coverage = { checked: entities with a measured item, in_scope: entities the rules name }`. `compare` writes one card (`kind: "result"`, `made_by: "system"`, `query: null`, `source: null`). Its columns are `entity, cause, check, expected, observed, verdict, basis, from, to, amount, unit, cites`. It carries `derived: { by: "compare", inputs: <blob ref>, from: [card ids] }`, and its marking is the strictest of the cards read. The inputs blob holds `{ format: 1, rules, declared_notes, window, results: [{ card, step, pivot, blob }] }`. It reads full results from the result blobs with `rowsOfBlob`, never the card preview. A replay runs the same code over the same recorded blobs.

**8. Where source-health truth comes from.** pivot's build already knows what the mess did (`mess.record`). v0.4.0 adds `sourceHealthTruths(company, mess)` and writes `truth/source-health-<k>.json`. There is one per 7-day window of the period, the last one shorter, at most 5; TINY_PARAMS (4 days) gives 1. Each is a GroundTruth of format 2:
- `kind: "source-health"`, `storyline: "source-health-<k>"`, `malicious: false`;
- a task with `case_type: "source-gap"`, starting `[]` and seed route `[]`; the question: "Are the sources complete, unique and on time between <from> and <to>, and where are they not?";
- one finding per item, in words, built from the record (e.g. "proxy holds no row between <from> and <to>");
- `parts`: `items` (set, `iou_min` 500, weight 60), `gap-hours` (metric on `select: "proxy|gap"`, truth 6, tolerance 1, weight 10, only in the week that has the gap), `skew-minutes` (metric on `wifi|skew`, truth 7, tolerance 1, weight 10); `claims_weight` 20.
The item mapping (cause and interval per rule) is the Ruling in `rulings.md`. `mess.json` is unchanged. The workbench's `synth tasks` reads these files beside the storylines' and labels them `health-<k>`, a neutral label (a week number says nothing of a verdict).

**9. How a source-health task is seeded.** `seed-tasks` runs the `source-health` loop on the scripted model (Ruling). The person accepts the plan with no budget, so free steps only run, and approves the product. The seeded product holds code's measured and declared items and one finding that judges nothing, never the truth.

**10. How the envelope is ready for triage notes and incident reports.** The first construct after slices 16 to 18 is a SOC + CSIRT simulated month. The design keeps room for it:
- *Triage note* (slice 18): `kind: "triage-note"` with `disposition` (`fp | benign-tp | tp-escalate | duplicate | needs-info`) and `route`. The part fields `disposition` and `route` are reserved now. A TN is scored by a `label` part with a `credit` row, the roadmap's TP/FP cost matrix with each row a truth. A `forbid` on `disposition` with `["fp"]` for a true alert is the "TP called FP" hard fail.
- *Incident report* (assessment, variant `incident`): `verdict`, `entities` with roles (`actor`, `affected`, `infrastructure`), `window`. A `forbid` on `entities` with role `actor` names the cleared party, which is the innocent-holder test (slice 22). The timeline scorer comes in slice 24.
- The reserved envelope names (`from`, `to`, `signed_by`, `asks`, `case_refs`, …) are refused by the product shape now, so slices 17 and 19 define them with no old product in the way.

**11. What stays out.** No negative scores (Ruling). No `ranking`, `timeline`, `calibration`, `cluster` or `checklist` scorer (later slices). No custody, scope or leakage hard-fail. No `criterion`, `compute` or `match` stage. No `baseline` context kind (slice 21). No standing budget for probes (slice 20). No profile pivots for the real lake.

## What can run in parallel

Tasks in one wave touch disjoint files. A wave starts when the one before it is committed. Part B waves B1 to B4 do not wait for Part A.

| Wave | Repository | Tasks |
|---|---|---|
| A1 | pivot `<pivot>` | **Task 0** (truth parts, format 2, storyline `truth.parts`) ∥ **Task 1** (structured quality notes, profile pivots, `source` type) |
| A2 | pivot `<pivot>` | **Task 2** (source-health truths, the nine storylines' parts, build, docs, v0.4.0 tag); then the owner pushes branch and tag |
| B1 | workbench `<repo>` | **Task 3** (the envelope, card `derived`) |
| B2 | workbench | **Task 4** (parts, scorers, sheet shapes, byte identity) ∥ **Task 5** (pure compare) |
| B3 | workbench | **Task 6** (known answers with parts: set, read, copy, route, CLI) ∥ **Task 7** (profile and compare stages, roles, manifest fields) |
| B4 | workbench | **Task 8** (`propose_facts`, `propose_item`, products of both kinds) ∥ **Task 9** (verify) ∥ **Task 10** (pin pivot v0.4.0, 0.16.0; needs the pushed tag) |
| B5 | workbench | **Task 11** (synth: parts from truth, source-health tasks, the overlay loop, seeding) ∥ **Task 12** (GUI and documents) |
| B6 | workbench | **Task 13** (acceptance and boundaries) |

## File Structure

**pivot (`<pivot>`):**

| File | Responsibility | Task |
|---|---|---|
| `src/synth/truth.ts`, `src/synth/storyline.ts`, `tests/synth/truth.test.ts`, `tests/synth/storyline.test.ts` | `TruthPart`, GroundTruth format 2, `readGroundTruth` 1 and 2; `truth.parts` parsed, templated and checked | 0 |
| `src/catalogue/manifests.ts`, `src/catalogue/registry.ts`, `src/plan/search.ts` and `follow.ts` (route exclusion), `synth/catalogue/types.yaml`, `synth/catalogue/pivots.yaml`, `src/synth/mess.ts` (note kinds only), tests | quality notes' `kind`/`amount`/`unit`; `profile: true` pivots, statically checked, never a route; type `source`; the profile pivots; the mess's notes carry kinds | 1 |
| `src/synth/health.ts` (new), `src/synth/build.ts`, `synth/storylines/*.yaml`, `tests/synth/health.test.ts`, `tests/synth/acceptance.test.ts`, `README.md`, `docs/design.md`, `src/version.ts`, `package.json` | `sourceHealthTruths`; the build writes them; parts on nine storylines; v0.4.0 | 2 |

**workbench (`<repo>`):**

| File | Responsibility | Task |
|---|---|---|
| `src/core/envelope.ts` (new), `src/core/types.ts` (Product, Card), `src/core/state/analysis.ts` (`isProduct`), `tests/core/envelope.test.ts` | Product kinds, the assessment extras, CR items, reserved names; `Card.derived` | 3 |
| `src/core/parts.ts` (new), `src/core/score.ts`, `src/core/state/improve.ts`, `src/core/types.ts` (answer.known payload), `tests/core/parts.test.ts`, `tests/core/score-golden.test.ts` | Part shapes and scorers; `scoreOutput` with parts; fold and blob shapes; golden byte identity | 4 |
| `src/core/compare.ts` (new), `tests/core/compare.test.ts` | `compareRows(inputs, rowsOf)`: pure rules over rows | 5 |
| `src/pipeline/improve/answers.ts`, `src/pipeline/improve/judge.ts` (`answersOf` copy only), `src/server/improve-routes.ts`, `src/cli/improve.ts`, tests | Parts set, validated, redacted, read, copied; route and CLI | 6 |
| `src/pipeline/manifests.ts`, `src/pipeline/stages/profile.ts` (new), `src/pipeline/stages/compare.ts` (new), `src/pipeline/engine.ts` (runner map), `src/pipeline/plans.ts` (a plan proposed by code), tests | Roles `profile`, `compare`; manifest fields `profile`, `compare`, `product`; the two runners | 7 |
| `src/agents/tools/analysis.ts`, `src/agents/tools/index.ts`, `src/agents/draft.ts`, `src/pipeline/stages/assemble.ts`, tests | `propose_facts`, `propose_item`; `buildProduct` for both kinds; per-kind checks | 8 |
| `src/core/verify.ts`, `src/cli/verify.ts`, tests | Parts in rescore; `verifyCompare` | 9 |
| `package.json`, `bun.lock`, `src/core/casefile.ts` (version), `tests/repo/pivot-seam.test.ts` | Pin pivot `v0.4.0`; 0.16.0 | 10 |
| `src/synth/tasks.ts`, `answer.ts`, `seed.ts`, `seed-script.ts`, `build.ts`, `synth/root/case-types.yaml`, `synth/root/loops/source-health.yaml`, `synth/root/stages/*.yaml` (new), `synth/root/context/source-health-profile.yaml` (new), tests | Parts from truth; source-health tasks; overlay loop; seeding | 11 |
| `src/web/panels/answer.ts`, `src/web/views/loop.ts` (score detail), `src/web/style.css`, `README.md`, `docs/synthetic-company.md`, `docs/known-answers.md` (new), `tests/repo/readme.test.ts` | Parts shown read-only; CR items shown; documents | 12 |
| `tests/synth/source-health.acceptance.test.ts` (new), `tests/server/boundaries.test.ts`, `tests/repo/hygiene.test.ts` (one test) | End to end on the scripted model; blindness; boundaries | 13 |

## Review Focus

Inputs a person will meet, most likely first. Each has its test in the task named.

1. **An improve run over slice 14 tasks after the upgrade.** Same answers blob, same sheet blob, same summary: byte-identical. *Task 4 Step 1; Task 13 Step 4.*
2. **A known answer with parts set on a product of the wrong kind** (an `items` part on an assessment). It is accepted, since parts describe the answer and not the product, and scores 0 on that part. The lens says why. *Task 4 Step 3; Task 12.*
3. **A part whose field and scorer do not go together** (`interval` on `verdict`), a duplicate part id, nine parts, `claims_weight` without parts, parts without `claims_weight`. Each is refused with its sentence, and nothing is written. *Task 6 Step 1.*
4. **A forbid hit on a draft that otherwise scores 1000.** It scores 0; `failed` names the part; verify agrees. *Task 4 Step 3; Task 9 Step 1.*
5. **A probe child of source-health.** The costly profile steps are not accepted, compare gives `unknown`/`other` items for them, and the run finishes and is scored. No gate other than the free-steps plan gate is passed by code. *Task 7 Step 3; Task 13 Step 3.*
6. **A person accepts the source-health plan with a budget that covers only some costly steps.** The unpaid steps do not run and their entities are `unknown`, not `conform`. *Task 7 Step 3.*
7. **An analyst's stated item that contradicts a measured one** (`proxy|gap` stated `conform`, or measured `deviate` restated `unknown`). Refused by `propose_item` with the sentence. *Task 8 Step 1.*
8. **A tampered compare card or inputs blob.** verify says `compare: BROKEN` with the card and the first differing row. *Task 9 Step 3.*
9. **A profile pivot that names another source's table, has no `group by` or omits the window.** pivot refuses the catalogue with the sentence. *Task 1 Step 1.*
10. **A format 1 truth (a slice 15 setup) given to `synth answer`.** The answer has no parts, as before. *Task 11 Step 3.*
11. **A storyline whose verdict part disagrees with `malicious`, or whose entity part names a value not in its entities.** Refused when it loads. *Task 0 Step 3.*
12. **A product holding a reserved envelope name** (`signed_by`). Refused by the product shape, so the draft is not accepted. *Task 3 Step 1.*

---

## Part A: pivot v0.4.0

### Task 0: Truth parts, GroundTruth format 2, storyline `truth.parts`

**Repository:** pivot (`<pivot>`). Wave A1 (beside Task 1). Brief: `task-0-brief.md`.

**Files:** Modify `src/synth/truth.ts`, `src/synth/storyline.ts`. Test `tests/synth/truth.test.ts`, `tests/synth/storyline.test.ts`.

**Interfaces (Produces):**
```ts
// src/synth/truth.ts
export const GROUND_TRUTH_FORMAT = 2;
export const TRUTH_KINDS = ["storyline", "source-health"] as const;
export const PART_LIMITS = { parts: 8, set: 64, key: 200, forbid: 16, weight: 100 } as const;
export type TruthPart = /* the same JSON shape as the workbench's AnswerPart (plan §1) */;
export interface GroundTruth { /* format 1 fields */ ; format: 1 | 2; kind?: "storyline" | "source-health"; parts?: TruthPart[]; claims_weight?: number }
export function readGroundTruth(bytes: Uint8Array): GroundTruth | null;   // format 1 exactly as before; format 2 with kind, parts, claims_weight
export function partProblem(p: unknown, i: number): string | null;          // the sentence, or null
```
Format 2 requires `kind`, `parts` (possibly empty) and `claims_weight`. Only `kind: "source-health"` allows `task.starting: []` and `seed_route: []`. A format 1 file reads to the same object it did. In `storyline.ts`, `truth` takes optional `parts` and `claims_weight`. Part values are templates rendered like claims (`none()`), and each is checked against the rendered truth: the verdict truth agrees with `malicious` (`hostile` ⇔ true); set keys are `type:value` of rendered `truth.entities`; the window interval lies within the events' span ± `slack_ms`. A storyline with no `parts` renders a format 2 truth with `parts: []` and `claims_weight: 100`.

- [ ] **Step 1: failing tests for the reader.** A format 1 fixture reads identically (deep-equal and the same `JSON.stringify`). Format 2 round-trips. Each malformed part is refused: unknown scorer, field/scorer mismatch, duplicate id, weight 0 or 101, nine parts, a 201-character key, an interval with `to` before `from`, `claims_weight` missing. Starting `[]` is refused for `kind: "storyline"` and accepted for `"source-health"`.
- [ ] **Step 2: FAIL, implement, PASS.**
- [ ] **Step 3: failing tests for storylines.** A fixture storyline with parts renders them with the cast's values. One whose verdict says `benign` while `malicious: true` is refused with the sentence. A set key not among the entities is refused. A window outside the events is refused. A storyline with no parts gives `parts: []`, `claims_weight: 100`.
- [ ] **Step 4: FAIL, implement, PASS. Step 5:** full run, typecheck. **Step 6: commit** `feat(synth): ground truth format 2 carries scored parts; storylines declare them`.

### Task 1: Structured quality notes, profile pivots, the `source` type

**Repository:** pivot. Wave A1 (beside Task 0). Brief: `task-1-brief.md`.

**Files:** Modify `src/catalogue/manifests.ts`, `src/catalogue/registry.ts`, the route search (`src/plan/search.ts`, `src/plan/follow.ts`: whichever offers pivots as routes), `src/synth/mess.ts` (the four notes get `kind`/`amount`/`unit`; nothing else in it changes), `synth/catalogue/types.yaml`, `synth/catalogue/pivots.yaml`. Test `tests/catalogue/*.test.ts` (the file that tests manifests), `tests/synth/catalogue.test.ts`, `tests/synth/mess.test.ts`.

**Interfaces (Produces):**
```ts
export interface QualityNote { id: string; text: string; from: string | null; to: string | null; kind?: QualityKind; amount?: number; unit?: "hours" | "minutes" }
export const QUALITY_KINDS = ["gap", "duplicate", "coverage", "skew", "partial"] as const;
export interface PivotManifest { /* as before */; profile?: true }
```
A profile pivot must have `from: source` and `to: source`, `needs_window: true`, and a query that names exactly one table, its source's, and holds `group by`. Its query need not hold `{value}`. `find_routes` and route search never offer it. A manifest that names none of the new keys loads to the same hash and fields. The synthetic catalogue gains the type `source` and these pivots, every query in SQLite's SQL with the window first in the where clause:
- `<source>_profile_hourly` for each guarded event source: `select substr(ts, 1, 13) as hour, count(*) as row_count from <table> where ts >= {window.from} and ts < {window.to} group by hour order by hour limit 500`;
- `flows_site_daily`: by `dt, site`;
- `assets_sites`: `select site, count(*) as hosts from assets group by site order by site`, on a table with no time column, no window;
- `dns_duplicate_keys`: `group by ts, <the dns identifying columns> having count(*) > 1 order by ts limit 500`.
The mess's notes gain kinds: `proxy-gap` → gap; `dns-duplicates` → duplicate; `flows-site-coverage` → coverage; `wifi-clock-skew` → skew, `amount: 7`, `unit: "minutes"`. Their text is unchanged.

- [ ] **Step 1: failing tests.** A profile pivot that names another table, lacks `group by`, lacks `needs_window` on a guarded table, or has `from: host` is refused with its sentence. A profile pivot is never in `find_routes` output. Each new synthetic pivot passes `assertReadOnly`, `checkGuardedShape` and `checkGuardrails` as rendered, and runs on a TINY lake, returning ≤ 500 rows for a 7-day window. A note with `kind: "nope"` is refused. Today's catalogue and the sample load to the same hashes.
- [ ] **Step 2: FAIL, implement, PASS. Step 3:** full run, typecheck. **Step 4: commit** `feat(catalogue): profile pivots and structured quality notes; the synthetic catalogue profiles its sources`.

### Task 2: Source-health truths, the nine storylines' parts, the build, v0.4.0

**Repository:** pivot. Wave A2. Consumes Tasks 0 and 1. Brief: `task-2-brief.md`.

**Files:** Create `src/synth/health.ts`. Modify `src/synth/build.ts`, `synth/storylines/*.yaml` (9), `src/version.ts`, `package.json`, `README.md`, `docs/design.md`, `tests/synth/acceptance.test.ts`. Test `tests/synth/health.test.ts`.

**Interfaces (Produces):**
```ts
// src/synth/health.ts
export const SOURCE_HEALTH_DAYS = 7;
export const SOURCE_HEALTH_TASKS_MAX = 5;
export function sourceHealthTruths(company: Company, record: MessRecord[]): GroundTruth[];   // pure; sorted by k
```
Build writes each to `truth/source-health-<k>.json` (checked with `readGroundTruth` before writing) and lists the tasks in its result's `tasks` after the storylines'. Each storyline YAML gets `parts` at the default weights (global constraints): `verdict` (label; benign ones `credit: { undetermined: 250 }`; malicious ones add `forbid` `["benign"]`), `entities` (set over the entities the truth names as involved, `beta2: 1`) and `window` (interval over the events' span, `slack_ms: 900000`), with `claims_weight: 50`.

- [ ] **Step 1: failing tests.** TINY_PARAMS gives 1 truth and DEFAULT_PARAMS gives 5. The week holding the proxy gap has `proxy|gap` with exactly the gap's interval and the `gap-hours` metric with truth 6, and the other weeks have neither. `dns|duplicate` is in its week only. `flows|coverage`, `wifi|skew`, `dhcp|random-mac` and `dns|partial` are in every week. `assets|rename` is in the weeks from its day on. The question holds the window and no cause word (`gap`, `duplicate`, `rename`, `skew`, `coverage`). Two builds give the same bytes. Every storyline truth is format 2 with parts that pass `partProblem`.
- [ ] **Step 2: FAIL, implement, PASS.**
- [ ] **Step 3:** documents (README: format 2 and the parts; design: health truths), `VERSION = "0.4.0"`, package version. **Step 4:** full run, typecheck. **Step 5: commit** `feat(synth): source-health truths from the mess and scored parts on every storyline; v0.4.0`. **Step 6:** `git tag -a v0.4.0 -m "v0.4.0: scored truth parts, profile pivots, source-health truths"`. Do not push; report the tag's commit to the controller.

---

## Part B: the workbench 0.16.0

### Task 3: The envelope and `Card.derived`

**Repository:** workbench (`<repo>`). Wave B1. Brief: `task-3-brief.md`.

**Files:** Create `src/core/envelope.ts`. Modify `src/core/types.ts` (Product, Card), `src/core/state/analysis.ts` (`isProduct`). Test `tests/core/envelope.test.ts`.

**Interfaces (Produces):**
```ts
export const PRODUCT_KINDS = ["assessment", "conformance-report"] as const;
export const VERDICTS = ["hostile", "benign", "undetermined"] as const;
export const ENTITY_ROLES = ["actor", "affected", "infrastructure", "context"] as const;
export const ITEM_VERDICTS = ["conform", "deviate", "unknown"] as const;
export const ITEM_BASES = ["measured", "declared", "stated"] as const;
export const CAUSES = ["gap", "duplicate", "coverage", "skew", "rename", "random-mac", "partial", "other"] as const;
export const RESERVED_ENVELOPE = ["version", "supersedes", "compartments", "tenant", "from", "to", "audience", "case_refs", "derived_from", "requirement_refs", "asks", "deadline_clock", "criterion", "signed_by"] as const;
export interface Entity { role: EntityRole; type: string; value: string; cites: string[] }
export interface CrItem { entity: string; cause: Cause; check: string; expected: string; observed: string; verdict: ItemVerdict; basis: ItemBasis; interval: { from: string; to: string } | null; amount: { value: number; unit: string } | null; cites: string[] }
// Product gains: kind?: "conformance-report"; variant?: string; verdict?: Verdict; entities?: Entity[]; window?: { from: string; to: string; cites: string[] };
//                items?: CrItem[]; coverage?: { checked: number; in_scope: number }; method?: string
// Card gains: derived?: { by: "compare"; inputs: BlobRef; from: string[] }
export function kindOf(p: Product): "assessment" | "conformance-report";
export function envelopeProblem(p: Product): string | null;   // per-kind shape: CR needs items/coverage/method; an assessment holds none of them; no reserved name; limits
```
`isProduct` adds `envelopeProblem(x) === null`. `kind: "assessment"` is refused (it is never written).

- [ ] **Step 1: failing tests.** A product of today has the same hash before and after; it is checked by the hash a test computes on unmodified code (paste it as a literal at RED). A CR with no `coverage` is refused. An assessment with `items` is refused. A product with `signed_by` is refused. `kind: "assessment"` is refused. 65 items are refused. A card with no `derived` keeps its hash.
- [ ] **Step 2: FAIL, implement, PASS. Step 3:** full run, typecheck. **Step 4: commit** `feat(core): a product envelope with the conformance-report kind and assessment facts`.

### Task 4: Parts, scorers, sheet shapes, byte identity

**Repository:** workbench. Wave B2 (beside Task 5). Consumes Task 3. Brief: `task-4-brief.md`.

**Files:** Create `src/core/parts.ts`. Modify `src/core/score.ts`, `src/core/state/improve.ts`, `src/core/types.ts` (`Payloads["answer.known"]` and `KnownAnswerState` with optional `parts`, `claims_weight`). Test `tests/core/parts.test.ts`, `tests/core/score-golden.test.ts` (new), `tests/core/score.test.ts` (added cases).

**Interfaces (Produces):**
```ts
// src/core/parts.ts — pure, browser-safe, integers only
export const PART_SCORERS, PART_FIELDS, PARTS_MAX = 8, SET_TRUTH_MAX = 64, KEY_MAX = 200, FORBID_MAX = 16, IOU_MIN = 500;
export type AnswerPart; export interface SetItem; export interface Interval;
export function isAnswerPart(x: unknown): x is AnswerPart;
export function partsProblem(parts: unknown, claims_weight: unknown): string | null;   // the sentence: shapes, ids, field×scorer, limits, both-or-neither
export function iou(t: Interval, p: Interval): number;
export function producedOf(field: PartField, product: Product, role?: EntityRole): Produced | null;
export function scorePart(part: AnswerPart, product: Product): { id: string; score: number; hit?: true };
// src/core/state/improve.ts: AnswerCopy, OutputScore gain optional parts/claims_weight and parts/claims/failed; the shape checks accept them
// src/core/score.ts: scoreOutput(...) — no parts: unchanged body; with parts: plan §3
```
- [ ] **Step 1: the golden, before any change.** On unmodified code, build a slice 14 improve run with the existing fixture helpers (the scripted judge, single-claim answers, one repeat and three repeats). Record `sha256` of the answers blob and sheet blob and the canonical summary as literals in `tests/core/score-golden.test.ts`. They pass on a6bc622: this test guards and is not the RED. Commit it alone: `test(score): pin slice 14 score blobs before parts`.
- [ ] **Step 2: failing tests for the scorers** (the RED). Label exact, credit, missing. A set of entities with a role filter: duplicates in produced, both empty, `beta2: 2` against hand-computed integers. A set of items with intervals: IoU 499 vs 500 at `iou_min` 500, greedy order ties. Interval with slack. Metric at tolerance and tolerance + 1. Forbid hit zeroes a 1000 output and lists `failed`. Weighted combination with `claims_weight` 0, with a null claims component, and with Σw = 0 → null. An incomplete output gives all part rows 0. `rescore` of a sheet with parts is canonical-equal. Old `OutputScore` and `AnswerCopy` shapes still read.
- [ ] **Step 3: FAIL, implement, PASS; the golden still passes. Step 4:** full run, typecheck. **Step 5: commit** `feat(score): multi-part known answers scored in code: label, set, interval, metric and forbid`.

### Task 5: The pure compare

**Repository:** workbench. Wave B2 (beside Task 4). Consumes Task 3 (types). Brief: `task-5-brief.md`.

**Files:** Create `src/core/compare.ts`. Test `tests/core/compare.test.ts`.

**Interfaces (Produces):**
```ts
export type CompareRule =
  | { rule: "gap"; pivot: string; entity: string; bucket: string; count: string; bucket_ms: number; min: number }
  | { rule: "coverage"; pivot: string; entity: string; key: string; count: string; expected_pivot: string; expected_key: string }
  | { rule: "duplicate"; pivot: string; entity: string; at: string; count: string };
export interface CompareInputs { format: 1; rules: CompareRule[]; declared: { source: string; note: QualityNoteLike }[]; window: { from: string; to: string };
  results: { card: string; step: string; pivot: string; blob: string }[] }
export function compareRulesProblem(x: unknown): string | null;
export function compareRows(inputs: CompareInputs, rowsOf: (blob: string) => { columns: string[]; rows: Json[][] } | null): { items: CrItem[]; coverage: { checked: number; in_scope: number } };
```
Plan §7 is the specification: bucket arithmetic in integer ms, the hour-aligned window, sorting with `<`. A result whose columns lack the named column gives `unknown`/`other` with observed `"the result has no column <c>"`.

- [ ] **Step 1: failing tests.** A 6-hour hole in hourly rows gives one gap item, the right interval, amount 6 hours. Two holes give two items. A hole at the window's edge is handled. No hole → conform. A site missing from flows → coverage deviate. Duplicate rows → one item with the interval. A declared note with kind → declared item. A missing result → unknown/other. Same inputs → canonical-equal output. A window not on the hour is still handled, with buckets aligned to `bucket_ms` from the window start.
- [ ] **Step 2: FAIL, implement, PASS. Step 3:** full run, typecheck. **Step 4: commit** `feat(core): compare joins expected and observed in code`.

### Task 6: Known answers with parts

**Repository:** workbench. Wave B3 (beside Task 7). Consumes Task 4. Brief: `task-6-brief.md`.

**Files:** Modify `src/pipeline/improve/answers.ts`, `src/pipeline/improve/judge.ts` (`answersOf` copies `parts`/`claims_weight` when present; nothing else), `src/server/improve-routes.ts`, `src/cli/improve.ts`. Test `tests/pipeline/improve/answers.test.ts`, `tests/pipeline/improve/judge.test.ts`, `tests/server/improve-routes.test.ts`, `tests/cli/improve.test.ts` (added cases).

`KnownAnswerInput` gains `parts?`, `claims_weight?`. `answerProblem` adds `partsProblem`. Strings in parts (keys, label truths, credit keys, forbid values) are redacted before the checks. The payload holds `parts`/`claims_weight` only when `parts` is non-empty. `knownAnswerOf` returns them when present. The `set_known_answer` schema gains `parts` (array of objects, checked by `partsProblem` in `perform`) and `claims_weight` (integer). `improve answer` gains `--parts FILE.json` and `--claims-weight N`.

- [ ] **Step 1: failing tests.** An answer with parts round-trips through the fold and `knownAnswerOf`. A single-claim answer's entry bytes equal those written by a6bc622 (the golden from Task 4). Each refusal sentence: field×scorer, ids, limits, both-or-neither. A secret in a part key is redacted. The route takes and refuses parts. The CLI reads a parts file. The Judge's answers blob holds parts only when the answer has them. `matcherParts` output is identical with and without parts.
- [ ] **Step 2: FAIL, implement, PASS. Step 3:** full run, typecheck. **Step 4: commit** `feat(improve): a known answer carries parts, set by the person, read by the Judge alone`.

### Task 7: The `profile` and `compare` stages

**Repository:** workbench. Wave B3 (beside Task 6). Consumes Tasks 3 and 5. Brief: `task-7-brief.md`.

**Files:** Modify `src/pipeline/manifests.ts` (ROLES add `profile`, `compare`; a stage of either runs `script` with no model, tools or schema; `profile` has `gate: plan`; fields `profile?: { sources: string[] | "all" }`, `compare?: { rules: CompareRule[]; declared: boolean }`, `product?: "conformance-report"` on a role-`assemble` stage only; each hashed only when present), `src/pipeline/engine.ts` (the runner map), `src/pipeline/plans.ts` (`proposeProfilePlan`: a plan built in code from profile pivots, through the same step builder and estimates the planner's plan uses). Create `src/pipeline/stages/profile.ts`, `src/pipeline/stages/compare.ts`. Test `tests/pipeline/stages/profile.test.ts`, `tests/pipeline/stages/compare.test.ts`, `tests/pipeline/manifests.test.ts` (added cases).

`profile` writes `plan.proposed` as `{ kind: "system", id: "engine" }` (plan §6) and finishes `pass`. The engine then waits at the plan gate as for any plan. It stalls with a sentence when a named source has no profile pivot. `compare` finds the plan's steps whose pivot a rule names and their `query.result` raw blobs. It builds `CompareInputs`, with the declared notes from the registry's source manifests when `declared` is true. It puts the inputs blob, runs `compareRows` and commits one compare card (plan §7). Its output is `{ items, coverage }` for the stage record.

- [ ] **Step 1: failing tests (manifests).** A profile stage with a model is refused, and so is a compare stage with tools. `product` on a non-assemble stage is refused. A sample stage manifest keeps its hash. The sample's loop locks keep their hashes (the existing lock tests still pass).
- [ ] **Step 2: FAIL, implement, PASS.**
- [ ] **Step 3: failing tests (stages)** (a TINY synthetic lake; Task 10 not needed. Use a temporary root with `sql` sources over a fixture SQLite file and profile pivots written in the test). Profile proposes one step per pivot with the right free/costly flags and waits at the plan gate, and no `gate.passed` is written by code. A person accepts all steps; research runs them; compare writes one card whose rows match `compareRows` over the result blobs; the card is marked the strictest of its inputs. A person accepts only the free steps: the costly ones' entities are `unknown`/`other`. A probe child: `probeAcceptPlan` accepts free steps only, the run completes, `probeVeto` is never hit. Replaying the case's model and query records gives the same entries.
- [ ] **Step 4: FAIL, implement, PASS. Step 5:** full run, typecheck. **Step 6: commit** `feat(pipeline): profile proposes aggregate-only steps in code; compare makes conformance items in code`.

### Task 8: `propose_facts`, `propose_item`, products of both kinds

**Repository:** workbench. Wave B4 (beside Tasks 9 and 10). Consumes Tasks 3 and 7. Brief: `task-8-brief.md`.

**Files:** Modify `src/agents/tools/analysis.ts`, `src/agents/tools/index.ts` (`STAGE_TOOLS` gains the two), `src/agents/draft.ts` (`DraftWork` holds facts and stated items; `buildProduct` takes the kind and the compare card), `src/pipeline/stages/assemble.ts` (reads `stage.product`; finds the latest compare card; tells the analyst the facts or items it may state). Test `tests/agents/tools/analysis.test.ts`, `tests/agents/draft.test.ts`, `tests/pipeline/stages/assemble.test.ts` (added cases).

- `propose_facts { why, verdict?, entities?, window?, cites }` is refused in a CR stage. Every entity and the window cite live cards. The latest call wins per field.
- `propose_item { why, entity, cause, check, observed, verdict: "deviate" | "unknown", interval?, amount?, cites }` is refused in an assessment stage. It is refused, with the sentence, when a measured item has the same key and a different verdict. It is limited to `ITEMS_MAX` with the measured and declared items.
- `buildProduct` for a CR: `kind`, `variant` (the compare stage's `variant` or `"coverage"`), `items` (the compare card's rows as items, then the stated ones, sorted as in compare), `coverage` and `method` from the compare card (`"compare: <rule kinds>"`). For an assessment, the facts are present only when proposed, so a draft that proposed none hashes as today. A per-kind problem (`envelopeProblem`) is a stall with the sentence.

- [ ] **Step 1: failing tests.** Each tool's refusals. A CR draft copies the measured items verbatim, so a model cannot edit one. An assessment draft with no facts has today's hash. The sample's scripted runs keep their product hashes (the existing acceptance tests pass unchanged).
- [ ] **Step 2: FAIL, implement, PASS. Step 3:** full run, typecheck. **Step 4: commit** `feat(agents): the analyst states verdicts, entities, windows and stated items; products of both kinds`.

### Task 9: verify

**Repository:** workbench. Wave B4. Consumes Tasks 4, 5 and 7. Brief: `task-9-brief.md`.

**Files:** Modify `src/core/verify.ts`, `src/cli/verify.ts`. Test `tests/core/verify.test.ts`, `tests/cli/verify.test.ts` (added cases).

`verifyScores` needs no new path for parts (rescore). Add cases proving it catches a changed part score, a changed `failed`, a changed `claims`. Add `verifyCompare(caseDir): { ok; cards: number; problem: string | null }` (plan §5) and its lines; a case with no compare card prints nothing.

- [ ] **Step 1: failing tests.** A sheet with parts verifies `ok`. A part score edited in the blob gives `BROKEN` naming the output. A compare card whose row was edited, an inputs blob that names a result blob not of an accepted step, and a missing result blob each give `compare: BROKEN` with the reason. A slice 14 case prints exactly the lines it printed before.
- [ ] **Step 2: FAIL, implement, PASS. Step 3:** full run, typecheck. **Step 4: commit** `feat(verify): part scores and compare cards recomputed from the case's own blobs`.

### Task 10: pivot v0.4.0 and 0.16.0

**Repository:** workbench. Wave B4. Needs the owner to have pushed pivot's `v0.4.0`. Brief: `task-10-brief.md`.

**Files:** `package.json` (version `0.16.0`; pin `#v0.4.0`), `bun.lock`, `src/core/casefile.ts` (`WORKBENCH_VERSION`), `tests/repo/pivot-seam.test.ts`.

- [ ] **Step 1: failing test.** The seam test expects `pivot/version` `0.4.0` and imports `readGroundTruth`, `GROUND_TRUTH_FORMAT === 2`, `TruthPart`, `sourceHealthTruths` and the `profile` pivot field. **Step 2:** `bun install` (the pin), PASS. **Step 3:** full run, typecheck: every slice 15 synth test still passes (format 1 truths still read). **Step 4: commit** `chore: pivot v0.4.0; workbench 0.16.0`.

### Task 11: Synth: parts from truth, source-health tasks, the overlay loop, seeding

**Repository:** workbench. Wave B5 (beside Task 12). Consumes Tasks 6, 7, 8 and 10. Brief: `task-11-brief.md`.

**Files:** Modify `src/synth/tasks.ts`, `src/synth/answer.ts`, `src/synth/seed.ts`, `src/synth/seed-script.ts`, `src/synth/build.ts` (the overlay: the investigation loop's assemble lists `propose_facts`; the source-health loop, stages, profile; the scripted script for seeding source-health), `synth/root/case-types.yaml` (adds `source-gap`). Create `synth/root/loops/source-health.yaml`, `synth/root/stages/profile.yaml`, `compare.yaml`, `assemble-report.yaml`, `synth/root/context/source-health-profile.yaml`. Test `tests/synth/tasks.test.ts`, `answer.test.ts`, `seed.test.ts`, `build.test.ts` (added cases).

- The source-health loop: `profile` (gate plan) → `research` → `compare` → `assemble` (`product: conformance-report`, tools `list_cards, read_card, propose_item, propose_narrative, propose_assessment, request_research, ask_person`) → `checks` → `publish`.
- `compare.rules`: a gap rule on each `<source>_profile_hourly` with `min: 1`; coverage `flows_site_daily` against `assets_sites`; duplicate `dns_duplicate_keys`; `declared: true`.
- `readTruths` also reads `truth/source-health-*.json`. Their labels are `health-<k>`, and `--only` takes them. `caseInput` gives them `starting: []`. `answerFromTruth` passes `parts`/`claims_weight` when the truth is format 2 and has parts.
- `seed-tasks` seeds a `source-gap` task on the `source-health` loop (Ruling), with the person accepting with no budget.

- [ ] **Step 1: failing tests (tasks/answer).** A v0.4.0 TINY setup makes the storyline cases and 1 source-health case labelled `health-1`. `synth answer` on a published storyline case writes parts equal to the truth's. On a format 1 truth fixture it writes no parts, and its bytes equal slice 15's. No entry or blob of any case holds a part key or a truth item key.
- [ ] **Step 2: FAIL, implement, PASS.**
- [ ] **Step 3: failing tests (seed).** `seed-tasks` publishes the source-health case. Its product is a CR with only measured items over free sources and declared items, and no stated item. No costly query is issued. The known answer has the `items` part. A slice 15 setup's seed behaves as before.
- [ ] **Step 4: FAIL, implement, PASS. Step 5:** full run, typecheck. **Step 6: commit** `feat(synth): scored parts from the truth and source-health tasks from the mess`.

### Task 12: GUI and documents

**Repository:** workbench. Wave B5. Consumes Tasks 3, 4, 6 and 8. Brief: `task-12-brief.md`.

**Files:** `src/web/panels/answer.ts` (parts listed read-only under the claims: scorer, field, weight, truth size, never the truth's values in a probe child's or improve case's views), the improve lens score detail (per output: claims, each part's score, `failed`), the product view (CR items as a table with verdict and basis; assessment facts as a line), `src/web/style.css`, `README.md`, `docs/synthetic-company.md`, `docs/known-answers.md` (new: parts, scorers, formulas, fields, the envelope and what slices 17 and 18 add), `tests/repo/readme.test.ts`, the web tests that cover these panels.

- [ ] **Step 1: failing tests** (the web tests' DOM harness): a known answer with parts shows its rows; a sheet with parts shows each part's score and the forbid hit; a CR product shows its items. README names `source-health`, the parts and `--parts`. **Step 2: FAIL, implement, PASS. Step 3:** full run with `WORKBENCH_REQUIRE_BROWSER=1`, typecheck. **Step 4: commit** `feat(web): parts, conformance items and facts shown; docs`.

### Task 13: Acceptance and boundaries

**Repository:** workbench. Wave B6. Consumes everything. Brief: `task-13-brief.md`.

**Files:** Create `tests/synth/source-health.acceptance.test.ts`. Modify `tests/server/boundaries.test.ts`, `tests/repo/hygiene.test.ts` (one test).

- [ ] **Step 1: failing tests (the run).** On a TINY v0.4.0 setup and the scripted model, a person runs the source-health case: profile, plan accepted with a budget for every step, research, compare, assemble with one stated item, checks, publish. Then `synth answer`. The proxy gap and the dns duplicate, if the week holds them, are measured `deviate` items with the truth's intervals.
- [ ] **Step 2: failing tests (improve).** `seed-tasks`, then an improve run on `source-health`, one candidate, one repeat, scripted: `judge.scored` holds part rows; `verify` says `scores: ok` and `compare: ok`; the probe children issued no costly query and passed no gate but the free-steps plan gate.
- [ ] **Step 3: failing tests (blindness and boundaries).** No file under `src/pipeline`, `src/agents`, `src/server`, `src/core` or `src/web` imports `src/synth`. No model request's text in any probe child or improve case holds a truth item key or a part value. The `/api` answer routes of a probe child show no parts. The hygiene test refuses a 10.x dotted quad in `synth/root/**`.
- [ ] **Step 4:** the slice 14 golden still passes, and the slice 14 and 15 acceptance tests pass unchanged. **Step 5:** full run, typecheck. **Step 6: commit** `test: slice 16 acceptance: source-health scored against the mess, blind and exact`.
