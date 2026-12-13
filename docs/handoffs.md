# Handoffs and links

A handoff is one case starting work in another case. Both cases record it: `handoff.made` in the sender's ledger and `handoff.received` in the receiver's. Nothing is signed, accepted or published for anyone by a handoff.

## The kinds

- **child**: the sender waits on a child case it starts.
- **child-async**: the same, but the sender does not wait.

A fan-out may be `per: controls` (slice 21): one child per deviating control of a criterion stage's published conformance report, not waived, with its entities and owner seat. Each child's register subject travels as `handoff.received.item` and `verify` binds it to the sender's item and the register request it names. See [registers.md](registers.md).
- **unit-owner request** (0.25.0): a request whose `signers` say `seats_from: unit` is asked of the owner seat of the unit the published product names in `unit` (a triage note's field). It is made only when the product names one, and refused (the publish standing) when the org has no owner seat for it.
- **spawn**: a case is started and left to run on its own.
- **request**: the receiver is not run until the named seat accepts it at the receiver's gate (`handoff.accepted`). The seat is a person's; in a synthetic setup a persona may accept, recorded `simulated: true`.
- **notify** and **escalate**: built, but no stack loop uses them yet.

## Fan-out and the cap

A fan-out declares `cap`, which must be at most `loops.max_fan_out`. That config key defaults to 16 and its schema maximum is 64. Items beyond the cap are recorded (`handoff.capped`, or the stage's output) and never started. A `collect` stage holds until every started child is finished.

## The `handoffs` loop key

A loop declares its handoffs under `handoffs`. They fire after the loop's signed publish, in product order, so a replay gives the same result as the live run. Loading refuses a handoff to an unknown receiver, to the case itself, one that closes a cycle, or one whose cap is above the maximum.

## Links and the queue

The Links panel of a case shows its handoffs in both directions. The queue has a Handoff column. `verify` prints a line for each handoff and checks both sides when both ledgers are loaded; a received request therefore prints twice, once for each ledger.

## Report kinds

- **Action request (AR)**: a report proposing changes. Its list is `changes`. An AR stays prose plus a verify plan.
- **After-action (AA)**: a report on a closed incident. The after-action asks one AR per change, through a request to the owner's seat.

## The stack loops

- **incident-response** (the hub): accepts an escalated triage, runs to its plan gate, fans out over the affected entities (`scope`, `edge: async`, cap 6), publishes an assessment (signed by the incident commander), and hands off to the after-action as a spawn. It hands off on the product of kind `assessment`.
- **after-action**: makes one request per change, with `signers: {seats_from: owner}`, capped at 8, and its publish is signed by the incident commander.
- **action-request**: runs each AR to its publish gate. Publish seats are soc-analyst, threat-analyst, security-architect and security-manager. The accepted owner's seat is not checked at publish yet. The receiver here is a stand-in.
- **insider loops** (slice 23, insider setups only): intake-triage version 5 spawns the insider inquiry on a note routed to insider-inquiry; an inquiry that states `inquiry: violation` spawns the breach assessment and one that states `compromised` spawns the deconfliction check (`when` may be an equality on an assessment's `inquiry`). A spawn returns nothing to its sender. The deconfliction check's registry never reaches the sender: the child's match stage reads it, and only a verdict, a count of extras and the registry's hash are recorded.
- **intake-triage** (version 2): a triage that escalates sends a request to the hub, and starts its investigation as a spawn.

The hub fans out over the delivered product, and each receiving case takes its loop's case type.

## Separation of duties

In the stack org, persona-ir holds the seat ir-lead. Under `not-requester`, the requester cannot accept their own request. In a setup with no org file there is no cross-case separation of duties. This is a provisional ruling; the owner may overrule it.

## What verify checks of a decision, and what it cannot

For a handoff decision, verify checks that the seat is one the request names, that the requester did not decide under `not-requester`, and that a persona decided only under a synthetic bound org. Where an org is bound for a decision, the `org.bound` must be written by the engine (a system actor) and, when it sits right before the decision, in the decision's own commit. Given the setup, verify also checks that the setup is a synthetic one (a `synth.json` beside its configuration) and that the bound org's content hash equals one of the org files the setup holds. It finds the setup from `--config <config.yaml>`, else from the nearest folder above the case that holds a `synth.json`. With no setup, it prints `WARNING handoff <id>: org not checked against the setup: setup not available`, which is not a failure. A person's decision with no org bound prints the note `seat not checkable: no org bound`: a case alone does not say who holds a seat, and such decisions are allowed. What no case alone can prove: someone who can rewrite a ledger and recompute every hash can forge a decision, an org binding or an actor. Keep the head hash outside the case (see [Seats](seats.md)).

## Open items

- ARs stay prose plus a verify plan.
- Links reveal that a case exists: nothing hides a case yet. Compartment and TLP labels are recorded (see [compartments.md](compartments.md)); the future access layer hides a case by the caller's clearance, answering 401 or 403.
- Loops #27 and #28 are built in slice 21 (see [registers.md](registers.md)); #42 is dropped.
- The action-request receiver is a stand-in.

## Matter handoffs (slice 24)

A cybercrime matter's loops (evidence intake, examination, investigation, legal package) hand work to one another like any other handoff. The links are records and the labels are recorded, not enforced (see [compartments.md](compartments.md)). Intake triage has no route to a matter: PATH has no such route, so a person starts the matter (see [evidence.md](evidence.md)).

## Handoffs and links: overview

A **handoff** is one case starting work in another case. Each kind is recorded in both cases' ledgers, and a request does not start the receiver until the named seat accepts it at the receiver's gate. The kinds are: `child` and `child-async` (a child case the sender waits on or does not), `spawn` (a case started and left to run), `request` (accepted by a seat at the receiver's gate before it runs), and `notify` and `escalate`. Notify and escalate are built, but no stack loop uses them yet. A loop fans out to at most `loops.max_fan_out` receivers at once (default 16, at most 64), and a `collect` stage waits for them; items beyond the cap are recorded and never started.

A loop declares its handoffs under the `handoffs` key. They fire after the loop's signed publish. An unknown receiver, a handoff to the case itself, a cycle, or a fan-out above the cap is refused when the loop loads. The **Links** panel of a case lists its handoffs both ways, and the queue has a **Handoff** column.

The stack layout adds two report kinds: an **action request** (AR, whose list of proposed changes is `changes`) and an **after-action** (AA). Its three loops are the incident-response hub, the after-action and the action-request loops. Intake triage (version 2) sends an escalated triage to the hub as a request and starts the investigation as a spawn. The hub fans out over the delivered product, and each receiving case takes its loop's case type. Incident-response hands off on the product of kind `assessment`, and the hub to after-action edge is a spawn. Publishing an AR needs a seat of soc-analyst, threat-analyst, security-architect or security-manager; the accepting owner's seat is not checked at publish yet.

In the stack org, persona-ir holds the seat ir-lead. Under `not-requester`, the requester cannot accept their own request. In a setup with no org file there is no separation of duties between cases; that is a provisional ruling, and the owner may overrule it. `verify` prints a line for each handoff, and a received request prints twice, once in each ledger.

Open items: an AR stays prose plus a verify plan; links reveal that a case exists until compartments exist; loops #27 and #28 are built in slice 21 (#42 is dropped, see docs/registers.md); loops #29, #53 and #46 are built in slice 22 (see [docs/org-data.md](org-data.md)); and the action-request receiver is a stand-in. The details are in [docs/handoffs.md](handoffs.md).
