# Triggers, recurrence and the simulated clock (slice 20, in progress)

A loop may declare `triggers`. A trigger starts a CASE and runs it to its FIRST gate. It never passes, signs, accepts or publishes anything: every triggered run stops at
its plan gate and its publish gate for a person (or, in a synthetic setup only, a persona, recorded `simulated`).

## The simulated clock (synthetic setups only)

`bun run synth clock start --config <setup>/config.yaml --at 2026-11-30` (a fresh setup only) writes `<setup>/clock.json`. From then on every form that opens the setup's
workbench reads it: each entry's time is the simulated now, each new case binds the clock (`clock.bound`, the engine's, in the case's first commit), and each query's
window is clamped to the instant of its own entry. `clock advance --to ISO | --by 1h|2d` goes forward only. A real setup has no clock file, uses wall time and clamps nothing,
byte for byte as before; a workbench that is not synthetic refuses `sim_clock` outright.

A clamp is recorded in the query's own entry: `query.issued.window` is the window used, `clamped` is the window as asked, present only when the clamp changed it.
A window that starts at or after the simulated now is refused and writes nothing.

`verify` recomputes it: `clock.bound` is the engine's, once, in the first commit; no entry is dated before its start; every query's window ends at or before its own time and
a clamped one records the window as asked (used `to` is the entry's ts, asked `to` open or later, `from` unchanged). Given the setup (`--config`, or the nearest `synth.json`
above the case) the setup must be synthetic; without it a WARNING says the clock was not checked against the setup. Prints `clock sim: N queries, M clamped`.
What no ledger alone proves: a rewrite that drops `clock.bound` and unclamps every window with a consistent story reads as a wall-time case.

## Triggers

Loop key `triggers` (kinds as the agent-file design has them: `schedule`, `event`, `inbox`, `manual`). `inbox` is accepted by the vocabulary and REFUSED at load ("CASE has no
inbox lane"). `schedule` takes `oncalendar` (UTC only: `hourly`, `daily`, `weekly` = Monday 00:00, or `[Dow[,Dow...] ]*-*-* HH:MM[:SS]`; anything else is refused at load with a
sentence; several times a day are several triggers), `priority` (an opaque string, kept) and `coalesce` (default true). `cron` is not accepted.

