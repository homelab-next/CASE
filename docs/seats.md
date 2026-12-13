# Seats and signed gates

A gate can name who signs it. An **org** file says who holds which **seat**; a gate's stage manifest names the **signers** it needs (seat
kinds, a quorum, separation-of-duties clauses), and the org may only make that rule stronger. Each sign-off is a `gate.signed` entry in a
seat's name. A **decision gate** is a publish gate with options: the analyst drafts a **decision record**, the signers choose an option, and
code records the decision. With no org file nothing of this is written: the workbench runs a one-person small org that is exactly what it
did before.

`<repo>` is this repository, `<data>` a workbench data folder and `<synth>` a synthetic setup's folder.

## The org file

An org is a manifest of kind `org` in a **trusted** root (any file name, for example `<root>/orgs/example.yaml`), used only when the
configuration names it:

```yaml
# <config>.yaml
user: analyst
role: analyst
org: example
```

A stray org file in an untrusted or imported root does nothing. With an `org` key, the configuration's `user` must be one of the org's
persons, and its `role` a view of a seat that person holds; otherwise the org does not load and the server does not start.

```yaml
kind: org
id: example
title: Example Corp
version: 1
units: [{ id: security, title: Security }]
teams:
  - { id: soc, unit: security, title: SOC }
  - { id: grc, unit: security, title: "Governance, risk and compliance" }
seats:
  - { id: soc-l2, team: soc, title: SOC analyst, work_roles: [PD-WRL-001], acts_as: [soc-analyst], views: [analyst] }
  - { id: ao, team: grc, title: Authorizing official, work_roles: [OG-WRL-013], acts_as: [authorizing-official], views: [analyst, leader] }
persons:
  - { id: analyst, holds: [{ seat: soc-l2 }, { seat: ao, from: "2026-11-01T00:00:00.000Z", to: null }] }
gates:
  - { id: ao-only, loop: risk-decision, stage: decide, signers: { seats: [authorizing-official] } }
policy: { single_signer_sod: false }
```

- **Teams and units** group seats; a seat is in one team. `not-same-team` reads the teams.
- **Seats** act as seat kinds: `acts_as` lists them, and that list is a seat's whole gate authority. Each kind is the roles index's seat
  (`reference/nice/roles.yaml`) of one of the seat's `work_roles`, NICE v2.2.0 ids checked against the NICE file, or `requester` (which
  signs nothing). The roles' own text (the NICE tasks, knowledge and skills) is held in LOADOUT as `role.nice-<id>` and `know.nice-<id>`, and CASE
  reads it only when `CASE_LOADOUT_DIR` names a LOADOUT records folder; the seat logic never needs it. So a seat with `OG-WRL-013` may act as `authorizing-official` and nothing else. `views` are the server's views
  (`analyst`, `requester`, `leader`): an org adds who may sign which gate, not who may read or command.
- **Persons** hold seats over absolute windows (`from`, `to`, ISO instants, either open). A sign-off is judged at its entry's time.
- **Personas** here are an org's synthetic signers, not the 14 agent personas of `sample/context/personas/` (those are LOADOUT's text; see the README). They (`personas: [{ id, seat, plays? }]`) play seats, and only in a synthetic org (`synthetic: true`), which loads only in a
  synthetic setup. A real org lists none.
- **Gate rules** (`gates`) strengthen a loop's stage, at most one rule per loop and stage.
- **Limits**: 16 units, 32 teams, 128 seats, 64 persons, 64 personas, 64 gate rules, 8 seats a rule, 8 `acts_as` a seat, 16 holds a person.
  Ids match `^[a-z][a-z0-9-]{0,47}$`.

With no `org` key the workbench runs the **small-org default**: org `small-org`, one team `me`, one seat `me` acting as every seat kind,
held by every person at every time, with no persona and `single_signer_sod: false`. No `org.bound` is written.

## A gate's signers, and the strengthen-only merge

A stage with `gate: plan` or `gate: publish` may name its signers:

```yaml
gate: publish
signers: { seats: [authorizing-official], quorum: 1, sod: [not-author, not-requester] }
```

