# Triggers, recurrence, standing budgets and the simulated clock (slice 20)

A loop may declare `triggers`. A trigger starts a CASE and runs it to its FIRST gate. It never passes, signs, accepts or publishes anything: every triggered run stops at
its plan gate and its publish gate for a person (or, in a synthetic setup only, a persona, recorded `simulated`). A trigger never passes a gate.

## The simulated clock (synthetic setups only)

`bun run synth clock start --config <setup>/config.yaml --at 2026-11-30` (a fresh setup only) writes `<setup>/clock.json`. From then on every form that opens the setup's
workbench reads it: each entry's time is the simulated now, each new case binds the clock (`clock.bound`, the engine's, in the case's first commit), and each query's
window is clamped to the instant of its own entry. `clock advance --to ISO | --by 1h|2d` goes forward only. A real setup has no clock file, uses wall time and clamps nothing,
byte for byte as before; a workbench that is not synthetic refuses `sim_clock` outright.

A clamp is recorded in the query's own entry: `query.issued.window` is the window used, `clamped` is the window as asked, present only when the clamp changed it.
A window that starts at or after the simulated now is refused and writes nothing. A window whose end is later than the simulated now is clamped to the instant of the entry.

The commands are `synth clock start`, `synth clock show`, `synth clock advance`, `synth clock run --until ISO` and `synth clock fire <loop> <trigger>`. `run` walks the clock forward
instant by instant (the next occurrence of any loaded schedule, the next event, or the end), ticking at each one; the run of each new case starts and advances to its first gate
and no further. A second `run` to the same instant fires nothing.

`verify` recomputes it: `clock.bound` is the engine's, once, in the first commit; no entry is dated before its start; every query's window ends at or before its own time and
a clamped one records the window as asked (used `to` is the entry's ts, asked `to` open or later, `from` unchanged). Given the setup (`--config`, or the nearest `synth.json`
above the case) the setup must be synthetic; without it a WARNING says the clock was not checked against the setup. Prints `clock sim: N queries, M clamped`.
What no ledger alone proves: a rewrite that drops `clock.bound` and unclamps every window with a consistent story reads as a wall-time case.

## Triggers

