# Evidence objects and the cybercrime matter (slice 24) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development or superpowers:executing-plans.

**Goal:** The synthetic company gets forensic data (remote sessions, host artifacts, exhibit images with copies, one tampered), and CASE gets the roadmap's slice 24: P11 evidence objects (frozen sets, exhibits with two-person transfers, lineage, legal hold), the `timeline` scorer and loops #6 `evidence-intake`, #5 `forensic-examination`, #7 `cybercrime-investigation`, #9 `legal-package`, #8 `interview-prep` (simulated witness, synth only). After it: a cybercrime matter from referral to referral package, scored with the attribution penalty (-500 style forbid on the cleared holder) and custody hard-fails; replay and verify clean; every gate by a person or, synthetic only, a persona.

**Owner decisions applied.** Q3: person-level data only under `org`, TLP:AMBER, invented people. Q5: no TLP/compartment enforcement, hiding or rosters (labels only; a future auth layer refuses by caller clearance, 401/403). Q1 personas pass seat gates in synthetic setups only (custodian, examiners, authorizer, witness are new seats).

**Architecture:** Two repositories, PATH first (0.10.0 to 0.11.0). PATH: option `evidence` (needs `org`), tables `remote_sessions`, `host_artifacts`, `exhibits` and the pure `exhibitHash`, three storylines (`cybercrime-intrusion` with exhibit variants clean/late/tampered, `admin-maintenance` twin, `cybercrime-borrowed`), truth parts incl. the new `timeline` scorer and `referral` label, truth `statements`. CASE (0.26.0 to 0.27.0): pins `v0.11.0`; overlay `stack-evidence` (needs `--org --insider` so counsel exists); evidence entries and `lineageProblems` (one pure function for verify, publish and the Judge); `acquire` stage; legal hold (own commit); the loops; `synth answer` additions, `synth witness-script`, ledger-only discipline additions.

**Tech Stack:** Bun 1.3.14, TypeScript 7 strict, `bun test`, `bun:sqlite`. No new dependency.

