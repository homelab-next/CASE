# Alerts, changes and triage at volume on the stack (slice 18b) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The stack-shaped synthetic company gets an L1 queue. PATH v0.7.0 makes the queue out of what the stack already has: the alert index `wazuh_alerts` at level 8 or more, grouped per entity within two hours into triage items, numbered by time. It closes the tells (every queue rule a storyline fires also fires on background rows: six new archive lines and a top-up), adds three content rules so the twins meet on one rule (ssh-key and travel-ssh on an SSH success from outside, insider-exfil and backup-job on a large transfer, it-admin on an encoded command), and adds a modelled ITSM source (`itsm_change_request`, `itsm_cmdb_ci`) whose change requests make every benign-true alert provable and whose criticality sets the hostile route. Every item gets a triage truth (format 2, kind `triage`) with a new **`cost`** part. CASE 0.19.0 adds the **triage note** (TN) kind, `propose_disposition`, loop #1 **`intake-triage`** in the stack layout's overlay (publish signed by a `soc-analyst` seat, route recorded with the seat kinds it reaches), the `cost` part and a class-balanced **queue score**, `synth triage` / `seed-tasks --triage` / `synth queue`, and a GUI **queue view**. After it: a SOC L1 queue of about 200 items a DEFAULT month, 9 storylines' detections among them, started by hand, scored by disposition and route, with stratified blind bulk tasks for improve.

**Architecture:** Two repositories, two parts, one hand-over (as in slices 16 and the stack layout).
- **Part A, PATH v0.7.0** (Tasks 0 to 3), in `<path>`, branch `slice-18-queue` off `main` 4f648f3. Task 0 (truth parts) and Task 1 (rules, content rules, queue lines, the v0.6.2 guard) side by side; Task 2 the ITSM source and catalogue additions; Task 3 the storylines' change rows, the queue, the triage truths, the build, the documents and the local tag `v0.7.0` (never pushed by a task).
- **Part B, CASE 0.19.0** (Tasks 4 to 13), in `<repo>`, branch `slice-18-triage` off `main` a23f26b. Tasks 4 to 8 need no new PATH and start alongside Part A. Task 9 pins `#v0.7.0` once the owner has pushed it; Tasks 10 to 13 follow. **No entry type, gate kind or stage role is added.** Added: one product kind, one stage tool, one stage product value, one stage key (`routes`), one part scorer, two part fields, an overlay loop, stage, profile, schema and case type in the stack layout only, three synth forms, one server read, one GUI screen.

**Tech Stack:** Bun 1.3.14, TypeScript 7 (strict), `bun test`, `bun:sqlite`. No new dependency.

