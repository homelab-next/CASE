# Alert triage on the stack: the queue, the triage note and its score

Slice 18 makes loop #1, `intake-triage`. It exists in the **stack layout's** synthetic setups only (`bun run synth build --layout stack`); a
generic setup has no queue, no triage loop and no `alert-triage` case type. Everything here is synthetic: the company is PATH's
(`docs/synthetic-company.md` says how it is built), and its names are invented.

## What an alert is, and what the queue is

An **alert** is a row of the alert index, `wazuh_alerts`. The stack already has a SIEM: every archive row at level 3 or more is an alert. A second,
generated alerts table would be a SIEM the stack does not have, so none is built.

The **queue** is the alerts at `rule_level >= 8`, grouped. Below 8 the index holds hundreds of rows a day (logons, sudo, every firewall block, file
integrity): that is the index an analyst searches, not a queue. Level 8 keeps the member-added rule, Suricata severity 1 and 2 (as Wazuh rule
100610 at levels 12 and 9) and every custom rule at 10 to 12.

One queue item is **one entity's queue alerts within two hours**: an item opens at an alert whose entity has no open item and takes that entity's
later alerts until two hours after its first, at most 16 of them. The entity is the alert's agent, except for a sensor's alert, whose entity is the
company host of its address (else the outside address). The mess's re-sent copies fall in their original's item. The grouping is public: an analyst
could compute it from the lake, so an item's task (its alert ids, entity, rules and times) is public, as a storyline's task is. Only the
disposition, the storyline and the line that made an item are secret, and they are never a column of the lake.

What is **not** queued, and why: the UniFi blocks (a block is the control working; a block is found by a pivot), the SafeLine and honeypot events (the
WAF's and the trap's own logs of what they handled; read as enrichment), and every alert below level 8. So two storylines have no queue item
(the WAF burst and the smart TV), and stay investigation tasks. A WAF- or device-fed queue waits for a connector (slice 20).

Item ids are `q-YYYYMMDD-NNNN`: the UTC day of the first alert, then a number within the day by time, true and false alike. The title, question and
window come from one template over public facts, never from the truth.

## The data an analyst triages with

Alongside the alert index the stack has a modelled ITSM source, `itsm` (it is not in any real stack; its `purpose` says so): `itsm_change_request`
(one row per change and affected host) and `itsm_cmdb_ci` (the hosts' configuration items, with business criticality, exposure and data class). The
pivots `alert_to_details`, `host_to_alert_ids`, `host_to_changes`, `account_to_changes`, `change_to_details` and `host_to_ci` read them; the ITSM is free
(weight 0). A change that covers an alert makes a benign alert **provably** benign, not benign by absence.

## The triage note

A triage note (kind `triage-note`, variant `alert`) is its own product kind, with its own tool, `propose_disposition`; it is never an assessment
variant, so a verdict (an investigation's) and a disposition (the queue's) never mix. Its fields:

- `disposition`: `fp`, `benign-tp`, `tp-escalate`, `duplicate` or `needs-info`; `route`: one the disposition allows (`fp` and `benign-tp`: `close` or
  `detection-engineering`; `tp-escalate`: `investigation`, `incident-response` or `insider-inquiry`; `duplicate`: `merge`; `needs-info`: `hold`).
- `alerts`: the case's starting alerts, in order, one to sixteen. **Code** puts them in; the analyst never states them.
- `route_seats`: the seat kinds the route reaches. **Code** puts them in, from the assemble stage's `routes`, which is part of the loop's hashed
  manifests: a replay reads what the run read, and nothing reads the roles index or an org at Assemble.
- `cause`: for `fp` and `benign-tp`, what the activity was (up to 600 characters) citing at least one live card; `entities`: for `tp-escalate`, at
  least one `affected` or `actor`; `duplicate_of`: for `duplicate` only.

The checks that run on it are the investigation's own (schema, citations, marking and the rest) plus the envelope's: a route its disposition does
not take, a missing cause or entity, a duplicate with no `duplicate_of`, and a cite that is not a live card are each refused with a sentence. A triage
note takes its draft's marking, never lower than the case's.

## The analyst reads the alert first (intake-triage version 4)

A measured run with a local model held most alerts as `needs-info` and escalated no true threat. Two causes were in the loop's own text. The plan chose
free context lookups (the host's CMDB entry, its changes) and never read the alert's own detail, which lives in the costly pivot `alert_to_details`; and the
assemble text, with the evidence rules, left `needs-info` as the only answer on cards the analyst had not seen. Version 4 changes the text, not the rules:

- **The plan reads the alert detail first.** The stack's plan procedure (`triage-plan-sop`) tells the planner that the first sub-goal starts from the item's
  alert ids and runs `alert_to_details`, before any context lookup. For `intake-triage` only, a plan that a model proposes with no such step is refused with a
  sentence naming the pivot, and the planner answers again (as for any refused route). A scripted plan and a probe child's plan are not held to it; every
  other loop and every gate rule is as it was.
- **The assemble procedure says how to decide.** `triage-assemble-sop` keeps the generic procedure's sentences (no silence as a reason; an empty result is a gap)
  and adds a guide: choose from the alert detail and host context read; `needs-info` is for when a lookup you could still run remains or the detail is unreadable;
  once both are read, pick a side and say what would change your mind; missing a real threat is the most expensive error (the matrix above). An empty card is
  still not proof of absence: the analyst reasons from the positive evidence it did read.

The loops move up one version in each layer (stack 4, org 5, insider 6). Setups built before this are not changed; a new build gets it.

## The unit (0.25.0)

A triage note may carry `unit`, the business unit that owns its host or account, stated by the analyst from the org lookups. It is optional, any disposition may carry it, and only an org setup's schema admits it. In an org setup an escalated note that names a unit asks that unit's owner seat to act (see [org-data.md](org-data.md)). Nothing is asked before a person signs the publish gate.

## The route is recorded, not handed off

The analyst's disposition and route are a **proposal**. The publish gate of `intake-triage` is signed by a `soc-analyst` seat: in `acme`, `soc-l2` (the
person) or `persona-l1` (a persona, simulated, never counted); with no org, the person alone. The signed publish is the decision. `route_seats` records,
in the note's bytes, the seat kinds the route reaches; no case, link or handoff is made (slice 19 makes them). The queue view shows, with an org bound, the
seats acting as those kinds (`incident-commander` is `ir-lead` in `acme`). A repository test holds the overlay's `routes` consistent with the NICE roles
index.

## The cost scorer

A triage disposition is scored by a **`cost` part** on the field `disposition`. A `label` part cannot say that calling a true alert false costs far more than
the reverse: its credit is weighed inside its own weight (an `fp` called `tp-escalate` would lose a share of that part, not three hundred points), and `forbid`
is all or nothing. `cost` multiplies the task:

```
base  = the score as today (claims and weighted parts), or 1000 when nothing else counts
score = roundDiv(base × (1000 − cost), 1000)
```

where `cost` is what the matrix charges the answered disposition against the true one. The matrix ships in every answer's cost part (PATH's
`TRIAGE_COSTS`), so the answer is self-contained and `verify` recomputes the score in integers from the case alone:

