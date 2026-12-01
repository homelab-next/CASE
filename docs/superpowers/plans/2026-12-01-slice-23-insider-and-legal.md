# Insider and legal: compartment labels and scope (slice 23) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development or superpowers:executing-plans.

**Goal:** The synthetic company gets person-level insider data (badge, file access, data inventory, an exercise registry), and CASE gets the compartment-LABEL and scope side of the roadmap's slice 23 plus loops #10 `insider-inquiry`, #12 `deconfliction-check`, #33 `legal-review` and #35 `breach-assessment`. After it: an insider inquiry that cannot query before its scope is signed, a deconfliction that returns a verdict without the white-cell content, a breach assessment with a simulated 72-hour clock, a borrowed-session case that clears the badged-out holder; replay and verify clean; every gate passed by a person or, synthetic only, a persona.

**Owner decisions applied.** Q3: person-level tables only under `org` and the new `insider` option, TLP:AMBER, invented people. Q5: hiding a case's existence, rosters and TLP/compartment read enforcement are NOT built; they belong to a future server-side auth layer (each request checked against the caller's identity and clearance, 401/403). This slice records compartment and TLP labels (so that layer can enforce them), keeps them propagating and verifies the propagation, and enforces only the case and evidence side (scope of a plan, shape of a product).

**Architecture:** Two repositories, PATH first (0.9.0 to 0.10.0). PATH: option `insider` (org only; absent means every byte as before), four modelled tables, an optional `compartment` list in the source manifest, three storyline pairs, three label part fields. CASE (0.25.0 to 0.26.0): pins `v0.10.0`; an overlay `synth/layouts/stack-insider/` with four seats (counsel, privacy-officer, hr-partner, white-cell); labels `insider`, `privileged-legal`, `exercise` recorded on sources, cases, cards, products, notes, lessons, links and handoffs and unioned like the TLP floor; a scope record on the plan gate enforced by the runner; the `match` stage and exercise-registry context; the four loops; `synth answer`; a ledger-only `synth discipline` sheet.

**Tech Stack:** Bun 1.3.14, TypeScript 7 strict, `bun test`, `bun:sqlite`. No new dependency.

**Inputs:** roadmap sections 2 (#10, #12, #33, #35), 4 (P10 smallest, P7 match, P8, P11 not needed), 5 (badge, file_access, data inventory, exercise registry, departing-insider/role-change, intrusion in an exercise window, borrowed-credentials), 6 (slice 23 and its "After it"), 7; slices 18 to 22 and `docs/org-data.md`; PATH's org model, storylines, distribution tells test and INTENDED_SIGNALS. Rulings: `slice-23-briefs/rulings.md`; limits and process: `global-constraints.md`; each task: `task-N-brief.md`.

## Tells tests plan (written FIRST, in Task 1, red before any table; extended in Task 2 before any storyline)
Every new table and every public task goes through the generic sweep: value (planted categorical values drawn by the background at >= 3 rows), time of day, minute and second (min0, sec0, quarter-minute, quarter-second, ms0 for every timestamp column), signed lag buckets (badge-out vs session start, HR notice vs first file access, ticket vs file access, registry window vs registered activity), per-actor counts by action and status, size (bytes and record_count buckets, rows per storyline vs background range, twins within 25 percent). The registry is tiny: the background holds its own registered exercises so a storyline's window is one of N. INTENDED_SIGNALS is written up front with a reason each: departing-insider (post-notice upload volume), borrowed-badged-out (session while badged out), exercise-intrusion (a source outside the registry's ranges, a relation not a value).

## Tasks and order

| # | Repo | Task | Mechanical? | Consumes |
|---|------|------|-------------|----------|
| 1 | PATH | `insider` option, four tables, manifest `compartment`, catalogue, tells tests first | no | none |
| 2 | PATH | three storyline pairs, truth parts, variants, then docs, 0.10.0, scan, LOCAL tag | last step yes (cheaper model) | 1 |
| 3 | CASE | pin, `--insider` setup and seats, compartment labels and verify, scope at the plan gate, lesson check | no | 2 and the person's push of the tag |
| 4 | CASE | loops #10, #12 (match stage, registry context), #35 (clock, compute, DR notify), #33 (AD kind; cut line) | no | 3 |
| 5 | CASE | known answers, discipline sheet, insider month, then docs, 0.26.0, scan | part B yes | 4 |

All sequential (each repo's tasks share build, truth and verify code). Between Task 2 and Task 3 the controller runs a Codex review-and-fix round on PATH, then the PERSON pushes PATH and the `v0.10.0` tag (a publish gate; agents never push). After Task 5 a second review-and-fix round on CASE. These two rounds are budgeted outside the five tasks (every recent slice had leaks or verify gaps found by the independent reviewer). Use sonnet for Tasks 1, 3, 4, 5A and the mechanical steps on a cheaper model.

## Review Focus (most likely first)
1. Old bytes after every task: PATH builds without `insider` (including plain `org`), old CASE setups, goldens, score sheets.
2. Tells: any id, verdict word or unique rule/size/lag/per-actor giveaway in the new tables, the registry (tiny, fully planted), public tasks, catalogue notes.
3. Registry content reaching a blue stage or the parent case (match output keys, source lists, blobs); truth read outside the person's commands.
4. A query before or outside the scope record (every path: pivot, free SQL, observables, window, cap); a verify gap (request entries appended outside scope with recomputed hashes).
5. Label propagation gaps (a product, note, link, handoff or lesson with fewer labels than its inputs) and the opposite: any code that refuses a read on a label (that is the future layer's).
6. A persona or code signing outside a synthetic setup; a clock or code closing, notifying or waiving.
7. Verify recomputation of counts and the deadline versus live; replay == live.
8. Caps per item and total, at and one over, for every new list.
9. PATH/CASE drift: the three part fields, the compartment list, the table names (equality tests).
10. Lessons from insider/legal cases carrying a name.

## Owner questions this slice hits (not decided)
- Q1: personas as counsel, HR partner, privacy officer and white cell in synthetic setups only (single-signer SoD stays the owner's).
- Q2: insider/legal is the third track (roadmap order kept).
- Q3 and Q5 are decided (above). Q4 and Q6 not hit: the breach regime is INVENTED (`synthetic-72h`); real regimes wait for slice 28.
- To confirm (not blocking): (a) scope refusal is "case and evidence side" (R5; isolated in one commit so it can be dropped); (b) the exercise registry is only design-fenced until the auth layer exists (R8); (c) labels propagate and verify recomputes them though nothing refuses on them (R3).

## Things to confirm before building
- The roadmap's slice 23 entry lists "existence hiding by policy", rosters and enforcement of compartments: these are removed by Q5. "Lesson de-personalisation" is kept as a propose-time code check.
- `departing-insider` / `role-change`, deferred from slice 22, land here; `mailbox_audit` and `payments` stay deferred.
- Whether the PATH `compartment` manifest field is accepted by every loader of the source schema (Task 1 checks).
- The existing `borrowed-credentials` (slice 22, leave-of-absence proof) is not touched; `borrowed-badged-out` is its badge-proof sibling under `insider`.
