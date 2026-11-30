# Registers (slice 21)

A register is a record a person's decision leaves behind: an exception granted (`exceptions`: `grant`, `renew`, `revoke`) or a plan-of-action item opened, closed or refused (`poam`: `open`, `close`, `reject`). The generic table is `src/core/register.ts` and `src/core/registerguards.ts`; a later register is a table entry plus a source.

## Where a register lives

A register is a ledger of its own (chain id `registers`), one folder beside the cases (`<data>/registers/`, `registers.store` in the configuration), written only by the workbench, never by a command a person types. Why: a register outlives and is shared by many cases, and a case's ledger is one case's chain. Its first entry, `register.opened`, stamps it synthetic or not; a store stamped one way is refused by a workbench of the other, and a simulated entry (a persona's) is entered only in a store stamped synthetic.

## The one way in

Only a publish gate a person passes, in a loop that declares a `registers:` clause, writes. The clause is `{ id, register, op, on_option, subject: inputs }`, at most 4 per loop; its option must exist at the loop's decision gate, and an op that carries an expiry (`grant`, `renew`, `open`) needs an option whose `expiry` is `required`, any other op one with none. In the publish commit that holds the person's `gate.signed`, `gate.passed` and `decision.recorded`, code adds `register.requested`, built from what was signed (the option, the conditions, the expiry, the signers' note as the reason, the signing seats as the owner) and the subject the case was handed (`{ control, entities[] }`), never from a model. A decision that cannot make a clean entry (no note, no subject, an expiry outside 1 to 366 days for an exception or 1 to 730 days for a POA&M due date) refuses the gate with a sentence and writes nothing. A different option than the clause names publishes and writes nothing. The workbench then enters the request in the store (`register.entered`, by the engine, once, by its source: case, seq and hash) and writes `register.settled` back in the source case. A stop between the commit and the store write, or between the store write and the mirror, is completed by the next `reconcileRegisters`. Expiry, a clock, a trigger or a script never writes, signs, closes or renews an entry.

Subject carrier (limit): the subject is the `subject` of the product the case was handed by a handoff (its delivered blob). The senders that name it arrive with the loops that use registers.

## Versions and status

An entry is `<register>/<key>/<n>`; `key` is the control and 12 hex digits of the hash of the sorted entities; `n` counts from 1 with no gap and `supersedes` is `n-1`. Status (`active`, `expired`, `revoked`, `closed`) is computed at an instant from the entry's expiry and op and is never written. A case reads a register only through a hash-bound snapshot (Task 2).

Limits (schema maxima and a test at and over each): per entry 16 entities of 200 characters, 8 conditions of 500, a reason of 2000, 8 owner seats, a body of 4 KiB; per key 32 versions; per register 2000 entries; per bound snapshot 200 active entries and 256 KiB.

## verify

`bun run verify <case>` recomputes every request of the case from its own commit and, when the store is beside the cases (or named with `--registers <store>`), joins it to the store's entry. `bun run verify registers <store> [--cases <dir>] [--strict]` verifies the store (its chain, its fold with nothing skipped, each entry against the request it names). A source or store not loaded here is printed `NOT CHECKED` and fails only under `--strict`; a request the store has not entered is `PENDING`, not a failure.

What no ledger alone proves: that the person who signed was the person they say (a ledger records who the workbench said signed); that the control and entities are what the case was handed (the subject is read from the delivered product, which only the sender's own ledger vouches for, and only when that case is loaded); that a source case not loaded here says today what it said when the entry was made; and that the reason is true. Removing the newest entries of a store or a case cannot be detected from one file alone: compare the head with one recorded elsewhere.

## Reading a register: the bound version

A loop that declares `register_reads: [exceptions, poam]` binds, in the start commit of each run (`register.bound`, with `loop.bound`, `memory.bound` and `org.bound`, right before `run.started`), one version of those registers: the canonical snapshot of their active entries at the case's own now (the simulated clock in a synthetic setup, else the wall clock), put in the case's blobs; its sha256 is the version. A case reads a register only through that blob, never the live store, so a replay and a live run agree and a register that changes later changes nothing the case read. Caps: 200 active entries and 256 KiB; over either, the bind is refused with a sentence and the run does not start. `register.bound` carries `{ version, head, blob, at, entries }`.

## Controls, baselines and the criterion

`controls` and `baseline` are registry kinds (trusted roots only) read like a context file, hash-locked at `loop.bound` with the stage that names them, and read as declared. A controls file holds at most 24 controls `{ id, title, owner_seat, severity, test }`; `test` is one compare rule (`gap`, `coverage`, `duplicate`, and three new ones: `no-rows`, `max`, `baseline`), `owner_seat` a seat kind of the roles index. A baseline file declares `{ kind, members[] }`, at most 500 members in all. The new rules give at most 16 items each (past 16, one merged item names the first and counts the rest in its amount).

A stage of role `criterion` (a script: no model, no tools, no gate; `criterion: { controls: <id>, baseline: <id> }`) runs each control's test over the accepted profile steps' stored results and writes one card of items, all `measured`, each carrying its `control` (an optional field of a conformance item; absent in every product made before). The model states no verdict, and a conformance report refuses a `stated` or `declared` item that carries `control` or `waived`. A deviate item whose control and entity have an active entry in the bound `exceptions` snapshot at the item's instant (its interval's end, else the window's end) gets `waived: { entry, expiry }`; its verdict stays `deviate`, the coverage is unchanged, and the card says how many were waived. A waiver never hides an item. A step left out, a result that may be cut or a baseline not bound gives `unknown`, never `conform`.

verify recomputes the criterion card from its recorded inputs blob (the controls by their hash, the file kept in the case under it, the baseline, the register snapshot, the window and each result), checks the controls against the version the run's lock names, the register snapshot against the run's `register.bound`, and each recorded waiver against the recomputed one; and checks each `register.bound`: its blob (canonical, within the caps, its hash the version, its entries its ids), each entry active at the bind's instant, and, with the store loaded, the store's fold up to the head it names (`matches`, `store differs`, `not in the store`). A store not loaded is not a failure.