The **effective rule** of a gate merges the stage's and the org's rule, strengthen only: the seats are the org rule's when it names any (a
subset of the stage's, when the stage names any), else the stage's; the quorum is the larger; the clauses are the union. An org can never
lower a quorum, drop a clause or widen the seats, so a tiered or a swarm SOC is a change of the org file and not of the loops. The rule of
every gated stage is computed when the run starts, and a rule that is not usable (an unknown seat kind,
any rule on the improve loop's adopt gate) refuses the run before anything is written. Each `gate.waiting` records the rule it waits under.
A gate with no stage signers and no org rule has no rule: it is today's gate, no `gate.signed` is written, and any person passes it.

**Quorum** counts distinct signers (a person or a persona), each by their latest sign-off in this wait and, at a publish gate, on this
draft. One person holding two qualifying seats counts once. A sign-off short of the quorum is recorded alone and the run keeps waiting; the
one that completes it passes the gate in the same commit. A plan gate with a rule and a quorum of one is signed by that signer, with the plan's acceptance.

**A plan gate of more than one signer** (slice 23, for an insider inquiry's counsel, HR partner and security manager) uses the same machinery. Each
sign-off carries `terms`, the hash of what it signs: the accepted steps in the plan's order, their budgets and the scope record's hash (when the
loop requires a scope). Every signer signs the same terms; a different step list, budget or scope than an earlier sign-off is refused. A sign-off
short of the quorum is recorded alone. A person who completes the quorum with their own sign-off accepts the plan in that commit, as at any plan
gate. A persona (synthetic setups only, made to sign by the person: `simulate_sign_plan`) is recorded `simulated` and never accepts a plan or
passes the gate: once personas' sign-offs have made the quorum complete, the person accepts the plan on the same terms, signing nothing more.
Verify recomputes it: terms present exactly at such a gate, equal in every counted sign-off and in the acceptance, a quorum complete before the
plan is accepted, and the gate never passed by a persona. A standing budget and a plan of the person's own (the explorer) are accepted only at a
single-signer plan gate. `hr-partner`, `white-cell`, `custodian` (evidence, slice 24) and `authorizer` (the matter's, slice 24) are seat kinds that sign with no NICE work role (`requester` still signs nothing).

**Distinct seats at a gate (`each_seat`, slice 24).** A gate rule with several seat kinds and a quorum counts signers, so two examiners could pass a gate that names an examiner and a custodian. Add `each_seat: true` to `signers` (a stage's or an org rule's) and the signatures must come from DISTINCT listed seat kinds, one each: a signer is matched to one kind their seat acts as, no kind twice. The quorum must equal the number of kinds named (a rule where that cannot hold, one with fewer than two kinds or a value other than `true`, is refused when the run binds). It is enforced live (a sign-off from a repeated kind is refused, naming the kinds) and in verify (recomputed from the bound org and the case's sign-offs, as the rule itself is recomputed from the bound loop). A rule without the key behaves, and records, exactly as before. The multi-seat gates of the insider and evidence loops (the matter's plan, publish and intake gates, the inquiry's, the breach assessment's) name it. The freeze, transfer and hold entries were one entry per seat already.

**The insider loops' seats** (slice 23, synthetic setups). Separation of duties `not-author` counts the signers of a plan gate as authors, so a loop's publish seats are chosen so that a quorum exists among the others. The insider inquiry's plan gate (the open-watch gate: it signs the scope) is counsel, the HR partner and the security manager (quorum 3, not-author); its publish gate is the privacy officer and a leader (quorum 2, not-author). The deconfliction check's decision gate is the white cell alone (quorum 1, not-author; proceed, hold or coordinate). The breach assessment's plan gate is the incident commander's seat (quorum 1: the signed gate starts the clock `synthetic-72h`, an invented regime), its decision gate the privacy officer and counsel (quorum 2, not-author; notify or no-notify). Only the person, or a persona in a synthetic setup, signs any of them.

**The person always overrules.** Rejecting a draft and stopping a run stay the person's, at any gate, whatever its signers. A persona never
rejects or stops.

## Separation of duties

Three clauses, checked when a person signs (the refusal names each failing clause and whom it is about) and again by verify, from the same
function, over the case's own ledger and the bound org:

- `not-author`: the signer is none of the case's **authors**. An author is a person or persona who, before the sign-off, accepted the plan,
  signed a plan gate, revised a draft, made a statement or gave a document, overruled a finding, ruled on a conflict, answered a question,
  or answered a challenge. An agent is never an author; the person who steered it is.
- `not-requester`: the signer is not the case's **requester**: `case.created.requested_by` when the case names one, else whoever created
  the case.
- `not-same-team`: no team of a seat the signer holds now is a team the requester or an author held at the time of their entry.

The approvals of an action (slice 25) follow the same clauses, read from the execute stage's `signers.sod` and the org's rule; there the requester is the person who requested that action. A persona is judged by its id and by `played_by`; see [effects.md](effects.md).

`not-system-owner` is reserved and refused: the systems register that would say who owns a system is deferred (see [registers.md](registers.md)). Closure is a separation of duties too: `not-requester` with the claimant as the requester.

**Single signer by policy.** The org's `single_signer_sod` (`policy: { single_signer_sod: true }`) lets the one person of an org sign a gate whose clauses they fail. It is
off by default (and off in the small-org default), refused in an org of more than one person or with any persona, and never applies to a
persona. The sign-off records the clauses it waived as `by_policy`, and verify recomputes that list. The policy never lowers a quorum. So a
loop whose gate names `sod` cannot be passed by a lone person until they write an org file with the policy on.

## Decision gates and the decision record

A **decision gate** is a publish gate whose stage declares options:

```yaml
gate: publish
signers: { seats: [authorizing-official], quorum: 1, sod: [not-author, not-requester] }
decision:
  variant: authorization
  options:
    - { id: authorize, title: Authorize, conditions: none, expiry: required }
    - { id: authorize-with-conditions, title: Authorize with conditions, conditions: required, expiry: required }
    - { id: deny, title: Deny, conditions: none, expiry: none }
```

A loop with a decision gate has an assemble stage with `product: decision-record`. The analyst states the options' analysis and a
recommendation (`propose_options`); code fills the **package** (each statement card the draft cites, with the sha256 of its body) and the
authority (the rule's seat kinds). A `decision-record` draft never holds the decision. At the gate each signer names an option, with its
conditions and an expiry where the option takes them (up to 8 conditions of at most 500 characters, an expiry 1 to 1095 days after the
sign-off). Code then decides: the option a quorum of qualifying signers name, the union of their conditions and the earliest expiry.
Signers who disagree leave the gate waiting. The completing commit writes `decision.recorded` before `product.published`, and the bundle
gains `decision-record.json` (the product with the decision and its signers) and `signoffs.json`. A deny is a decision and is published;
a reject is a send-back. The variants are `authorization`, `risk` and `design`; the options are fixed in the loop, and an org cannot change them.

## In the browser and on the command line

At a gate with a rule the Narrative lens (publish) and the Steps lens (plan) show the rule (its seat kinds, quorum and clauses, and how many
more signers it needs), the sign-offs so far, a seat picker with the seats you hold now that the rule accepts, at a decision gate the
options with conditions and expiry, and a note. A clause that stops you is shown in the server's words, and Approve stays off. The top bar
names the org and the seats you hold. A decision record shows its options with their analysis, the recommendation, the package with its
hashes and, once published, the decision, its conditions, its expiry and its signers.

```bash
bun run investigate accept-plan CASE-1 --budget s3=1 --seat soc-l2 --note "free steps first"
bun run investigate approve CASE-1 --seat ao --option authorize-with-conditions --condition "patch the gateway" --expiry 2027-06-01T00:00:00.000Z
```

The server takes the same fields on `accept_plan` and `approve` (`seat`, `option`, `conditions`, `expiry`, `note`); an approve short of
the quorum answers how many more signers the gate needs. A document is given as your statements with `add_document`: it is split at its
headings into parts of at most 4000 characters (at most 32), each a statement whose detail names the document, its version, the part and
the sha256 of the whole text.

## The triage loop's publish gate (slice 18)

In a stack setup the loop `intake-triage` has a publish gate signed by a `soc-analyst` seat, quorum 1, with no separation of duties: in `acme`, `soc-l2`
(the person) or `persona-l1` (a persona, simulated by `bun run synth sign`, never counted); with no org, the one seat of the small-org default. The plan
gate has no signers. The analyst's disposition and route are a **proposal**; the signed publish is the decision. The seat kinds a route reaches
(`incident-commander` for `incident-response`, `infrastructure-engineer` and `soc-analyst` for `detection-engineering`, and so on) are recorded in the note
as `route_seats`, from the assemble stage's `routes`, which are part of the loop's hashed manifests: a replay reads what the run read, and nothing reads the
roles index or an org at Assemble. No case is opened for them and nothing is handed off: that is slice 19's. A repository test holds the `routes` true to
`reference/nice/roles.yaml`. See [triage.md](triage.md).

## Handoff decisions and the setup

A handoff decision (`handoff.accepted` or `handoff.declined`) is judged by verify against the org bound in its ledger: the binding must be the engine's and in the decision's commit, and, when the setup is given (`--config`, or a `synth.json` found above the case), the bound org must be one of the setup's own org files in a synthetic setup. Without the setup verify warns that the org was not checked against it; with no org bound it notes `seat not checkable: no org bound`. The limit stands: verify cannot know who holds a seat, and a writer who can rewrite the ledger and recompute every hash can forge any of this. Keep the head hash outside the case. See [Handoffs](handoffs.md).

## There is no sign-in

The workbench has one person per server: the configuration's `user`, which the server names as the actor of every command; a request that
names an actor is refused. A real org may list other persons, for teams and requesters, and each signs only by running the workbench under
a configuration that names them. A real two-person gate is therefore as strong as the control of those configurations, and no stronger.
Real sign-in for several people is not part of this slice.

## The synthetic fence

Personas sign only in a synthetic setup: the configuration is a synthetic setup's (a `synth.json` beside it, validated by `setupOf` when a
command opens the workbench) **and** the bound org says `synthetic: true`. In this slice a persona acts only when you make it act
(`simulate_sign` in the browser's "Sign as persona", or `bun run synth sign`). Its `gate.signed` is `simulated` (`simulated: true`, with
`played_by`), the publication it completes carries `simulated: true`, and it is never counted: verify reports it apart and nothing sums it
with real sign-offs. A real workbench refuses to load a case holding a simulated sign-off or a synthetic `org.bound`, before writing
anything.

## What verify says

The org a run uses is bound into the case at run start (`org.bound`, its canonical bytes as a blob), so verify needs nothing but the case:

```
seats: ok, 2 gates signed by seat (1 real, 1 simulated and not counted, 0 by policy)
seats: BROKEN at seq 41: not-author: synth-person accepted the plan at seq 14
```

It recomputes each sign-off's seat, the clauses, the quorum and the decision at each entry's time, and says `seats: BROKEN at seq N` for
any difference, for a simulated sign-off under an org that is not synthetic, and for a persona the bound org does not list ("1 gate
signed", "2 gates signed"). It recomputes the rule each `gate.waiting` records from the stage manifest the run's lock names (every run
keeps its gated stages' manifests in the case's blobs, and each plan or publish `gate.waiting` names its one in `manifest`; once a case has
one, every later gate must) and the bound org, so a ledger recording a weaker rule, or none, is BROKEN. A sign-off's commit is read by its bounds, not its time: every entry after the
`gate.signed` in its commit names it as its `cause`, so a gate passed in another commit at the same instant is BROKEN. A case with no rule at
any gate prints no seats line.

**What a case alone cannot prove.** A case written before this slice has no `manifest` on its gates and no kept stage manifests, and
verifies as it always did. So someone who rewrites a new case, removing every gate's `manifest` and the kept manifests and rebuilding the
chain, can make it look like an old one, and verify cannot tell from the case alone. Keep each case's head hash somewhere the case cannot
change (the verify line prints it; an exported case file carries it): a head that no longer matches is the rewrite.

## The execute gate (slice 25)

The `execute` stage of change-request (#50) is a human gate: `role: execute`, `runs: script`, and signers `{seats, quorum, each_seat: true}` with at least two seat kinds. Each seat kind signs once and each seat id is one signer. Verify recomputes the rule from the run's lock and the bound org. Only a person signs it; a persona signs only in a synthetic org, recorded simulated. A model may propose an action, never execute it. See `docs/effects.md`.

## A future direction: Hunt, Clear, Harden, Assess

Not built. A composite loop of four `runs: loop` stages, each a child case binding the same org: **Hunt** (a threat hunt: a threat-analyst
signs its plan and its product), **Clear** (triage and response: a soc-analyst disposes, an incident-commander signs a declaration or a
clear), **Harden** (an action request: a security-manager signs, the system owner accepts it), **Assess** (a control test: an assessor signs
with `not-author` and `not-same-team` against the Harden phase's authors, then an authorize-system decision record if residual risk
remains). It needs two things this slice leaves out: separation of duties across cases (a clause that reads the children's ledgers, as
verify's links already do) and request and spawn handoffs between cases (slice 19). Seats, rules, sign-offs and decision records as built
here carry over unchanged.

## Seats and signed gates: overview

A gate can name who signs it. An org file, a manifest of kind `org` in a trusted root, lists teams, **seats** (each acting as the seat
kinds its NICE work roles justify) and the persons who hold them over windows; the configuration names it with `org: <id>`. A gate's
stage names its signers, `signers: { seats, quorum, sod }`, and the org may only strengthen that rule (narrower seats, a larger quorum,
more clauses), so a tiered or a swarm SOC is a change of the org file only. Each sign-off is a `gate.signed` entry in a seat's name,
judged against the clauses `not-author`, `not-requester` and `not-same-team` from the case's own ledger, when you sign and again by
`bun run verify`. One person may sign a gate whose clauses they fail only with the org's `single_signer_sod` policy, which is off by
default and allowed only in an org of one person; the sign-off records what it waived. A **decision gate** is a publish gate with
options: the analyst drafts a decision record, the signers choose, and code records the decision. With no `org:` key nothing changes: a
small org of one person passes any gate that names no seats, as before. There is no sign-in: a second person signs by running the
workbench under their own configuration.

```bash
bun run investigate accept-plan CASE-1 --budget s3=1 --seat soc-l2 --note "free steps first"
bun run investigate approve CASE-1 --seat ao --option deny --note "the risk is not accepted"
```

`approve` also takes `--condition TEXT` (repeated) and `--expiry ISO` where the option asks for them; one short of the quorum is recorded
and the run keeps waiting. The browser shows, at the gate, the rule, the sign-offs so far, the seats you may sign as and the clause that
stops you, and the server takes the same fields on `accept_plan` and `approve`. `add_document` gives a document as your statements, part by part.

**In a synthetic setup** a new setup's configuration names `user: synth-person` and `org: acme`, a tiered SOC and CSIRT company with
personas. `bun run synth reviews` makes one case each of the review-only loops `authorize-system`, `risk-decision` and `design-review`,
from synthetic package documents, each run to its decision gate; `bun run synth sign` (or `simulate_sign`, the browser's "Sign as
persona") makes a persona sign one, with the server stopped:

```bash
bun run synth reviews --config <synth>/config.yaml
bun run synth sign CASE-1 --persona persona-ao --option authorize-with-conditions \
  --condition "close F-7 by its plan of action's date" --expiry 2027-06-01T00:00:00.000Z --note "on the owner's plan" --config <synth>/config.yaml
```

A persona's sign-off is `simulated`, never counted, and a real workbench refuses to load a case that holds one. The org file, the merge,
the clauses, decision records, the fence and the verify lines are in [docs/seats.md](seats.md).