Firing is a pure function of the loaded loops, what each trigger has made (read from the cases' own ledgers), the clock and the event source, so a tick run twice fires nothing the
second time. A coalescing schedule fires only the latest of several missed occurrences and records how many it folded; `overlap: skip` (default) fires nothing while the
trigger's previous case is open and records `trigger.skipped` in that open case (the occurrence is consumed); `allow` fires anyway. At most `loops.max_fired_per_tick`
(default 16, maximum 64) cases per trigger per tick: what is due beyond waits for the next tick, nothing is dropped. A manual trigger fires at the clock's now
(`synth clock fire <loop> <trigger>`), takes no cap and ignores overlap.

Each firing makes its case in ONE commit: `case.created`, `case.loop_set`, `trigger.fired`, and (sim) `clock.bound`; the previous case then records `trigger.followed`
(idempotent: a stop between the two is completed by the next tick). `trigger.fired` holds `{ id: <loop>/<trigger>/<occurrence>, loop, trigger, kind, occurrence, at, mode,
oncalendar, previous: {case, product_hash} | null, baseline: BlobRef | null, coalesced }`. With `link: { baseline: previous }` the previous case's LAST published product is copied into
the new case as a blob (its canonical JSON; the blob's hash is the product hash) and bound. No earlier published product: no baseline (the first week has `previous: null`).
A recurrence link shows on both sides (ids, loop and status only). The new case is marked at least as strictly as its trigger declares and as the baseline product.

`synth clock run --until ISO` walks the clock forward instant by instant (the next occurrence of any loaded schedule, the next event, or the end), ticking at each one; the
run of each new case starts and advances to its first gate and no further. The `alert.item` event (a queue item has closed: its public task window has ended) comes from the
setup's public queue tasks only, never from what is true of an item; items another route already made a case for are not offered again, and trigger-made cases are
recorded in the setup's case index as `made_by: "trigger"`.

## Verify

`verify` recomputes each firing from the case's own ledger and, when it is beside it, the previous case's: `trigger.fired` is the engine's, once, in the first commit; its id is
its loop, trigger and occurrence; its time is the entry's own and not before the occurrence; a schedule's occurrence is on the calendar it declares (and, once a run bound the
loop version, the calendar that version's lock declares); its mode is the case's clock's; its baseline blob hashes to the blob it names and is the product its previous case
published LAST; the previous case (when loaded) published it and records following; and no other loaded case holds the same firing. One line per link:
`trigger <id>: <case> matches`. A previous case that is not here is not a failure. What no ledger alone proves: a rewrite of the case, its calendar and its previous case
together with a consistent story, and, before a run binds the loop version, which calendar the loop really declared.

## Beyond the agent-file design (for the format's owner)

CASE adds, and the owner may raise with the format's owner before vendoring: a trigger `id` (needed for fired ids), `overlap: skip|allow` on the trigger, `question`,
`window {last}`, `marking` and `link {baseline: previous}` on a trigger, the OnCalendar subset above (UTC only; the time zone is not a field), and the event subjects
`alert.item` and, reserved with no source, `product.published`.

## Wall time (a real setup)

A real setup has no simulated clock and no clamp. `triggers.enabled: true` in the configuration (default false) lets `serve --triggers-every <seconds>` tick
`Hub.tickTriggers`: the first tick fixes where wall triggers began (no backfill: only occurrences after it), then each tick fires what is due (schedule triggers; event
triggers have no source here and load without error), one commit per case, starts each run to its first gate, and passes none. `preflight` prints a `triggers` line (how
many are declared, whether wall time is on, the per-tick cap). A tick does not run twice at once; a second tick at the same instant makes nothing. The recurrence link
is on the links read (both sides, ids and status).

## A standing budget

A person, at the plan gate of a case a trigger fired, may grant a bounded standing budget: the pivots it covers, the most per step (at most `limits.standing_step_max`,
default 5, in the source's own cost unit), 1 to 52 uses and an end within 400 days (none given means 400). It is written, in that person's name, in the SAME commit as
`plan.accepted` (`standing.granted`, id `<case>/<plan>`); a persona, an agent and the system are refused. It only ever supplies the budget a person would type at a
later plan gate: nothing spends unattended and every gate stays a person's (a persona's in a synthetic setup; a draw is a person's act, never a persona's).

When the trigger next fires, the engine binds the earliest open grant of the same loop and trigger (not revoked, not ended at the occurrence, a use left) in the new
case's first commit (`standing.bound`: the grant's case, id, hash and its terms, so a draw can be judged when the grantor's case is not loaded). At that case's plan gate
the person accepts with `use_standing`: each accepted costly step whose pivot the grant names and whose priced estimate is above zero and at most the per-step amount gets
its budget from the grant (steps with a budget typed are left as typed), written in the acceptance's own commit (`standing.drew`), and refused when the grant is revoked,
ended or spent, or covers no step. The engine mirrors each draw in the grant's ledger (`standing.settled`, idempotent, completed by the next reconcile after a stop). A
person revokes with `Workbench.revokeStanding` (the `revoke_standing` command, `synth standing revoke`); no bind or draw follows.

Verify recomputes each grant, binding, draw and settlement (`standing <grant>: <k of N uses> open|revoked`, and a line on the drawing side); a draw not yet mirrored is a
warning. What no ledger alone proves: a rewrite of the grant and its draws together with a consistent story; the configuration's per-step maximum; a draw whose grantor's
case is not loaded (judged on the terms bound at fire time, its mirror checked when that case is, and a revoke made while it was away wins on the next reconcile).
`synth standing grant|use|revoke` run as the setup's person.

## Not built yet in this slice

Deadline clocks, the ST and SR kinds and loops #38, #16 and #20 are later tasks of slice 20.