**Inputs:** the roadmap (the owner's lake notes: §2 loop #1, §3 TN, §5, §6 slice 18) and `pd.md` (L1 alert triage), not copied into either repository; the earlier slice 18 plan and rulings (superseded where this one differs); PATH at 4f648f3 (`src/synth/stack/*`, `synth/catalogue-stack`, `synth/storylines-stack`, `src/synth/truth.ts`) and CASE at a23f26b. Decisions are the "Ruling:" lines in `slice-18b-briefs/rulings.md`; exact values in `slice-18b-briefs/global-constraints.md`; each task's brief is `slice-18b-briefs/task-N-brief.md`.

## Global Constraints

The full list, with every exact value, is `global-constraints.md`. Every task keeps all of it. In short:

- **Rules kept.** Only a person passes a gate in a real setup; the probe child's free-steps plan gate stays the only code exception. Personas sign only in synthetic setups, `simulated`, never counted. The person always overrules. No model decides a score. The judge stays blind. No lake row holds a label; no rule fires only on storylines. Synthetic never meets real. Public repositories hold synthetic names only.
- **Byte identity.** A generic PATH build is v0.6.2's (its golden unedited). Every v0.6.2 stack catalogue file but its README is byte-identical (additions are new files). The stack lake differs only as Task 1's guard allows. In CASE the slice 16 score golden, slice 17's run goldens and Task 4's parts-sheet pins pass unchanged before and after the pin moves; a generic setup gets no triage file; an answer without the new parts scores and sums byte-identically.
- **Added, all optional, none written by today's setups:** TN fields on `Product`; stage key `routes` (TN stages only); `AnswerPart` `cost`, fields `disposition`, `route`. PATH: `TruthPart` `cost`, `TRUTH_KINDS` `triage`, the stack's three rules, six queue lines, two tables, two types, six pivots.
- **Tests:** real RED first; `state.skipped` is `[]`; TINY stack builds in temporary folders; no absolute durations; injected clocks.
- **Process:** no `pgrep`, `until` or `while … grep` waits; nothing left running; no glob deletes; commits by path, never pushed.

## How the hard questions are answered

**1. What an alert is, and which become the L1 queue.** The stack's SIEM is the alert index: every archive row at level ≥ 3 is a `wazuh_alerts` row (`deriveAlert`). That index is about 620 rows a day at DEFAULT, nearly all logons, sudo and UniFi blocks: the analysts' search index, not a queue. The queue is the index at **`rule_level >= 8`**: Sysmon's custom rules (10–12), auditd from `/tmp` (10), the SSH burst rule (10), the member-added rule (8), the three new content rules (10), and Suricata severity 1–2 (as rule 100610 at 12 and 9). FIM and watched files (7), Suricata severity 3 (6) and UniFi blocks (3) stay below it. SafeLine attack events and the honeypot are the WAF's and the trap's own logs of what they handled, not alerts awaiting a decision: enrichment, not queue (so waf-burst and smart-tv have no item; ruled). Measured on v0.6.2 TINY builds, one per storyline: password-spray adds 100402 and 100310; phish-chain 100210, 100211 ×2, 100212; crypto-miner 100310 and 100610 at 9; firewall-beacon 100211 (and 24 blocks at 3); insider-exfil 100104; it-admin, ssh-key, travel-ssh, smart-tv only level 3; backup-job and waf-burst none. Hence the content rules.

```ts
// PATH src/synth/stack/queue.ts
export const QUEUE_LEVEL = 8, GROUP_HOURS = 2, ITEM_ALERTS_MAX = 16, QUEUE_ITEMS_MAX = 1000;
export interface QueueAlert { id: string; timestamp: string; rule_id: string; rule_description: string; agent_name: string; entity: { type: "host" | "address"; value: string } }
export interface QueueItem { item: string; entity: QueueAlert["entity"]; alerts: QueueAlert[]; first: string; last: string }
export function queueEntity(alert: Row, world: StackWorld): QueueAlert["entity"];   // agent, or for a sensor's alert the company host of its address, else the outside address
export function groupQueue(alerts: QueueAlert[]): QueueItem[];                       // (timestamp, id) order; per entity, < first + 2 h; ≤ 16; ids q-YYYYMMDD-NNNN
export function itemTask(item: QueueItem): PublicTask;                               // one template: title, question, starting, window [first − 24 h, last + 6 h), seed route
```

**2. How one triage item is grouped and deduplicated.** One item is one entity's queue alerts within two hours of its first (at most 16). The entity is the alert's agent, except a sensor's alert (Suricata, Zeek), whose entity is the company host of its address, else the outside address: a sensor is not the subject of its alerts. Password-spray's burst and `/tmp` command on one host minutes apart become one item; the mess's re-sent sensor buffer (copies alike but `ingested_at`, hence two alert ids) falls in its original's item, so duplicates are absorbed by grouping, and both ids are disposed by the one TN. Two items of one storyline on two hosts are two `tp-escalate` items (merging is slice 19). The grouping is public (computable from the lake); only dispositions and origins are secret.

**3. True vs false, and how truth labels every item without touching a row.** The build keeps, while placing rows, an origin map from each queue-level archive row's canonical key (without `ingested_at`) to a storyline id or a line name. After the lake is written, Task 3 reads the queue alerts back, groups them, and labels each item by its members' origins: a storyline row gives its storyline's disposition (malicious `tp-escalate`, benign `benign-tp`), a background row its line's (`QUEUE_LINES` say `fp` or `benign-tp`; every v0.6.2 line is `fp`); the item takes the highest (`tp-escalate > benign-tp > fp`). `fp` means routine activity trips the rule; `benign-tp` that a change request (or the storyline's own benign evidence) authorises what it detects. Tells closed: at v0.6.2 100310, 100402 and 100104 fire only on storylines, and in a TINY period 100210–100212 and 100610 at 9 may have no background alert; six queue lines (global constraints, own streams) and a top-up to two a period fix both. Content rules (renderer, only when the caller names no rule) put the twins on one rule. Nothing of truth is in the lake, the root or the item task; truth is `<synth>/truth/triage/<item>.json` plus `queue.json` (a subfolder: v0.6.2 readers of `truth/*.json` see nothing new).

**4. Whether PATH changes.** Yes: v0.7.0 (Part A). The queue and its truths cannot be made in CASE (they need the generator's origins); the tells need new background rows; the benign class needs change requests in the data; criticality needs a CMDB. These are a modelled ITSM source, `itsm`, of two tables in an ITSM's own naming (`itsm_change_request`: number, type, state, approval, short_description, requested_by, assigned_to, cmdb_ci, start/end, opened/closed; `itsm_cmdb_ci`: name, addresses, class, business_criticality, used_for, support_group, owned_by, internet exposure, data class), plus two types (`alert`, `change`) and six pivots in new files. Criticality sets the hostile route (criticality 1–2 → `incident-response`, else `investigation`).

**5. The `cost` scorer, exactly.**

```ts
// CASE src/core/parts.ts and PATH src/synth/truth.ts (the same JSON)
| { id: string; scorer: "cost"; field: "disposition"; truth: Disposition; costs: Record<Exclude<Disposition, truth>, number> }   // 0..1000 each; no weight; ≤ 1 per answer
```
`label` weighs a credit row inside its own weight, so beside claims and entities an FP called TP costs a fraction of 300; `forbid` is all or nothing, so a TP called `needs-info` (500) has no expression. `cost` multiplies the task: after the forbid check, `base` is today's weighted mean (or 1000 when nothing else is weighted) and `score = roundDiv(base × (1000 − cost), 1000)`, `cost` = `costs[produced]` (0 when equal, 1000 when the product states none). Its row is `{ id, score: 1000 − cost }`. An answer with no cost part takes today's path, so every sheet of today sums the same; `rescore` recomputes it with no new path. Scores stay 0..1000.

**6. The triage note on the envelope.**

```ts
// CASE src/core/triage.ts (browser-safe): DISPOSITIONS, ROUTES, ROUTE_ALLOWED, ALERT_TYPE = "alert", TN_ALERTS_MAX = 16, CAUSE_MAX = 600
// Product, kind "triage-note", variant "alert":
//   disposition; route; route_seats: string[] (code); alerts: string[] (code); cause?: { text; cites }; entities?: Entity[]; duplicate_of?: string
```
`envelopeProblem` for a TN: disposition known, route allowed with it; `alerts` 1..16; `route_seats` strings; `cause` required for `fp`/`benign-tp`; one `affected` or `actor` entity for `tp-escalate`; `duplicate_of` iff `duplicate`; no `verdict`/`window`, no CR or DR field, no reserved name; with the case's cards (Assemble), every cite live. `buildProduct` fills `alerts` from the starting values of type `alert` (refusing a case with none) and `route_seats` from the stage's `routes`. `product.md` gains a "Disposition" section for a TN only. `producedOf` reads `disposition` and `route` from a TN and `entities` from an assessment or a TN.

**7. Loop #1 and how it starts.** `intake-triage` (stack layout overlay): frame (one question, two to four hypotheses, one benign) → plan (plan gate, no signers) → research → `assemble-triage` (`product: triage-note`, `routes`, tools `list_cards, read_card, propose_disposition, propose_narrative, request_research, ask_person`) → checks → publish (`signers: { seats: [soc-analyst], quorum: 1 }`) → feedback; case type `alert-triage`; no sub-loop, so improve can target it. Rows as manual starts: a person opens a case on it from alert ids (any setup), or runs `synth triage` (stack setups: the queue's first N items by time, or all, each truth beside its case). Enrichment is the planner's free steps (`host_to_ci`, `host_to_changes`, `account_to_changes`). Event-started cases are slice 20.

**8. Routing by seat, recorded, not handed off.** The route is the analyst's proposal; the signed publish (a `soc-analyst` seat: `soc-l2` the person or `persona-l1` simulated in `acme`, the person with no org) is the decision. The TN's `route_seats` records the seat kinds the route reaches, from the stage's `routes` map (`incident-response → [incident-commander]`, `investigation → [soc-analyst]`, …), which is in the loop's hashed manifests, so replay == live and no stage reads the roles index or the org. The queue view adds, with an org bound, the seats acting as those kinds (`ir-lead`). No case, link, `to` or `case_refs` is written; slice 19 turns a published `tp-escalate` TN into an escalate edge.

**9. Scoring a queue of hundreds, class-balanced.**

```ts
// CASE src/core/queue.ts, pure
export interface QueueRow { case: string; item: string | null; seeded: boolean; truth: Disposition | null; answered: Disposition | null; score: number | null }
export function queueScore(rows: QueueRow[]): { scored: number; matrix: Record<Disposition, Record<Disposition | "none", number>>; cost: number; score: number | null };
```
A row is scored when its case has a published TN and a known answer with a cost part; its score is `scoreOutput`'s over the published product (code only). `score` is the rounded mean, over the truth dispositions present, of each one's mean task score; `cost` the sum of the cells' costs. Seeded rows, improve cases and probe children are left out. "All fp" over 6 hostile, 3 benign-true and 200 false items at base 1000 scores 633, not 970.

**10. Bulk tasks for improve (≤ 8 tasks).** Select takes the 8 newest published tasks of the case type. `seed-tasks --triage --count N` (≤ 64, default 24) seeds a **stratified** blind sample: up to ceil(N/3) items of each disposition present, by sha256(`<seed>:<item>`), filled from the rest, created in that sha256 order, each on `intake-triage` with the scripted seed (free plan steps only, a `needs-info`/`hold` TN, one finding that judges nothing), approved by the person; it prints counts only. So the 8 newest hold each class, and their order says nothing. Seed turns exist for every queue item, built from public tasks, so the shipped script reveals no subset. The improve sheet keeps its equal-weight mean.

**11. What stays out.** Handoffs, links, the escalate gate and bulk FP publish (slice 19); triggers, a live queue, a sim clock (slice 20); `duplicate`/`needs-info` truths, `tickets`, `hr_events` (slice 22); rule deployment and backtests (slices 25, 13); a WAF- or device-fed queue; a real-setup alert source; the generic layout.

## What can run in parallel

Tasks in one wave touch disjoint files. A wave starts when the one before it in its repository is committed. Part B waves B1 and B2 do not wait for Part A.

| Wave | Repository | Tasks |
|---|---|---|
| A1 | PATH `<path>` | **Task 0** (truth: `cost`, fields, `triage` kind, constants) ∥ **Task 1** (v0.6.2 guard; three rules, content rules; six queue lines and the top-up; projection) |
| A2 | PATH | **Task 2** (the ITSM source: two tables, background and covering changes, the CMDB; types, pivots, source manifest; explorer gate) |
| A3 | PATH | **Task 3** (storylines' change rows; origins; the queue; triage truths and index; build; tells and blindness; docs; 0.7.0; local tag). Then the owner scans and pushes branch and tag |
| B1 | CASE `<repo>` | **Task 4** (pins: base goldens, a parts-sheet golden) ∥ **Task 5** (the TN: constants, envelope, Product fields, fold shape) |
| B2 | CASE | **Task 6** (`cost` part, route label, forbid fields, queue score, verify) ∥ **Task 7** (`propose_disposition`, TN drafts, `routes` key, stage product, product.md, preflight) |
| B3 | CASE | **Task 8** (server queue read, GUI queue view, TN shown) ∥ **Task 9** (pin PATH v0.7.0, seam test; needs the pushed tag) |
| B4 | CASE | **Task 10** (stack overlay: loop, stage, profile, schema, case types per layout, seed turns) |
| B5 | CASE | **Task 11** (`synth triage`, `seed-tasks --triage`, `synth queue`, `show`, `answer`) ∥ **Task 12** (documents, roles index, routes consistency) |
| B6 | CASE | **Task 13** (acceptance, boundaries, 0.19.0) |

## File Structure

**PATH (`<path>`):**

| File | Responsibility | Task |
|---|---|---|
| `src/synth/truth.ts`, `tests/synth/truth.test.ts` | `cost` shape; fields `disposition`, `route`; `DISPOSITIONS`, `ROUTES`, `ROUTE_ALLOWED`, `TRIAGE_COSTS`; label/forbid values by field; `TRUTH_KINDS` `triage`; `readGroundTruth` | 0 |
| `tests/synth/stack/guard-v062.test.ts` (new, Step 1 on unmodified code), `src/synth/stack/kinds.ts` (`RULE_TABLE`, `TACTICS`, content rules), `src/synth/stack/queue-noise.ts` (new: `QUEUE_LINES`, quotas, rows, top-up), `src/synth/stack/noise.ts` (archive appends the queue rows; dispatch only), `src/synth/stack/tables.ts` (projection), `src/synth/build.ts` (the `queue: false` seam only), `tests/synth/stack/queue-noise.test.ts`, `tests/synth/stack/kinds.test.ts` | Guard; rules; lines; top-up | 1 |
| `src/synth/stack/itsm.ts` (new), `src/synth/stack/tables.ts` (two tables), `src/synth/stack/noise.ts` (two dispatches), `synth/catalogue-stack/sources/itsm.yaml`, `types-queue.yaml`, `pivots-queue.yaml` (new), `synth/catalogue-stack/README.md` (a section), `tests/synth/stack/itsm.test.ts`, `tests/synth/catalogue-stack.test.ts`, `tests/synth/explore-stack.test.ts` | ITSM tables; covering changes; CMDB; catalogue additions; explorer gate | 2 |
| `src/synth/stack/queue.ts`, `src/synth/stack/triage.ts` (new), `src/synth/build.ts` (origins, queue, `truth/triage/`), `synth/storylines-stack/{it-admin,travel-ssh,backup-job}.yaml`, `src/index.ts` (exports), `tests/synth/stack/queue.test.ts`, `tests/synth/stack/triage.test.ts` (new), `tests/synth/stack/tells.test.ts`, `tests/synth/storylines-stack.test.ts`, `tests/synth/acceptance-stack.test.ts`, `README.md`, `docs/design.md`, `src/version.ts`, `package.json` | Queue, truths, build, docs, 0.7.0 | 3 |

**CASE (`<repo>`):**

| File | Responsibility | Task |
|---|---|---|
| `tests/core/parts-golden.test.ts` (new) | A slice 16 parts sheet pinned by sha256 on the base | 4 |
| `src/core/triage.ts` (new), `src/core/envelope.ts`, `src/core/types.ts` (Product), the product shape guard (`src/core/state/shapes.ts` or where `isProduct` lives), `tests/core/envelope.test.ts`, `tests/core/triage.test.ts` (new) | TN constants, shape and checks | 5 |
| `src/core/parts.ts`, `src/core/score.ts` (only if it must pass the kind), `src/core/queue.ts` (new), `tests/core/parts.test.ts`, `tests/core/queue.test.ts` (new), `tests/core/verify.test.ts` | `cost`, fields, combine; `queueScore` | 6 |
| `src/agents/tools/analysis.ts`, `src/agents/tools/index.ts`, `src/agents/draft.ts`, `src/pipeline/stages/assemble.ts`, `src/pipeline/manifests.ts` (`STAGE_PRODUCTS`, `routes`), `src/pipeline/publish.ts` (product.md section), `src/cli/preflight.ts`, tests beside each | `propose_disposition`; TN drafts | 7 |
| `src/server/queue.ts` (new), `src/server/app.ts` (route), `src/web/views/queue.ts` (new), `src/web/app.ts` (`#/queue`), `src/web/views/topbar.ts`, `src/web/lenses/narrative.ts`, `src/web/style.css`, `tests/server/queue.test.ts`, `tests/web/queue.test.ts` (new), `tests/web/narrative.test.ts` | Queue read and view; TN shown | 8 |
| `package.json`, `bun.lock`, `tests/repo/pivot-seam.test.ts`, `tests/synth/stack-setup.test.ts` (only lines the new lake moves) | Pin `#v0.7.0`; seam | 9 |
| `synth/layouts/stack/{loops/intake-triage.yaml, stages/assemble-triage.yaml, context/intake-triage-profile.yaml, context/schemas/product.yaml, case-types.yaml}`, `src/synth/build.ts` (case types per layout), `src/synth/seed-script.ts`, `tests/synth/build.test.ts`, `tests/synth/seed-script.test.ts`, `tests/synth/stack-setup.test.ts` | Loop #1 and its files; seed turns | 10 |
| `src/synth/triage.ts`, `src/synth/queue.ts` (new), `src/synth/tasks.ts` (labels), `src/synth/seed.ts` (`--triage`), `src/synth/answer.ts` (only if needed), `src/synth/setup.ts` (show), `src/cli/synth.ts`, `tests/synth/triage.test.ts` (new), `tests/synth/seed.test.ts`, `tests/cli/synth.test.ts`, `tests/synth/blind.test.ts` | The three forms; blindness | 11 |
| `README.md`, `docs/triage.md` (new), `docs/known-answers.md`, `docs/synthetic-company.md`, `docs/gui-guide.md`, `docs/seats.md`, `reference/nice/roles.yaml`, `tests/repo/readme.test.ts`, `tests/reference/roles.test.ts`, `tests/repo/routes.test.ts` (new) | Documents; roles index; `routes` vs roles | 12 |
| `tests/synth/triage.acceptance.test.ts` (new), `tests/server/boundaries.test.ts`, `tests/synth/stack.acceptance.test.ts` (version line), `package.json`, `src/core/casefile.ts` | End to end; boundaries; 0.19.0 | 13 |

## Review Focus

Inputs a person will meet, most likely first. Each has its test in the task named.

1. **A generic PATH build, and today's CASE sample, improve run and TINY setups after the pin moves.** Same bytes, entries, hashes, verify lines. *PATH generic golden every task; Task 4; Task 9 Step 2; Task 13 Step 4.*
2. **A true item called `fp`.** Scores 0 whatever else it earned; `verify` recomputes 0. *Task 6 Step 1.*
3. **A false item called `tp-escalate`.** Keeps 700 of its base. *Task 6 Step 1.*
4. **A queue where every item is called `fp`.** Class score 633 at 6/3/200, the plain mean 970; the matrix shows the misses. *Task 6; Task 13.*
5. **A true and a false alert of one rule, and their items.** Same columns filled, same shapes, same template, interleaved ids; no storyline word in any row, task, title, question or `why`; no queue rule without two background alerts. *Task 1 Steps 1–3; Task 3 Steps 1, 3; Task 11.*
6. **A v0.6.2 background row whose rule a content rule moves.** Refused by the guard. *Task 1 Step 1.*
7. **A TN of `fp` with no cause, `tp-escalate` with no affected entity, `fp` routed to `incident-response`, a case with no alert.** Each refused with its sentence. *Tasks 5, 7.*
8. **An answer that names `cost` twice, a row missing a disposition, a cost over 1000, a cost part with a weight.** Refused. *Tasks 0, 6.*
9. **`synth triage`, `seed-tasks --triage`, `synth queue` output.** Item ids, counts, case ids only; `synth triage` reads no disposition. *Task 11.*
10. **An improve run on `intake-triage`.** Select takes the 8 newest seeded `alert-triage` tasks, each disposition present among them; the sheet holds cost parts; verify agrees. *Task 13.*
11. **The queue view before and after publication and answer.** Nothing before publish; no score before an answer; the route's seat kinds and, in `acme`, `ir-lead`. *Task 8.*
12. **A v0.6.2 stack setup opened with the new CASE, and a generic setup rebuilt.** Eleven case types, no `intake-triage`, no `truth/triage`. *Tasks 9, 10.*
13. **The explorer on the grown stack catalogue.** Every pair complete at five hops. *Task 2 Step 3.*

---

## Part A: PATH v0.7.0

### Task 0: Triage parts and the triage truth kind

**Wave A1** (beside Task 1). Brief: `task-0-brief.md`. **Files:** Modify `src/synth/truth.ts`. Test `tests/synth/truth.test.ts`.

- [ ] **Step 1: failing tests.** A `cost` part with a full row is a part; one missing a disposition, with an unknown one, with its own truth in `costs`, a cost over 1000 or under 0, a `weight`, or two cost parts in one list: each refused with its sentence. `label` on `route` with a route truth and route credit is a part; with a verdict truth refused. `forbid` on `disposition` takes dispositions only, on `route` routes only. `disposition` and `route` are no longer reserved. A triage truth (kind `triage`, a task with starting values and a seed route) reads back; a v0.6.2 storyline truth and a source-health truth read back as before. `TRIAGE_COSTS`, `DISPOSITIONS`, `ROUTES`, `ROUTE_ALLOWED` equal the global constraints. The generic golden passes.
- [ ] **Step 2: FAIL, implement, PASS. Step 3:** full run, typecheck. **Step 4: commit** `feat(synth): a cost part on a triage disposition, a route label, and the triage truth kind`.

### Task 1: The guard, three rules, the queue lines

**Wave A1** (beside Task 0). Brief: `task-1-brief.md`. **Files:** as the File Structure says.

- [ ] **Step 1: the guard, on unmodified code.** Write `tests/synth/stack/guard-v062.test.ts` recording the global constraints' v0.6.2 guard as literals, and the per-rule count of queue-level alerts of the TINY stack lake (for Step 3's report). It passes on 4f648f3; commit it alone (`test(synth): pin the v0.6.2 stack lake before the queue`).
- [ ] **Step 2: failing tests.** `RULES` has 100213, 100404, 100702 with levels, descriptions and techniques; the content rules fire on a hand-built event of each shape and not when the caller names a rule; `QUEUE_LINES` as the table; each line's rows are rendered by `renderKind` (shape equal to a background row of the kind), its quota `max(2, round(...))` for TINY, DEFAULT and a 6-day lake, its days and rows from its own streams; the top-up brings each of 100210, 100211, 100212 and 100610 (≥ 8) to two background alerts a TINY period; with `queue: false` the guard's digests equal; with the content rules, the archive rows whose rule differs from v0.6.2 are exactly storyline rows of ssh-key, travel-ssh, it-admin, backup-job and insider-exfil; every queue rule any storyline fires has ≥ 2 background alerts in TINY and DEFAULT (DEFAULT by `noisePlan` and line quotas, not a build); DEFAULT stack projection ≤ 1.4 GB.
- [ ] **Step 3: FAIL, implement, PASS.** Record `LARGE_TRANSFER_BYTES` and each line's DEFAULT count in the report. **Step 4:** full run, typecheck; generic golden unedited. **Step 5: commit** `feat(synth): the stack's queue rules: three content rules and background lines so no rule fires only on a storyline`.

### Task 2: The ITSM source and the catalogue additions

**Wave A2.** Consumes Task 1. Brief: `task-2-brief.md`. **Files:** as the File Structure says.

- [ ] **Step 1: failing tests.** `tablesOf("stack")` has 15 tables, the two new with the global constraints' columns, widths, keys and time column; background changes (count a day, numbers `CHG0010001…` by time, one change's rows share a number, 5 in 100 emergency raised after); every row of a covered line has a change covering its host and time, standing lines one change for the period; `itsm_cmdb_ci` one row per world host and infrastructure agent, criticality by role, dmz internet-facing, the renamed host under its old name; same draws on two builds; every other table's guard digest unchanged.
- [ ] **Step 2: FAIL, implement, PASS.**
- [ ] **Step 3: failing tests (catalogue).** The stack catalogue loads with the new files from a trusted root; `sources/itsm.yaml` lists both tables' columns in order with a note for each and says it is modelled; the two types compile and match `1759366801.000123` and `CHG0010001` and nothing of the v0.6.2 types' samples; the six pivots render, pass the guard and plan checks and return rows on TINY; every v0.6.2 catalogue file but README has its v0.6.2 sha256 (recorded on the base); the explorer gate holds (every ordered pair complete at five hops, every pair a route at the defaults). If the gate fails, drop a yield, never raise a cap; record the counts in the README.
- [ ] **Step 4: FAIL, write, PASS. Step 5:** full run, typecheck. **Step 6: commit** `feat(synth): a modelled ITSM source: change requests that cover the benign alerts and a CMDB with criticality; alert and change types and pivots`.

### Task 3: Storylines' changes, the queue, triage truths, v0.7.0

**Wave A3.** Consumes Tasks 0 to 2. Brief: `task-3-brief.md`. **Files:** as the File Structure says.

- [ ] **Step 1: failing tests (queue).** `queueEntity` on an agent alert, a Suricata alert (the company host of its address), an alert with only outside addresses; `groupQueue` over hand-built alerts: two hours, per entity, 16 cap, ids by day and time, the re-sent copy in its original's item; `itemTask` template exactly; `QUEUE_ITEMS_MAX + 1` refused.
- [ ] **Step 2: FAIL, implement, PASS.**
- [ ] **Step 3: failing tests (truths).** On TINY and a 6-day lake: the nine storylines each have one or more items with their dispositions, waf-burst and smart-tv none; every other item is its lines' disposition; one `truth/triage/<item>.json` per item (reads back, kind `triage`, parts as the global constraints, route by CMDB criticality) and `queue.json`; it-admin, travel-ssh and backup-job carry covering change rows and their investigation truths' summary, findings, entities and parts equal v0.6.2's; tells: an item's task holds no storyline id or title word, a true and a false item's tasks differ only in values, the change rows of storylines and background have one shape; a generic build writes no `truth/triage` (golden unedited); `queue: false` writes none.
- [ ] **Step 4: FAIL, implement, PASS. Step 5:** README and `docs/design.md` (the queue level and grouping, what is and is not queued, the rules and lines and their dispositions, the ITSM source, the truths and index, what stays the same); version 0.7.0. **Step 6:** full run, typecheck. **Step 7: commit** `feat(synth): the stack's L1 queue: alerts at level 8 grouped per entity, a triage truth per item; v0.7.0`, then `git tag -a v0.7.0 -m "v0.7.0: the stack's L1 queue"`. Do not push; report the tag's commit.

---

## Part B: CASE 0.19.0

### Task 4: Pins before any change

**Wave B1** (beside Task 5). Brief: `task-4-brief.md`. **Files:** Create `tests/core/parts-golden.test.ts`.

- [ ] **Step 1:** On the unmodified base, record the base hash; run `tests/repo/today-golden.test.ts` and `tests/core/score-golden.test.ts` (they pass). Pin, as sha256 literals, the canonical `scoreSheet` (one repeat and three) and the `rescore` of a fixture of outputs and answers using every slice 16 scorer, a forbid hit and a credit row. It passes on the base. **Step 2:** full run, typecheck. **Step 3: commit alone** `test: pin a parts score sheet before triage scoring`.

### Task 5: The triage note

**Wave B1** (beside Task 4). Brief: `task-5-brief.md`. **Files:** as the File Structure says.

- [ ] **Step 1: failing tests.** Review Focus 7's shapes (the fold side, no cards); every disposition × route pair against `ROUTE_ALLOWED`; 17 alerts refused; `duplicate_of` without `duplicate` and the reverse; a TN with `verdict`, `items`, `options` or a reserved name refused; `route_seats` not strings refused; with the case's cards, a dead cite refused. An assessment, a CR and a DR keep their checks and hashes. `triage.ts` imports nothing at run time from outside `src/core`. **Step 2: FAIL, implement, PASS. Step 3:** full run, typecheck. **Step 4: commit** `feat(core): the triage note: a disposition, a route and the seats it reaches, the alerts it disposes and its cause`.

### Task 6: The cost part and the queue score

**Wave B2** (beside Task 7). Consumes Task 5. Brief: `task-6-brief.md`. **Files:** as the File Structure says.

- [ ] **Step 1: failing tests.** Review Focus 2, 3, 4, 8. `combineParts` with a cost part over every matrix cell, with and without other parts, with a forbid hit, with no product; route label and credit; forbid on disposition and route; set on a TN's entities. Task 4's pins and the slice 16 golden unchanged. `verifyScores` recomputes a sheet with cost parts and says BROKEN when a recorded row is edited. `queueScore`: empty, one class, three classes, unscored and seeded rows skipped, matrix cells, the "all fp" example. **Step 2: FAIL, implement, PASS. Step 3:** full run, typecheck. **Step 4: commit** `feat(core): a cost part that weighs a disposition against the whole task, and a class-balanced queue score`.

### Task 7: `propose_disposition` and triage-note drafts

**Wave B2** (beside Task 6). Consumes Task 5. Brief: `task-7-brief.md`. **Files:** as the File Structure says.

- [ ] **Step 1: failing tests.** `propose_disposition` refused in a stage whose product is not a TN, refused with a dead cite, latest call wins. `buildProduct` for a TN fills `alerts` from the starting values of type `alert` in order (refusing none), `route_seats` from the stage's `routes`, carries the marking floor. A manifest with `routes` on a non-TN stage, a TN stage without `routes`, a `routes` missing a route or naming more than four kinds: refused. `STAGE_PRODUCTS` takes `triage-note`; a TN stage that is not role assemble refused. `product.md` of a TN has a "Disposition" section; an assessment's, a CR's and a DR's bundle bytes unchanged. Preflight names a TN stage's needs. **Step 2: FAIL, implement, PASS. Step 3:** full run, typecheck; Task 4's pins pass. **Step 4: commit** `feat(agents): the analyst drafts a triage note; code fills the alerts it disposes and the seats its route reaches`.

### Task 8: The queue read and view

**Wave B3** (beside Task 9). Consumes Tasks 5 and 6. Brief: `task-8-brief.md`. **Files:** as the File Structure says.

- [ ] **Step 1: failing tests.** `GET /api/queue` lists loaded cases whose loop is `intake-triage` or whose latest draft is a TN: case, title, item (from the case's `why`/label when made by synth, else null), first alert, opened, status (`new`, `plan gate`, `working`, `publish gate`, `published`, `stopped`), seeded; once published disposition, route, `route_seats` and, with an org bound, the seats acting as them; a known-answer score only when set; the `queueScore` summary when any row is scored. No answer text, truth path or storyline in the read. The view (DOM harness): rows, filters by status and disposition, a published TN's route and seats, the summary; nothing for a case before publication. The product view shows a TN's disposition, route, seats, alerts, cause and entities. **Step 2: FAIL, implement, PASS. Step 3:** full run with `WORKBENCH_REQUIRE_BROWSER=1`, typecheck. **Step 4: commit** `feat(web): a triage queue: cases, dispositions, routes and the seats they reach`.

### Task 9: Pin PATH v0.7.0

**Wave B3** (beside Task 8). Needs the pushed tag. Brief: `task-9-brief.md`. **Files:** as the File Structure says.

- [ ] **Step 1: failing test.** The seam asserts PATH's `PART_SCORERS`, `PART_FIELDS`, `RESERVED_PART_FIELDS`, `DISPOSITIONS`, `ROUTES`, `ROUTE_ALLOWED`, `TRUTH_KINDS` equal CASE's, and that a PATH `TRIAGE_COSTS` cost part and a TINY stack build's triage truth pass CASE's `partsProblem`. RED on v0.6.2. **Step 2:** pin `#v0.7.0`, `bun install`; PASS. Run `tests/repo/today-golden.test.ts`, Task 4's pins and the slice 16 score golden: unchanged. **If any golden differs, stop and report; do not re-record.** Run the stack setup and stack acceptance tests; fix only lines that name a v0.6.2 lake count. **Step 3:** full run, typecheck. **Step 4: commit** `build: pin PATH v0.7.0 (the stack's L1 queue, ITSM changes and a CMDB, triage truths)`.

### Task 10: The `intake-triage` loop in the stack overlay

**Wave B4.** Consumes Tasks 7 and 9. Brief: `task-10-brief.md`. **Files:** as the File Structure says.

- [ ] **Step 1: failing tests.** A new TINY stack setup's root loads clean with `intake-triage` (case type `alert-triage`, publish signers, `routes`), the stack product schema admits a TN, its case types are twelve; a generic setup's are the eleven and it holds no triage file (slice 15–17 goldens unchanged); a v0.6.2-built stack setup still verifies. The seed script holds triage turns for every queue item, made from public tasks (a scan of the script for every triage truth's summary, claims and disposition finds none). On the scripted model, a case on `intake-triage` from a TINY item runs to its plan gate, then (accepted free) to its publish gate with a TN draft, signed as `soc-l2` in `acme` and as the person with no org. `targetProblem(loops, "intake-triage")` is null. **Step 2: FAIL, implement, PASS. Step 3:** full run, typecheck; goldens pass. **Step 4: commit** `feat(synth): loop #1 intake-triage in the stack setup, a triage case type and seed turns for the queue`.

### Task 11: `synth triage`, `seed-tasks --triage`, `synth queue`

**Wave B5** (beside Task 12). Consumes Tasks 6 and 10. Brief: `task-11-brief.md`. **Files:** as the File Structure says.

- [ ] **Step 1: failing tests.** Review Focus 9. On a TINY stack setup: `synth triage --count 12` makes 12 cases, the first 12 items by time, each truth beside its case (`made_by: "tasks"`); again makes none; `--all` makes the rest; on a generic setup refused with the sentence. `seed-tasks --triage --count 9` seeds 9 cases, three per disposition present when the period has them, in sha256 order, each published with a `needs-info` TN and a known answer with a cost part; `--count 65` refused. `synth answer` on a triage case sets its answer. `synth queue` lists them; `--score` prints the matrix, cost and score from the ledgers' answers. `show` prints the item and per-rule alert counts; only `show --reveal` maps items to storylines and dispositions. A scan of every printed line and every case title, question and `why` finds no storyline id or title word and no disposition. **Step 2: FAIL, implement, PASS. Step 3:** full run, typecheck. **Step 4: commit** `feat(synth): triage cases from the stack's queue, seeded stratified and blind for improve, and a queue score`.

### Task 12: Documents, the roles index, routes against roles

**Wave B5** (beside Task 11). Consumes Tasks 5 to 10 (names only). Brief: `task-12-brief.md`. **Files:** as the File Structure says.

- [ ] **Step 1: failing tests.** README names `triage-note`, `propose_disposition`, `intake-triage`, `alert-triage`, the `cost` scorer, `synth triage`, `synth queue` and the queue view; `docs/known-answers.md` no longer says a TN is scored by a label credit row and forbid; `bun run roles coverage` lists `intake-triage` built for PD-WRL-001, IO-WRL-007 and PD-WRL-006; `tests/repo/routes.test.ts`: every seat kind in the overlay's `routes[r]` is the seat of a role whose loops list `r` (or `soc-analyst` for `hold`), and `close`/`merge` are empty. **Step 2: FAIL, write, PASS. Step 3:** full run, typecheck. **Step 4: commit** `docs: triage notes, the cost scorer, the queue and loop #1 on the stack`.

### Task 13: Acceptance, boundaries, 0.19.0

**Wave B6.** Consumes everything. Brief: `task-13-brief.md`. **Files:** as the File Structure says.

- [ ] **Step 1: failing tests (the queue).** A TINY stack setup, scripted. `synth triage --all`; a test-only scripted analyst (written into the temporary setup by the test, never shipped) disposes each case from a fixed list (right on most, `fp` on one true item, `tp-escalate` on one false); the person accepts and signs each (one by `synth sign` as `persona-l1`, simulated); `synth answer` on each; `synth queue --score` gives the expected matrix, cost and class score, and the GUI read the same; `verify` on every case: ok. Then `seed-tasks --triage --count 8` and an improve run on `intake-triage` (one candidate, one repeat): Select takes the eight seeded `alert-triage` tasks, each disposition present, the sheet holds cost parts, verify's score lines are ok.
- [ ] **Step 2: failing tests (boundaries).** No file under `src/pipeline`, `src/agents`, `src/server`, `src/core` or `src/web` reads `synth-truth`, `truth/triage` or `queue.json`, or imports `src/synth`; no stage tool result or model request in the acceptance cases holds a truth summary, a storyline id, a disposition of truth or a cost row; a TN's publish gate in a real (non-synthetic) setup is passed by a person only; the queue read in a real setup shows no truth path.
- [ ] **Step 3: version.** 0.19.0 in both places and the stack acceptance's version line. **Step 4:** slice 17 goldens, Task 4's pins, slice 14–17 and stack acceptance tests pass unchanged. **Step 5:** full run, typecheck. **Step 6: commit** `test: slice 18 acceptance on the stack: a scored triage queue, stratified blind tasks and the boundaries; 0.19.0`.
