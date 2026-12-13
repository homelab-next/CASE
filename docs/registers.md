# Registers (slice 21)

A register is a record a person's decision leaves behind: an exception granted (`exceptions`: `grant`, `renew`, `revoke`) or a plan-of-action item opened, closed or refused (`poam`: `open`, `close`, `reject`). The generic table is `src/core/register.ts` and `src/core/registerguards.ts`; a later register is a table entry plus a source.

## Where a register lives

A register is a ledger of its own (chain id `registers`), one folder beside the cases (`<data>/registers/`, `registers.store` in the configuration), written only by the workbench, never by a command a person types. Why: a register outlives and is shared by many cases, and a case's ledger is one case's chain. Its first entry, `register.opened`, stamps it synthetic or not; a store stamped one way is refused by a workbench of the other, and a simulated entry (a persona's) is entered only in a store stamped synthetic.

## The one way in

Only a publish gate a person passes, in a loop that declares a `registers:` clause, writes. The clause is `{ id, register, op, on_option, subject: inputs }`, at most 4 per loop; its option must exist at the loop's decision gate, and an op that carries an expiry (`grant`, `renew`, `open`) needs an option whose `expiry` is `required`, any other op one with none. In the publish commit that holds the person's `gate.signed`, `gate.passed` and `decision.recorded`, code adds `register.requested`, built from what was signed (the option, the conditions, the expiry, the signers' note as the reason, the signing seats as the owner) and the subject the case was handed (`{ control, entities[] }`), never from a model. A decision that cannot make a clean entry (no note, no subject, an expiry outside 1 to 366 days for an exception or 1 to 730 days for a POA&M due date) refuses the gate with a sentence and writes nothing. A different option than the clause names publishes and writes nothing. The workbench then enters the request in the store (`register.entered`, by the engine, once, by its source: case, seq and hash) and writes `register.settled` back in the source case. A stop between the commit and the store write, or between the store write and the mirror, is completed by the next `reconcileRegisters`. Expiry, a clock, a trigger or a script never writes, signs, closes or renews an entry.

Subject carrier (limit): the subject is the `subject` of the product the case was handed by a handoff (its delivered blob). The senders that name it arrive with the loops that use registers.

## Versions and status

An entry is `<register>/<key>/<n>`; `key` is the control and 12 hex digits of the hash of the sorted entities; `n` counts from 1 with no gap and `supersedes` is `n-1`. Status (`active`, `overdue`, `expired`, `revoked`, `closed`) is computed at an instant from the entry's expiry and op and is never written. An exception past its expiry is `expired` and leaves a bound snapshot; a POA&M item past its due instant is `overdue`: an open obligation that stays in the snapshot (it is still owed), so a closure case reads it there. A case reads a register only through a hash-bound snapshot (Task 2).

Limits (schema maxima and a test at and over each): per entry 16 entities of 200 characters, 8 conditions of 500, a reason of 2000, 8 owner seats, a body of 4 KiB; per key 32 versions; per register 2000 entries; per bound snapshot 200 active entries and 256 KiB.

## verify

`bun run verify <case>` recomputes every request of the case from its own commit and, when the store is beside the cases (or named with `--registers <store>`), joins it to the store's entry. `bun run verify registers <store> [--cases <dir>] [--strict]` verifies the store (its chain, its fold with nothing skipped, each entry against the request it names). A store not loaded here (for a case's own verify) is printed `NOT CHECKED` and fails only under `--strict`. A store entry whose source case is not loaded here fails by default: it cannot be shown to come from a gated commit, so verify never passes it (give `--cases <dir>` holding the source case). The subject of a request must equal every subject its case carries (the `item`, the delivered product's subject, or the register event's) and, when the sender is loaded, the sender's own record; a request the store has not entered is `PENDING`, not a failure.

What no ledger alone proves: that the person who signed was the person they say (a ledger records who the workbench said signed); that the control and entities are what the case was handed (the subject is read from the delivered product and the item, which verify holds the request to, and which only the sender's own ledger vouches for, and only when that case is loaded); that a source case loaded here says today what it said when the entry was made; and that the reason is true. Removing the newest entries of a store or a case cannot be detected from one file alone: compare the head with one recorded elsewhere.

## Reading a register: the bound version

A loop that declares `register_reads: [exceptions, poam]` binds, in the start commit of each run (`register.bound`, with `loop.bound`, `memory.bound` and `org.bound`, right before `run.started`), one version of those registers: the canonical snapshot of their active entries at the case's own now (the simulated clock in a synthetic setup, else the wall clock), put in the case's blobs; its sha256 is the version. A case reads a register only through that blob, never the live store, so a replay and a live run agree and a register that changes later changes nothing the case read. Caps: 200 active entries and 256 KiB; over either, the bind is refused with a sentence and the run does not start. `register.bound` carries `{ version, head, blob, at, entries }`.

## Controls, baselines and the criterion

`controls` and `baseline` are registry kinds (trusted roots only) read like a context file, hash-locked at `loop.bound` with the stage that names them, and read as declared. A controls file holds at most 24 controls `{ id, title, owner_seat, severity, test }`; `test` is one compare rule (`gap`, `coverage`, `duplicate`, and three new ones: `no-rows`, `max`, `baseline`), `owner_seat` a seat kind of the roles index. A baseline file declares `{ kind, members[] }`, at most 500 members in all. The new rules give at most 16 items each (past 16, one merged item names the first and counts the rest in its amount).

A stage of role `criterion` (a script: no model, no tools, no gate; `criterion: { controls: <id>, baseline: <id> }`) runs each control's test over the accepted profile steps' stored results and writes one card of items, all `measured`, each carrying its `control` (an optional field of a conformance item; absent in every product made before). The model states no verdict, and a conformance report refuses a `stated` or `declared` item that carries `control` or `waived`. A deviate item whose control and entity have an active entry in the bound `exceptions` snapshot at the item's instant (its interval's end, else the window's end) gets `waived: { entry, expiry }`; its verdict stays `deviate`, the coverage is unchanged, and the card says how many were waived. A waiver never hides an item. A step left out, a result that may be cut or a baseline not bound gives `unknown`, never `conform`.

verify recomputes the criterion card from its recorded inputs blob (the controls by their hash, the file kept in the case under it, the baseline, the register snapshot, the window and each result), checks the controls against the version the run's lock names, the register snapshot against the run's `register.bound`, and each recorded waiver against the recomputed one; and checks each `register.bound`: its blob (canonical, within the caps, its hash the version, its entries its ids), each entry active at the bind's instant, and, with the store loaded, the store's fold up to the head it names (`matches`, `store differs`, `not in the store`). A store not loaded is not a failure.

## Expiry and claim events (Task 3)

Two event subjects a loop may declare as a trigger (`event: register.expiry`, `event: register.claim`, with `overlap: allow`). An expiry never signs, renews, revokes or closes anything: it only opens a case, through the trigger machinery, which runs to its first gate like any triggered case. A tick leaves the register store byte-identical (a test asserts it).

- `register.expiry`: every version (grant, renewal or opening) whose expiry (an exception) or due instant (a POA&M item) falls after the tick's start and up to now, and which was the standing version at that instant (a `reject` does not change it; a `revoke`, `close` or another version decided before that instant ends or replaces it). A renewal decided after the old expiry and before the next tick does not hide the old expiry: it still fires. It fires once per `(register, key, n)`, at the expiry instant. A pure function of the store's ledger and the clock; a renewal decided before the expiry means nothing fires for the old version (one decided after it does not hide it), and a second tick fires nothing. In a real setup it runs under `triggers.enabled` on wall time with no backfill (an expiry before the first tick fires nothing); a workbench with no store has no events and asking makes none.
- `register.claim`: a claim that a POA&M item is fixed. The source is a synthetic setup's public `claims.json` (`{ format: 1, claims: [{ key, claimed_by, at }] }`, at most 200 claims, each shape checked; a bad file stops the run with a sentence naming it), read like the queue and never from `truth/`. A claim counts when its key is an open item at its instant; it fires once per `(key, n)` of the item's latest version (a refused claim leaves a new version, so a second claim is a new occurrence). A real setup has no claim source; a claim there waits for a later slice. The fired case's `requested_by` is the claimant (a persona only in a synthetic workbench, else the firing is refused and nothing is written).

The firing is recorded in `trigger.fired.register`: `{ register, key, n, reason: expiry | claim, source_case, subject: { control, entities[] }, claimed_by? }` (full shape guard in the fold; 16 entities at most). The occurrence is `<register>/<key>/<n>/<reason>`. `source_case` is the case that wrote the entry: the fired case has a `reopens` link to it (edge `reopens`, direction out), and the engine writes `trigger.followed` with `edge: "reopens"` in that case (direction in), once; both sides carry ids and status only. A register firing names no previous case and no baseline. `subjectOf` for the gate's write reads the subject from this entry when the case was handed none.

verify (`verifyTriggers`, with the store beside the cases or `--registers`): the firing is the engine's, in the first commit, alone for its occurrence in the cases here (whatever loop or trigger it names). With the store: the entry named exists at that version, was written by the case the link names, is about the subject carried; an expiry's entry is the standing version at the firing with its expiry at or before it and nothing later decided; a claim's key is an open item with nothing decided after it, and the claimant is the case's requester. With no store: the source case must hold the settled entry, and a claim is held to the case's own bound snapshot when it has one, else the fact is printed NOT CHECKED (a failure under `--strict`). The source case, when loaded, must record that it was reopened.

## Closure of a POA&M item (Task 3, #17)

A claim that a POA&M item is fixed fires a case (`register.claim`); the case's criterion stage is the closure variant (`criterion: { controls: <id>, closure: true }`) and the loop reads the poam register (`register_reads: [poam]`). The stage takes the claimed item from `trigger.fired.register` (never a model's text, never the live store), reads its control and entities from the entry of the bound poam snapshot (an overdue item is still in it: C6), and re-tests the item's control over the case's own fresh window, in code. One measured item per claim, its entity `poam/<key>`: `conform` (no item of the control's test is about the claim's entities or the rule's own entity: a verified closure), `deviate` (a false closure, with the deviation's cards as cites), or `unknown` (a result cut, a step not run, the control not tested: it never closes). The inputs blob gains an optional `claims` (at most 16, each `{ key, entry, control, entities }`, the key recomputed from the control and entities); a criterion made before has none.

The decision gate writes through registers clauses over the claims: `{ id, register: poam, op: close | reject, on_option, subject: claims, basis: measured | attested }`. `subject: inputs` with a `close` or `reject` is refused at load, and a claims clause needs a closure criterion stage and `register_reads` naming poam. On `accept-verification` (measured): `close` for each claimed item measured conform, `reject` (with the deviation's cites in the body) for each other; `defer` has no clause and writes nothing; `close-by-attestation` (an attested clause, an option that requires conditions) writes `close` with `basis: attested` for the items the decision's conditions name as `close:<key>`, whatever the evidence says. The signers' note is the reason of every entry (none, no write). No option closes an unmeasured item by code. A gate with no closure evidence, or an attestation that names what no claim holds, is refused with a sentence and writes nothing. All entries of one decision are in the publish commit; the store enters them one by one and a stop between is completed once by the next `reconcileRegisters`. A rejected claim leaves the item open (a new version `reject`) with its history.

verify (`requestProblems`): every poam `close` or `reject` request carries its basis and is about a claim of its own case (the latest closure criterion card before it) that is an open item of the snapshot the run was bound to, about the claim's subject. A measured close needs the card's verdict conform; a reject needs deviate or unknown and the evidence's cites; an attested close needs the signers' note and `close:<key>` in the decision's conditions, and is printed `OVERRULED closure <key>: attested by <signer>, evidence <verdict>` (flagged, never silent, not a failure). `verifyCriterion` recomputes the closure card from its recorded inputs (the claim is the item the case was fired for, in the bound snapshot, about the firing's subject; claims in a case no claim fired, or a claim case whose card re-tests none, are named). The two checks together are the recompute: the request check reads the card's rows, the criterion check proves the rows. What no ledger alone proves: that the later scan the claim rests on is the truth (the closure is as true as the control's test; see the known limit that a test over a source the case's own window shows is partly circular).

Limits: a body's `cites` are at most 16 of at most 200 characters (reject only); `basis` is on a poam close or reject only.

## Fan-out per controls (Task 3)

`fan_out: { per: controls, cap }` (a handoff or a sub-loop stage; roles are for entities only; the cap is within `loops.max_fan_out` and the schema's 64) fans out over the deviating controls of the published conformance report a criterion stage made: its measured deviate items that carry a control and no waiver (an exception already covers a waived one), grouped in code by control in control order, with the control's entities (sorted, at most 16 of at most 200 characters) and its owner seat (from the controls the case's criterion card recorded; none when it holds none, and a request taking its seat from the owner then refuses it). Each item is `{ control, entities }`; it is part of the child's input hash, so two controls are two children. At most `cap` start; past it `handoff.capped` records the offered and kept counts. A loop that declares it needs a criterion stage. Limit: the item travels in the handoff's input hash and question template (`{value}` is the control, `{target}` its entities, `{owner}` the seat); the receiver's register subject is carried by the loop wiring of the task that uses it.

## The stack loops (built)

Four loops of the stack layout run on the registers and the controls file (`synth/layouts/stack/loops/`):

- **Control test (#27, `control-test`)**: one named control, a file of its own, tested in code over the accepted lookups, by a manual trigger.
- **Control assessment (#28, `control-assessment`)**: each week the whole catalogue of declared controls is tested in code over the last seven days, in one case. A capped request goes to the owner of each deviating control (at most 6 a week, and `loops.max_fan_out` still binds); a waived deviation is not sent.
- **Exception review (`exception-review`)**: the stack's copy of the DR variant risk loop. A person grants, renews or revokes a waiver at the decision gate; the request needs a person's statement card as its package.
- **Remediation verify (#17, `remediation-verify`)**: closes or rejects a POA&M item, from a `register.claim`, against a fresh measurement (see "Closure" in the section above).

**#42 conformance-check was dropped.** Its one remaining rule would compare the host baseline with an observed host key, and the stack lake has no such key. The roles index keeps it planned.

Decision loops (exception review, remediation verify) need a person's statement card as their package, so a model's text is never the basis of a grant or a closure.

## The controls month (synthetic)

The stack layout's synthetic month has a controls part, three weeks long:

1. A person grants an exception for a control and entity. The entry's expiry is at day 13. The expiry does not write anything: at day 13 `register.expiry` fires, a case opens, and it has a `reopens` link to the case that wrote the grant.
2. POA&M items are opened from a risk decision's `mitigate` option, each with a due date and the control's owner seat.
3. A claim that an item is fixed is planted (see `synth claims` below). A claim the lake does not support is caught: the closure is refused (`reject`), and the item stays open with its history.
4. A claim the lake supports closes by measurement (`close`, basis `measured`).
5. A claim closed by a person's attestation (`close-by-attestation`, a note required, the item named as `close:<key>` in the conditions) closes against the evidence. `verify` prints it as `OVERRULED closure <key>: attested by <signer>, evidence <verdict>`. It is flagged, never silent, and it is not a failure.

## `synth claims` and the closure truth

`bun run synth claims --plant N --config <dir>/config.yaml` plants N claims that open POA&M items are fixed. Its public file is `<setup>/claims.json` (`{ format: 1, claims: [{ key, claimed_by, at }] }`, at most 200 claims); it is the only file the event source reads. The truth of each claim (true or false) is kept in the truth folder beside the cases, and is read only by `synth answer`.

Limit: the closure truth is partly circular. A claim is true when the lake holds no critical finding for the item's hosts after the item opened, and the control's test measures the same lake over the case's window. So a closure is as true as the control's test, and the test over the same source cannot catch a finding the source does not hold. The known answer scores a planted-false claim as `forbid` (reported `conform`); it does not score the claim itself.

## Subject, snapshot and expiry

- The per-control child's register subject travels as `handoff.received.item` (`{ control, entities[] }`). `verify` binds it to the sender's fan-out item and to the register request it names; a child with no subject refuses its write.
- The snapshot rule: overdue and rejected POA&M items stay in the bound snapshot (an open obligation is still owed); expired waivers leave it. A case reads the snapshot, never the live store.
- The sensor-coverage item's entity is the source `ocsf`; the site is in `observed`.
- `synth answer CASE-N` sets the known answer of a control case from the truth file (its deviating set, and each planted-false claim as `forbid`).
- `synth clock fire --manual` may name a window, so a manual firing of a scheduled loop runs over the window it names and no other.

## Deferred

- #29 access review: built in slice 22 (see [org-data.md](org-data.md)).
- #21 `pir-register` and the `pir` register (needs the PL product kind): later.
- The `systems` register and the `not-system-owner` separation clause: later; the clause stays reserved.
- Pack, export or import of a register; a real-setup claim intake; a register read by a loop that is not triggered.

## Registers: overview

Exceptions (waivers) and plan-of-action items are kept in registers of their own, a hash-chained ledger beside the cases. Only a publish gate a person passes writes an entry, from what was signed and the subject the case was handed; a case reads a register only through a version it bound at its start, and a claim that an item is fixed is closed by measurement or, if a person attests, recorded as overruled. The stack layout's control test, control assessment, exception review and remediation verify loops use them. What is built, the controls month, `synth claims`, what `verify` checks and what it cannot prove, and what is deferred are in [docs/registers.md](registers.md).