Loop key `triggers` (kinds as the agent-file design has them: `schedule`, `event`, `inbox`, `manual`). `inbox` is accepted by the vocabulary and REFUSED at load ("CASE has no
inbox lane"). Each trigger has an `id`, unique in its loop.

- **schedule** takes `oncalendar` (UTC only: `hourly`, `daily`, `weekly` = Monday 00:00, or `[Dow[,Dow...] ]*-*-* HH:MM[:SS]`; anything else is refused at load with a
  sentence; several times a day are several triggers), `priority` (an opaque string, kept, unused) and `coalesce` (default true). `cron` is not accepted. There is no time zone field:
  the calendar is UTC.
- **event** takes a subject. CASE's subjects are `alert.item` (a queue item has closed: its public task window has ended) `register.expiry` and `register.claim` (slice 21, see registers.md) and, reserved with no source, `product.published`.
  An occurrence of an event trigger is keyed by the item it concerns, so each item fires once. The stack's intake-triage loop (version 3) declares
  `{ id: new-item, event: alert.item, overlap: allow }`, so each item is its own case.
- **manual** fires at the clock's now (`synth clock fire <loop> <trigger>`), takes no cap and ignores overlap.

Firing is a pure function of the loaded loops, what each trigger has made (read from the cases' own ledgers), the clock and the event source, so a tick run twice fires nothing the
second time. A coalescing schedule fires only the latest of several missed occurrences and records how many it folded. `overlap: skip` (default) fires nothing while the
trigger's previous case is open and records `trigger.skipped` in that open case (the occurrence is consumed); `allow` fires anyway. There is no backfill: an occurrence
before the trigger's first tick (in a real setup) or before the clock's start (in a synthetic one) never fires.
At most `loops.max_fired_per_tick` (default 16, maximum 64) cases per trigger per tick: what is due beyond waits for the next tick, nothing is dropped.

Each firing makes its case in ONE commit: `case.created`, `case.loop_set`, `trigger.fired`, and (sim) `clock.bound`; the previous case then records `trigger.followed`
(idempotent: a stop between the two is completed by the next tick). `trigger.fired` holds `{ id: <loop>/<trigger>/<occurrence>, loop, trigger, kind, occurrence, at, mode,
oncalendar, previous: {case, product_hash} | null, baseline: BlobRef | null, coalesced }`. The new case is marked at least as strictly as its trigger declares and as the baseline product.

`synth clock run --until ISO` is the simulated month's tick. The `alert.item` event comes from the setup's public queue tasks only, never from what is true of an item; items another
route already made a case for (`synth triage`, `synth tasks`) are not offered again, and trigger-made cases are recorded in the setup's case index as `made_by: "trigger"`.

## Wall time (a real setup)

A real setup has no simulated clock and no clamp. `triggers.enabled: true` in the configuration (default false) lets `serve --triggers-every <seconds>` tick
`Hub.tickTriggers`: the first tick fixes where wall triggers began (no backfill: only occurrences after it), then each tick fires what is due (schedule triggers; event
triggers have no source here and load without error), one commit per case, starts each run to its first gate, and passes none. `preflight` prints a `triggers` line (how
many are declared, whether wall time is on, the per-tick cap). A tick does not run twice at once; a second tick at the same instant makes nothing.

## Recurrence and the bound baseline

`link: { baseline: previous }` on a trigger links each firing to the previous case of the same trigger. The new case records `trigger.fired.previous` (case and product hash) and the
previous case records `trigger.followed`; a link edge `recurrence` shows on both sides, ids and status only. The baseline is the previous case's LAST published product, copied as a blob
into the new case and hash-bound (like `memory.bound`). No earlier published product means no baseline: the first week has `previous: null`. The baseline is what a status report
compares against (see below); its metrics are computed in code, not written by the analyst.

## Verify

`verify` recomputes each firing from the case's own ledger and, when it is beside it, the previous case's: `trigger.fired` is the engine's, once, in the first commit; its id is
its loop, trigger and occurrence; its time is the entry's own and not before the occurrence; a schedule's occurrence is on the calendar it declares (and, once a run bound the
loop version, the calendar that version's lock declares); its mode is the case's clock's; its baseline blob hashes to the blob it names and is the product its previous case
published LAST; the previous case (when loaded) published it and records following; and no other loaded case holds the same firing. One line per link:
`trigger <id>: <case> matches`. A previous case that is not here is not a failure. What no ledger alone proves: a rewrite of the case, its calendar and its previous case
together with a consistent story, and, before a run binds the loop version, which calendar the loop really declared.

`verify` prints `clock sim: N queries, M clamped` for a synthetic setup, a line per trigger link, `standing <grant>: <k of N uses> open|revoked` (and a line on the drawing side,
`drawn by this case, use k of N matches`), one line per deadline (`deadline <id>: due <time> met|lapsed[, notified by <handoff>]|open`), and `status: ok, N drafts recomputed` or
`status: BROKEN: <the first difference>` for a case with a status report or sitrep (each draft's status card and metrics are recomputed from the kept cards and the baseline). None of
these can prove that the analyst's prose is true, or that the metrics would match a different lake.

## A standing budget

A person, at the plan gate of a case a trigger fired, may grant a bounded standing budget: the pivots it covers, the most per step (at most `limits.standing_step_max`,
default 5, in the source's own cost unit; this default is provisional and the owner may change it), a TOTAL amount (required, set by the person: the most all the grant's draws may add up to, above zero and at least the per-step amount), 1 to 52 uses and an end within 400 days (none given means 400). The total is the aggregate cap: the per-step amount and the uses alone would let 52 uses of a large plan draw far more than the person meant. It is written,
in that person's name, in the SAME commit as `plan.accepted` (`standing.granted`, id `<case>/<plan>`); a persona, an agent and the system are refused, even in a synthetic setup:
spending authority stays a person's. A grant is in the plan's own commit and in no other.

When the trigger next fires, the engine binds the earliest open grant of the same loop and trigger (not revoked, not ended at the occurrence, a use left) in the new
case's first commit (`standing.bound`: the grant's case, id, hash and its terms, so a draw can be judged when the grantor's case is not loaded). At that case's plan gate
the person accepts with `use standing budget` (`use_standing`): each accepted costly step whose pivot the grant names and whose priced estimate is above zero and at most the per-step
amount gets its budget from the grant. The price is the person's own recorded estimate for the step, not a fresh one. Steps with a budget typed are left as typed. The draw is
written in the acceptance's own commit (`standing.drew`), and refused when the grant is revoked, ended or spent, covers no step, or when the draw would take the sum of all draws on the grant past its total (the whole draw is refused; a person may type the budgets instead). A grant whose total is drawn is not bound to a new case. The engine mirrors each draw in the grant's ledger
(`standing.settled`, idempotent, completed by the next reconcile after a stop). A person revokes with `Workbench.revokeStanding` (the `revoke_standing` command, `synth standing revoke`);
no bind or draw follows, and a draw at or after the revocation is a verify failure. Verify also checks the total: a grant has one, each draw is within it, and the settled draws and every draw a loaded case records for the grant add up to no more than it.

Nothing spends unattended. The standing budget only supplies the budget a person would type at the plan gate; the plan gate is still passed by the person (a persona in a synthetic
setup, recorded `simulated`). An unattended run through the plan gate would be a new gate kind, and that is an owner decision, not built.

Verify recomputes each grant, binding, draw and settlement (`standing <grant>: <k of N uses> open|revoked`, and a line on the drawing side); a draw not yet mirrored is a
warning. What no ledger alone proves: a rewrite of the grant and its draws together with a consistent story; the configuration's per-step maximum; a draw whose grantor's
case is not loaded (judged on the terms bound at fire time, its mirror checked when that case is, and a revoke made while it was away wins on the next reconcile).
`synth standing grant|use|revoke` run as the setup's person (`synth standing grant` takes `--total N`, required, beside `--per-step` and `--uses`). The plan panel has no grant form yet: the grant is made by the command, and that is an open item.

## Deadline clocks

A loop may declare `deadlines`: `{ id, starts: fired | { signed: <stage> }, within: <n>m|h|d, product: { kind, variant? }, on_lapse?: <handoff id> }`, `within` from 1 minute to
400 days. A deadline starts at the case's firing (`deadline.started` in the fired case's own first commit, due = that commit's instant plus `within`) or at a signed gate of the
stage named (the next tick writes it, once, from the first `gate.signed` of that stage). It is met (`deadline.met`) by a published product of its kind (and variant) at or before
its due time, and lapses (`deadline.lapsed`) when a tick finds the clock past its due time with no such product. A lapse fires the handoffs that name the deadline
(`on_deadline`, on a `notify` or `escalate` handoff only, never with `on_product`; id `deadline-<deadline>/<handoff>/0`, made once, completed by the next tick after a stop) and
writes nothing else: it signs nothing, passes no gate, publishes nothing, closes nothing, and a second tick writes nothing. No regime's texts are used here (that is a later slice).
The tick that does it is `tickCases` (the simulated month's `synth clock run`) and the hub's wall-time tick.

Verify recomputes each clock from the case's ledger and the loop version its run bound (its lock names the deadlines and the handoffs a lapse fires): the start is the
engine's, declared, in the first commit (a fired start) or naming a real `gate.signed` of that stage (a signed one), and its due time is the start's time plus `within`; a met names
a product of the declared kind published at or before the due time; a lapse is after the due time, beside no matching product and no met, signs and publishes nothing in its own
commit, and the declared handoffs exist (a lapse stopped before its notify reads BROKEN until the next tick completes it). One line per clock: `deadline <id>: due <time>
met|lapsed[, notified by <handoff>]|open`. What no ledger alone proves: a rewrite of the case together with its lock and a consistent story, and, before a run binds a loop version,
the `within` the loop really declared. The case's Links section shows each clock as plain text.

## Report kinds: status-report and sitrep

Two report kinds are built for the recurring loops. Both are drafted by the analyst's stages and published by a person at the publish gate.

- **status-report** (`status-report`, kind SR) is the weekly posture and vulnerability report. Its status card is written in the draft's own commit. Its metrics (`value`, `previous`
  and `delta`, all integers) are computed in code from the case's kept cards and the baseline; the analyst writes only each metric's `explanation`. A metric may carry up to 200
  `members` (sorted keys), so next week's report can diff them in code (the vulnerability report diffs new and fixed findings this way). The SR's `as_of` is set by code from the ledger
  time of the draft's own entry; the analyst never states a time.
- **sitrep** (`sitrep`) is the warning watch's product. Its variant `warning` is a warning, and the warning's lead time is scored by the new CASE-only part scorer `lead`.
  The analyst proposes through `propose_explanations` (the metric explanations) and `propose_warning` (a warning, with the entities it is about), and the stage tools are 25 in all.

The CASE-only part `lead` scores a warning's lead time on the field `warned`: 0 when the warning is late or absent, else `round(1000 * min(lead, full) / full)` in integers. A warning
about an entity that the truth calls benign is a `forbid` hit, which zeroes the task. A metric part (`metric`) scores the field `metrics`, and an exact count has tolerance 0.

Warning truth for the simulated month is a synthetic convention, and it is PROVISIONAL (the owner accepted it as CASE's own): a storyline's impact time is the first row of its
latest-starting table in its ground truth. It is read only by the person's `synth answer` path, never by a stage, tool, trigger or event source (the Judge stays blind). The
PATH ground truth is not changed for it.

## Stack loops

The stack layout runs four recurring loops, and 17 case types in all (the stack's own `case-types.yaml`):

- `posture-report` (#38, version 1): weekly on Monday 06:00 UTC, window of the last 7 days, baseline `previous`. It publishes a status report for `security-manager`.
- `vm-weekly` (#16 reduced, version 1): a weekly vulnerability report on Tuesday 06:00 UTC, the `vulnerability` variant of the status report. It diffs the open findings by severity
  against last week. It has no ranking yet.
- `warning-watch` (#20, version 1): two schedule triggers, daily at 00:00 and at 12:00 UTC, window of the last 24 hours, `overlap: skip`. It drafts a sitrep, `warning` or `watch-tick`.
  It has a deadline `warn-sla` (starts at the firing, within 6 hours, met by a `warning` sitrep) and a notify handoff `tell-leader` with `on_deadline: warn-sla`. A lapse notifies the
  leader and signs nothing. Its indicators are generic detection-rule families chosen from the public catalogue, never storyline names or truth.
- `intake-triage` (version 3): adds the event trigger `new-item` on `alert.item` with `overlap: allow`. Its handoffs are unchanged.

A repository test keeps the loops' seats
consistent with the roles index.

## The action follow-up event (slice 25)

The event source `action.followup` (`src/synth/events.ts`, `FOLLOWUP_SUBJECT`) has one due item for each action in the setup's action store, at the action's instant plus 24 hours. Its occurrence is `<action id>/24h`, so each action fires once. The source reads only what the store holds of an entry (id, kind, target). Effect-verify (#51) is fired by this event and opens a case at its first gate; the source never signs, executes or passes a gate. The +7 day follow-up is cut. See `docs/effects.md`.

## Known answers for recurring cases

`synth answer` is the only path that builds known answers for a recurring case: a status report's `metric` parts come from lake aggregates computed by that command for the week's window,
and a warning's `lead` part has the truth above with a `full` of 24 hours. For each benign storyline's entities a `forbid` part is written. A tick whose window holds no malicious precursor
has no warning truth, so a published `warning` there is a `forbid` hit on its scope. The answer is the person's and is never read by the Judge.

## Beyond the agent-file design (for the format's owner)

CASE adds, and the owner may raise with the format's owner before vendoring (the additions are accepted as CASE's own, not yet the format's): a trigger `id` (the design has none; needed
for fired ids), `overlap: skip|allow` on the trigger (the design puts `overlap` in the agent's `runtime`), `question`, `window {last}`, `marking`, `objective` and `link {baseline: previous}`
on a trigger, the OnCalendar subset above (UTC only; the time zone is not a field), and the event subjects `alert.item` and, reserved with no source, `product.published`. `cron` is not accepted
(it is a derived field of the design's schedule table). `priority` is kept as an opaque string.

## Open items

- The plan panel has no grant form yet: a standing budget is granted by the command `synth standing grant`, and the person's act is recorded the same way.
- Item #17 (remediation verify, which closes an item by a register write) is built in slice 21 (see [registers.md](registers.md)).
- Item #16 has no ranking: the vulnerability report is a weekly diff of counts and members, not an NDCG-scored ranking.
- `deadline_clock`, `version` and `supersedes` stay reserved envelope names; a deadline is a ledger entry, not a product field.
- The stack's `standing_step_max` default (5) is provisional and revocable by the owner.

## Triggers, recurrence and a simulated clock: overview

A loop may declare triggers (a UTC calendar schedule, an `alert.item` event, or a manual fire). A trigger starts a case and runs it to its first gate, and passes nothing:
a person still passes every gate. Recurring cases link to their previous run and carry its last product as a baseline. A person may grant a bounded standing budget at a
plan gate, used only when a person ticks "use standing budget"; a deadline clock can lapse and notify, and signs and closes nothing. A synthetic setup has a simulated clock
that clamps each query's window to the instant it was asked. Stack loops `posture-report`, `vm-weekly`, `warning-watch` and `intake-triage` (version 4 in a stack setup, 5 with an org, 6 with the insider layout) use these.
The details, the commands and what `verify` can and cannot prove are in [docs/triggers.md](triggers.md).
