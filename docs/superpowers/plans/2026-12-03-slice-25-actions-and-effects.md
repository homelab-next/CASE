# Actions and effects (slice 25) Implementation Plan

> For agentic workers: REQUIRED SUB-SKILL: superpowers:subagent-driven-development or superpowers:executing-plans. Briefs: `slice-25-briefs/task-N-brief.md`; shared: `global-constraints.md`, `rulings.md`.

**Goal:** CASE gets the roadmap's slice 25 (P12): a simulated response connector, a human `execute` stage with pre/post phases, and loops #50 change-request and #51 effect-verify (#4 contain wired as the request edge). After it: containment that does or does not take, verified in LATER simulated time, scored by the Judge; replay and verify clean; every approval a person or, synthetic only, a persona. #13 (deploy and watch) is cut (rulings R7).

**Owner decisions applied:** acting allowed only in synthetic setups through a SIMULATOR (connector interface ready for a lab later; only the simulator built); no TLP/compartment enforcement; person-level synthetic data only under org/insider; personas sign seat gates only in synthetic setups; regulated clocks invented.

## The key design question, answered
The lake is generated up front and deterministic, so an action cannot change what the generator wrote. Three options were weighed (full text in rulings R1):
- (a) Query-time overlay on result rows: rejected. `count(*)`, `group by` and ad-hoc SQL on a guarded source would leak masked rows. Fixing it needs SQL views inside PATH's connector child process (a PATH connector change).
- (b) PATH alternate futures (`effects:` branches generate separate lakes): rejected. A person acts interactively; the actions do not exist when the lake is built.
- (c) RECOMMENDED hybrid. PATH writes the worst-case lake plus a truth-side EFFECT TABLE (rows by table/rowid/ts per beat, stop clauses, collateral and response beats) and an empty `response_actions` table. CASE keeps the pristine lake in the truth folder and serves a WORLD LAKE copy; each executed action is entered in a setup-level ACTION STORE and the effect layer re-materialises the world copy from (base, table, all actions) by deleting masked rowids, copying response rows back, inserting one `response_actions` row. Rows are really absent or present, so aggregates are right. The rule is a pure function in code ("takes" iff exact kind and exact target match and the action instant is within the clause's `until`; rows strictly after T are affected). Queries are clamped to the sim now, which is <= T, so applying an effect is invisible to every earlier or in-flight query.
- PATH release: YES, v0.13.0, additive and off by default (option `effects`, `response_actions`, the effect table emitter, three storylines, catalogue file, docs). No connector change.

## Tasks and order (five, strictly sequential)

| # | Repo | Task | Mechanical? | Consumes |
|---|------|------|-------------|----------|
| 1 | PATH | `effects` option, `response_actions` table, row tagging, `truth/effects.json`, limits; tests first | no | none |
| 2 | PATH | three effects storylines + truth + determinism sweep + tells; then docs, 0.13.0, scan, LOCAL tag | tail (Haiku) | 1 |
| 3 | CASE | pin; `--effects` setup + world lake; effect table reader (fenced); pure effect fold; action store; response connector interface + simulator; synthetic refusal | no | 2 and the person's push of the tag |
| 4 | CASE | action entries, `execute` stage and commands, per-seat approvals, pre/post phases, scope of targets, verify with forgery and alias tests, caps, discipline facts | no | 3 |
| 5 | CASE | loops #50, #51, #4 request edge; follow-up event source; `effect` label, Judge answers and `synth effects check`; month acceptance; docs, 0.29.0, scan | tail (Haiku) | 4 |

Between Task 2 and 3: controller runs a Codex review-and-fix round on PATH, then the PERSON pushes PATH and tag `v0.13.0`. After Task 5: a Codex review-and-fix round on CASE (Codex edits; Sonnet/controller runs the tests and commits). Budget both OUTSIDE the five tasks. Sonnet for 1 to 5 core; Haiku for the mechanical tails (docs, versions, privacy scans, pin tables).

## Cut line (if the slice is too big)
Cut in this order: (1) #13 (already cut; needs P8 detection manifests or a dormant-rule design, and the alert queue is a truth-folder file, not a lake table); (2) the +7 d follow-up of #51 (keep +24 h); (3) the #4 -> #50 `request` edge (start #50 by hand from the AR; the AR's typed `change[]` stays); (4) the `collateral` storyline and the `side-effects` label value. The smallest coherent slice: PATH effects + one contain-takes storyline and one did-not-take storyline; simulator, store and world lake; the `execute` stage inside #50; #51 at +24 h; the `effect` label with verified/partial/failed. Loop numbers owed to a later slice if cut: #13.

## Review focus (most likely first)
1. Old bytes: PATH without `effects` (plain, org, insider, evidence, hardened) and CASE setups, goldens, score sheets, months.
2. Blindness: the effect table imported anywhere but the effect layer and the Judge; the simulator or `action.executed` saying whether a beat stopped; a `response_actions` row or error text that names a beat; neutral labels kept.
3. Forgery: `action.executed` with recomputed hashes but no complete approval; approvals copied from another case; a persona outside synth; plain-quorum seats; an action in a case with no simulated clock; a second execute of one request; a store entry with no case entry; a case entry the store never entered; a head from the future in `query.issued`.
4. Aliases: hosts, accounts, action ids and kinds in every alternative spelling; targets that are in the scope under another spelling; `value` vs `host` vs `account` keys.
5. The time rule at the boundary: a row with ts equal to T, one second after, `until` equal and one second over; two actions in one second; the clamp.
6. World lake integrity: idempotent re-apply; a crash between store entry and world apply and between world apply and the case commit (reconcile completes once); concurrent queries during apply; rowids stable after the copy; no VACUUM of the world file.
7. pre/post: a post card cited as pre; a verification product citing no post card; a #51 case started before the action.
8. Caps at and one over for every list; PATH/CASE drift (effect table format and limits are duplicated in CASE with a test that holds them equal).
9. Judge disagrees with verify; the label computed from the case's recorded actions only.

## Owner questions this slice hits
- Q4 (acting): decided: simulator only. NOT decided and defaulted: "may the workbench draft change scripts or configs?" Default: no; the action request is typed (`kind`, `target`) plus prose; no script text. Confirm.
- Q1 and Q3 decided (personas in synth; person-level data under org/insider): the approvals use them. Q2: slice 25 belongs to the SOC + CSIRT track the owner chose; no reorder. Q5 and Q6 not hit.
- To confirm (not blocking): (a) the world lake is a COPY of the lake (disk doubles for an effects setup; the alternative is a PATH connector change in a later release); (b) #13 is cut; (c) no undo/rollback action; (d) the `effect` label lives on an assessment variant `verification`, not on a CR (a CR's items cannot hold one label).

## Things the roadmap gets wrong or leaves out (found while planning)
- "the generator applies the effect to later simulated time" cannot hold: the lake is written once. CASE materialises effects in a world copy (R1).
- The roadmap's twin storyline "a token keeps working" does not exist in PATH 0.12.0; Task 2 writes it.
- #13's "rules deployed into the alert writer": the queue is `truth/triage/*` read by the clock's event source, not a lake table, so it is not reachable by the world lake. Cut (R7).
- #51 is listed as CR{verification}; a CR has no single-label field. Use an assessment variant `verification` with an `effect` label and `items`.
- `response_actions` "written only by P12" is a lake table; the lake must therefore be mutable, hence the copy and the pristine base in the truth folder.
- The roadmap's seats list the "system owner" as a gate signer; there is no `systems` register or seat kind (deferred in slice 21). Use `system-administrator`.
- The sim clock is one per setup; an action in a case with no clock is refused (T would be wall time).