| true \ answered | fp | benign-tp | tp-escalate | duplicate | needs-info |
|---|---|---|---|---|---|
| `tp-escalate` | 1000 | 1000 | 0 | 1000 | 500 |
| `benign-tp` | 100 | 0 | 300 | 300 | 200 |
| `fp` | 0 | 100 | 300 | 300 | 200 |

A forbid hit still scores 0. A product that states no disposition costs 1000.

Two worked examples. A true alert called `fp`: the cost is 1000, so the task scores `roundDiv(base × 0, 1000)` = 0 whatever else it got right. A false alert
held as `needs-info`: the cost is 200, so a note whose other parts earned a base of 900 scores `roundDiv(900 × 800, 1000)` = 720.

An answer with no `cost`, `disposition` or `route` part takes today's code path, so every answer of slices 14 to 17 scores, and a sheet of them sums,
byte for byte as before.

## The queue score

A queue of hundreds is mostly false alerts, so a plain mean would reward calling everything false. The queue score is the **class-balanced** mean: the
mean, over the true dispositions present, of each one's mean task score. "All `fp`" over 6 hostile, 3 benign and 200 false items, each at base 1000,
scores (0 + 900 + 1000) / 3 = 633, against 970 by the plain mean. Seeded cases (the improve material) are left out. The summary also shows the matrix
of what was true against what was answered, and the cost summed.

The improve sheet is **not** reweighted (at most eight tasks, equal weight); imbalance is handled twice: `seed-tasks --triage` seeds a stratified blind
sample, and the queue score is class-balanced.

## The commands

`bun run synth triage [--all | --count N] [--marking M]` makes a case on `intake-triage` for each of the first N queue items by time (default 24), with the
item's title, question, starting values and window, and each truth beside its case under `<data>/synth-truth/`. It is blind by construction: it takes
items in time order and never reads a disposition.

`bun run synth seed-tasks --triage [--count N]` (1 to 64, default 24) makes the improve material: a stratified blind sample (up to a third of N of each
disposition present, in the order of the SHA-256 of `<seed>:<item>`), each run on the scripted seed turns to a `needs-info` note that judges nothing,
published by the person, with its known answer set. It prints counts and case ids only.

`bun run synth queue [--score]` lists the triage cases (case, item, status, and once published the disposition and route); `--score` adds the matrix, the
cost and the class-balanced score, or says none is scored. `bun run synth show` says how many queue items the setup has and how many alerts per rule; `show
--reveal` adds each item's storyline and disposition.

## The queue view

`#/queue` (the Queue link in the top bar) lists the triage cases with their status, filters by status and disposition, shows a published note's route and
the seats it reaches, and, once answers are set, the score of each case and the summary. A row opens its case. Nothing of a disposition is shown before the
note is published. In a case, the Narrative lens shows a triage note's disposition, route and seat kinds, alerts, cause (its cites as chips) and entities.

## What stays out

Handoffs, links, the escalate gate and a shift lead's bulk close of false alerts (slice 19); triggers, a live queue and a queue connector (slice 20);
`duplicate` and `needs-info` truths (tickets and HR events are built in slice 22, see [org-data.md](org-data.md)); rule deployment and backtests (slices 25 and 13); an alert source for a real setup.
No task of this slice passes a gate: only a person does, and personas sign only in synthetic setups.