**Inputs:** roadmap sections 2 (#5 to #9), 4 (P11, P1 timeline), 5 (remote_sessions, host_artifacts + exhibit generator), 6 (slice 24 and its "Where this touches existing rules", simulated witness), 7; docs/{insider-legal,compartments,handoffs,registers,triggers}.md; PATH's insider tables, tells test and INTENDED_SIGNALS. Rulings `slice-24-briefs/rulings.md`; limits `global-constraints.md`.

## Tells tests plan (written FIRST, red before any table; extended in Task 2 before any storyline)
Generic sweep over every new table and public task: value (planted categorical values drawn by the background at >= 3 rows), time of day, minute and second (min0, sec0, quarter-minute, quarter-second, ms0 on every timestamp column), signed lags (session vs artifact, artifact vs exhibit acquisition, ticket vs session, first session vs first artifact), per-actor counts (sessions per account and host, artifacts per host by kind, copies per exhibit), sizes (bytes, rows per exhibit, twins within 25 percent), hash look-alike (planted exhibit hashes indistinguishable from background). The background holds many clean exhibit copies and routine maintenance (night admin sessions, scheduled tasks, rotation log clears) so a storyline is never the only one. INTENDED_SIGNALS (written up front, reason each): `relation:copy-hash-mismatch` (the tampered copy), `lag:session-artifact` and `count:artifacts_per_host|kind=log_clear` for cybercrime-intrusion. Anything else is a tell.

## Tasks and order

| # | Repo | Task | Mechanical? | Consumes |
|---|------|------|-------------|----------|
| 1 | PATH | `evidence` option, three tables, exhibit generator, `exhibitHash`, catalogue, tells tests first | no | none |
| 2 | PATH | storylines, truth (timeline scorer, referral, statements), then docs, 0.11.0, scan, LOCAL tag | last step yes (Haiku) | 1 |
| 3 | CASE | pin, `--evidence` setup and seats, timeline scorer, P11 core (freeze, exhibits, transfers, lineage), then legal hold in its own commit | no | 2 and the person's push of the tag |
| 4 | CASE | loops #6, #5, #7, #9, envelope variants, scripted turns, end-to-end matter | no | 3 |
| 5 | CASE | answers + custody hard-fail, witness script and #8, discipline, matter month, then docs, 0.27.0, scan | part B yes (Haiku) | 4 |

All sequential (shared build, truth and verify code). Between Tasks 2 and 3: controller runs a Codex review-and-fix round on PATH, then the PERSON pushes PATH and tag `v0.11.0`. After Task 5: a second review-and-fix round on CASE (Codex edits; Sonnet/controller runs tests and commits). Budget both outside the five tasks. Sonnet for 1 to 5A; Haiku for the mechanical steps.

## Cut line (if slice 24 is too big)
Slice 24 is roughly one and a half slices of work (new data, a new engine object family, a scorer, five loops). Cut in this order: (1) #8 and the witness script (needs PATH `statements`; Task 5 steps A2); (2) #9 legal-package (end of Task 4); (3) the legal hold (own commit in Task 3). The smallest coherent slice is: PATH tables + exhibit generator + storylines, P11 freeze/exhibits/transfers/lineage, the `timeline` scorer and loops #6, #5, #7: "a matter from referral to a referral decision, scored, with custody hard-fails". Loop numbers owed to a later slice if cut: #9, #8.

## Review Focus (most likely first)
1. Old bytes after every task: PATH without `evidence` (plain, org, org+insider), old CASE setups, goldens, the insider and org months.
2. Tells: hashes, ids, session/artifact lags, minutes and seconds, per-host counts, twin sizes, anything unique to the planted exhibit; the tampered copy being detectable only through the hash relation.
3. Frozen set integrity: a card swapped with hashes recomputed; a lookup after the freeze (every path: pivot, free SQL, re-run, proposal); items outside the scope record frozen; a second freeze; replay differences.
4. Custody: a transfer by one person, a skipped holder, a persona outside synth, a transfer on an unverified or `match:false` exhibit, a cite of a copy that was not verified, the Judge's hard-fail disagreeing with verify (one function).
5. Blindness: the witness reading truth; the witness script forged or edited; examiner stage seeing the exhibit's truth label; truth readers imported outside the commands.
6. The timeline scorer's alternative spellings (timestamps with offsets, ms, duplicate keys, a key reused, unsorted, 65 items, skew bounds).
7. The legal hold refusing by state only; no read changes; hold released without both seats; hold on exhibit ids that are not in the case.
8. Caps per item and total, at and one over, for every new list; PATH/CASE drift (the lists and `exhibitHash`).
9. Lessons or notes of a matter carrying a name (compartment `privileged-legal` de-personalisation still applies).

## Owner questions this slice hits (not decided)
- Q1: personas as custodian, examiner, second-examiner, authorizer and the witness in synthetic setups only (single-signer SoD stays the owner's). Q2: evidence is the fourth track (roadmap order kept). Q3 and Q5 are decided (above). Q4 (acting) and Q6 (regimes) are not hit: no action stage, the referral goes to an invented `synthetic-referral-desk`, no statute is modelled.
- To confirm (not blocking): (a) the legal hold refuses delete/unload by hold state (an operator-side rule like the scope; isolated in one commit; droppable); (b) `--evidence` requires `--insider`; (c) the witness script is derived from truth by the person's `synth witness-script` command (roadmap-sanctioned); (d) new AMBER tables with invented accounts.

## Things to confirm before building / where the roadmap is off
- The roadmap lists "retention sweeps"; CASE has none (only `store delete` and `unload`), so the hold ships `isHeld(case)` for the future sweep.
- The roadmap's host_artifacts, remote_sessions and exhibit generator do not exist in PATH yet (the roadmap section 5 said "new sources"); this slice adds them, so PATH work is about half the slice.
- "Derived sources bound to an exhibit hash with parser lineage" is reduced to one parser (`exhibit-rows` via `exhibitHash`); a general parser registry is deferred.
- The roadmap's "frozen set over lake queries" must live inside the slice 23 scope record (acquire reads only scoped catalogue pivots), else it re-opens the ad-hoc text and non-`value` binding gaps the slice 23 reviews found.
