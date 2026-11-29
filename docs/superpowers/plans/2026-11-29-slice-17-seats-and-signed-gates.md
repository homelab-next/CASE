# Seats and role-signed gates (slice 17) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A gate can name who signs it. An **org** file (orgs → units → teams → seats, persons holding seats over windows, and, in a synthetic setup only, personas playing seats) binds into each run. A gate's stage manifest names its **signers** (`seats`, `quorum`, `sod`), and the org may only strengthen them, so a tiered or a swarm SOC is a change of the org file. Each sign-off is a `gate.signed` entry in a seat's name. **Separation of duties** (`not-author`, `not-requester`, `not-same-team`) is computed from the case's own ledger when a person signs, and again by `verify`. A **decision gate** is a publish gate with `options`: the analyst drafts a **decision record** (options analysed, a recommendation, the package it rests on); the signers choose; code records the decision (`decision.recorded`) and publishes it with its signers. Personas may sign only in a synthetic setup, recorded `simulated`, never counted, never loadable into a real workbench. With no org file the workbench runs a one-person **small org** that is exactly today. Three review-only loops arrive in the synthetic overlay: #30 `authorize-system`, #31 `risk-decision` and #43 `design-review`, their inputs being documents given as the person's statements.

**Architecture:** One repository, the workbench 0.17.0, in `<repo>`, branch `slice-17-seats` off `main` (83e2b1f). **pivot needs no change**: no truth, catalogue or lake field is read or added; the pin stays `pivot#v0.4.1`. Three entry types are added (`org.bound`, `gate.signed`, `decision.recorded`), one actor kind (`persona`), one product kind (`decision-record`), one stage tool (`propose_options`), two optional stage manifest fields (`signers`, `decision`), one registry kind (`org`), one configuration key (`org`). None is written by today's setups.

**Tech Stack:** Bun 1.3.14, TypeScript 7 (strict), `bun test`, `bun:sqlite`. No new dependency.

**Inputs:** the roadmap (the owner's lake notes, section 4's P3 and section 6's slice 17) and `org.md` beside it (vocabulary, the SOC, CSIRT, GRC and small-org constructs, §5.1–5.2). They are not copied into the repository. The roles index `reference/nice/roles.yaml` supplies the seat kinds. Decisions the roadmap left open are the "Ruling:" lines in `slice-17-briefs/rulings.md`. The exact values and rules every task keeps are in `slice-17-briefs/global-constraints.md`. Each task's brief is `slice-17-briefs/task-N-brief.md`.

## Global Constraints

The full list, with every exact value, is `global-constraints.md`. Every task keeps all of it. In short:

- **Rules kept.** Only a person passes a gate in a real setup; the probe child's free-steps plan gate and its passed-over questions, by `{system, improve-probe}`, stay the only code exceptions and are not widened. Personas sign only in a synthetic setup, `simulated`, never counted, never loadable into a real workbench, and verify refuses a simulated sign-off anywhere else. One person may sign a separation-of-duties gate only by the org file's `single_signer_sod: true` (off by default), recorded `by_policy` on the sign-off. The person always overrules (rejects or stops). No model decides. Replay == live. Markings are floors. Synthetic never meets real. Public repositories hold synthetic names only.
- **Byte identity of today.** No org configured and no `signers`/`decision` on any stage: no new entry, no new payload field. Task 0 pins, before any change, the entry hashes and verify lines of a scripted sample run, an improve run and a synthetic source-health run.
- **Entries added:** `org.bound`, `gate.signed`, `decision.recorded`. **Optional fields added:** `gate.waiting.signers?`, `product.published.simulated?`, `case.created.requested_by?`, `BundleManifest.simulated?`; `Product` DR fields (kind `decision-record` only); stage manifest `signers?`, `decision?`.
- **Tests:** real RED first, then green; `state.skipped` is `[]`; tiny synthetic builds in temporary folders; no absolute durations; injected clocks.
- **Process:** no `pgrep`, `until` or `while … grep` wait loops; nothing left running; commits on `slice-17-seats`, `git add` by path, never pushed.

## How the hard questions are answered

**1. How a seat maps to the server's authenticated person.** The workbench has one identity per server: `config.user`, named by the server as `{kind: "human", id: config.user}` (`src/server/app.ts` `human()`); a request body that names an actor is refused, as now. An org lists **persons** by that id:

```ts
// src/core/org.ts — pure, browser-safe
export interface Org {
  id: string; title: string; version: number; synthetic: boolean;
  units: { id: string; title: string }[];
  teams: { id: string; unit: string | null; title: string }[];
  seats: { id: string; team: string; title: string; work_roles: string[]; acts_as: string[]; views: View[] }[];
  persons: { id: string; holds: { seat: string; from: string | null; to: string | null }[] }[];
  personas: { id: string; seat: string; plays: string | null }[];        // synthetic orgs only
  gates: { id: string; loop: string; stage: string; signers: Signers }[]; // strengthen-only rules
  policy: { single_signer_sod: boolean };
}
export type Signer = { person: string } | { persona: string };
export function seatsHeld(org: Org, who: Signer, at: string): Org["seats"];   // a person's holds whose window covers `at`; a persona's one seat
```
When the configuration names an org (`org: acme`), loading refuses it unless `config.user` is one of its persons and `config.role` is a view of a seat that person holds; the server does not start (Task 4). The signer names the seat they sign as (`seat` on `accept_plan`/`approve`); when omitted, it is the only seat they hold at that moment that the rule accepts, else the command is refused naming the candidates. A seat's authority is its `acts_as` list of **seat kinds**: the `seat` values of `reference/nice/roles.yaml` plus `requester` (which signs nothing). Each `acts_as` kind must be the roles index's seat of one of the seat's `work_roles` (NICE ids, checked against the NICE file), so `ao` with `OG-WRL-013` may act as `authorizing-official` and nothing else. **Views stay the permission model** (`mayRead`, `mayDo` unchanged): an org adds who may sign which gate, not who may read. With no org, the **small-org default** (`smallOrg(user)`) has one seat `me` acting as `*`, held by every human at every time: today's "any person passes" rule.

The workbench has no sign-in. A real org may list several persons (for teams and requesters); each signs only by running the workbench under a configuration that names them, so a real two-person gate is as strong as control of the configuration. The docs say so (Task 11).

**2. How a gate names its signers and quorum.** In its stage manifest, on a stage with `gate: plan` or `gate: publish`:

```yaml
# a stage (or an inline stage in a loop manifest)
gate: publish
signers: { seats: [authorizing-official], quorum: 1, sod: [not-author, not-requester] }
decision:
  variant: authorization
  options:
    - { id: authorize, title: Authorize, conditions: none, expiry: required }
    - { id: authorize-with-conditions, title: Authorize with conditions, conditions: required, expiry: required }
    - { id: deny, title: Deny, conditions: none, expiry: none }
```
The org may add a rule for a loop's stage (`gates: [{ id: board, loop: design-review, stage: decide, signers: { quorum: 2 } }]`). `effectiveRule(stage, org, loop, stageId)` merges them **strengthen-only**: seats are the org rule's when it names any (a subset of the stage's, when the stage names any), else the stage's; quorum is the larger; sod is the union in `SOD_CLAUSES` order. An org can never lower a quorum, drop a clause, widen the seats or change the options. A stage with neither has no rule: today's gate, nothing new written.

```ts
export interface Signers { seats: string[]; quorum: number; sod: SodClause[] }
export interface DecisionOption { id: string; title: string; conditions: "none" | "allowed" | "required"; expiry: "none" | "required" }
export interface EffectiveRule { gate: "plan" | "publish"; stage: string; seats: string[]; quorum: number; sod: SodClause[]; options: DecisionOption[] | null; from: { stage: boolean; org: string[] } }
export function effectiveRule(stage: { gate: "plan" | "publish" | "adopt" | null; signers?: Partial<Signers>; decision?: { variant: string; options: DecisionOption[] } }, org: Org | null, loop: string, stageId: string): EffectiveRule | null | { problem: string };
```
`Engine.start` computes every gated stage's rule against the bound loop and org; a problem (unknown seat kind, a plan gate whose quorum would exceed 1, any rule on the adopt gate) refuses the run with its sentence and writes nothing. When the run reaches the gate, `gate.waiting` carries `signers: EffectiveRule` (only when there is one). **Quorum** counts distinct signers (person or persona ids) by their latest `gate.signed` in this wait and, at a publish gate, on this draft hash; one person holding two qualifying seats counts once. A sign-off that does not complete the quorum is a commit of `gate.signed` alone; the one that completes it writes, in one commit, `gate.signed`, `gate.passed` (its actor the completing signer), `decision.recorded` for a decision gate, and the publish entries as `approve` writes them today. A plan gate with a rule is signed by one signer in the `plan.accepted` commit. Reject and stop stay the person's, as today.

**3. How separation of duties is checked against the case's own ledger.** One pure function serves the command and verify:

```ts
export const SOD_CLAUSES = ["not-author", "not-requester", "not-same-team"] as const;   // "not-system-owner" reserved, refused
export interface SodContext { requester: Signer; authors: { signer: Signer; at: string }[] }
export function sodFailures(org: Org, rule: EffectiveRule, signer: Signer, at: string, ctx: SodContext): { clause: SodClause; about: Signer }[];
// src/core/state/org.ts (fold-side, pure over entries)
export function sodContextOf(entries: readonly Entry[], uptoSeq: number): SodContext;
```
- **Requester**: `case.created.requested_by` when written (a person of the org; a persona in a synthetic org), else the actor of `case.created`.
- **Authors**: every person or persona who wrote, anywhere in the case before the sign-off, `plan.accepted`, `gate.signed` at a plan gate, `draft.revised` by a non-agent, `card.created` of a card made by a person (statements, documents), `finding.overruled`, `review.ruled`, `question.answered`, or `challenge.answered` by a person. An agent is never an author; the person who steered it is.
- `not-author`: the signer is no author. `not-requester`: the signer is not the requester. `not-same-team`: no team of a seat the signer holds now is a team the requester or any author held at the time of their entry.
The sign-off command refuses, before writing, with each failing clause and whom it is about (`not-author: synth-person accepted the plan at seq 14`). verify recomputes it from the ledger and the org blob that `org.bound` names, at each entry's `ts`, and says BROKEN on any difference. **By policy**: with `policy.single_signer_sod: true` (allowed only in an org of one person and no persona), a person's sign-off that fails only clauses is accepted and records `by_policy` as exactly those clauses; verify requires equality. A persona never signs by policy, and the policy never lowers a quorum.

**4. How a simulated persona acts, and how it is fenced to synthetic setups.** A persona is an actor, `{ kind: "persona", id, seat }`, listed by a **synthetic** org (`synthetic: true`), which loads only when `config.synthetic` is true (a `synth.json` beside the configuration; the CLI that opens the workbench validates it with `setupOf`). In this slice a persona acts only when the person makes it act: `simulate_sign { persona, draft_hash, option?, conditions?, expiry?, note }` (server) or `bun run synth sign CASE-N --persona ID --option X` (CLI). It is refused unless the configuration and the bound org are synthetic, the persona is the org's, and its seat qualifies and passes SoD. The entry is `gate.signed` with the persona as actor, `simulated: true` and `played_by: config.user`. When it completes a quorum, `gate.passed` and the publish entries carry the persona actor, and `product.published` and the bundle manifest carry `simulated: true` (the product's own hash was fixed before the gate, so the mark is on the publication). The fence holds in four places:
- *Command*: refused outside a synthetic configuration with a synthetic bound org.
- *Load*: `Workbench.loadCase` in a workbench opened with `synthetic: false` refuses a case holding an `org.bound` with `synthetic: true` or a `gate.signed` with `simulated: true`, before writing anything.
- *Verify*: a persona actor on any entry but `gate.signed`, `gate.passed`, `decision.recorded` and the publish commit's entries, a simulated sign-off whose bound org is not synthetic, or a persona the bound org does not list, is `seats: BROKEN`; `verifyGates` accepts a persona-passed gate only when its `gate.signed` completes a quorum under a synthetic `org.bound`.
- *Counting*: verify reports simulated sign-offs apart (`S simulated and not counted`); nothing in this slice sums them with real ones.

**5. How decision gates record options and a decision-record product.** A decision gate is a publish gate whose stage declares `decision.options`; no gate kind is added. The analyst's draft, made by an assemble stage with `product: decision-record`, is a product of kind `decision-record`:

```ts
// src/core/envelope.ts, added
export const DR_VARIANTS = ["authorization", "risk", "design"] as const;
export interface DrOption { id: string; title: string; analysis: string; cites: string[] }
export interface DrRisk { id: string; statement: string; likelihood: string; impact: "low" | "moderate" | "high"; cites: string[] }
// Product gains, for kind "decision-record" only:
//   options: DrOption[]; recommendation: string; package: { card: string; sha256: string }[]; authority_ref: string; risk?: DrRisk[]
```
The analyst states them with `propose_options { why, options, recommendation, risk?, cites }`; code fills `package` (each statement card the draft cites, with the sha256 of its canonical body) and `authority_ref` (the effective rule's seats, joined). `envelopeProblem` requires the option ids and order to equal the gate's, the recommendation to be one of them, and every cite to be a live card. The draft never holds the decision: `signed_by` stays a reserved product name. At the gate each signer names an option; code computes the decision with `decisionOf(rule, signoffs)` — the option `quorum` qualifying signers name, conditions the sorted deduplicated union of theirs (refused above 8), expiry the earliest of theirs, each checked against the option's `conditions`/`expiry` rule. Disagreeing signers leave the gate waiting. The completing commit writes `decision.recorded { stage, draft_hash, option, conditions, expiry, authority, signed_by }` before `product.published`. The bundle gains `decision-record.json` (the product, `decision`, `signed_by`) and `signoffs.json`; `product.md` gains a "Decision" section only for a DR. A deny is a decision and is published; a reject is a send-back. Slice 21's registers will read `decision.recorded`.

**6. How the improve loop's probe gate stays as it is.** `probeAcceptPlan` is unchanged: it accepts the free steps of a probe child's plan as `improve-probe` and writes no `gate.signed`, whatever rule the plan gate has; `gate.waiting` in a probe child still records the rule (so replay matches), and the seats check skips exactly a probe child's plan gate passed by `improve-probe`. A probe child never publishes, so a publish or decision gate never matters there. The adopt gate takes no signers (refused on a stage and in an org rule). An improve candidate changes a stage's tools, turns or effort only (`STAGE_ONLY` in `src/modules/loop-stage.ts`), so it can never change `signers` or `decision`; `org` is not a candidate kind. A probe child's run binds the same org as any run (the rule is recorded, never used to pass anything).

**7. The small-org default and byte identity.** No `org` key: no `org.bound`, `smallOrg(config.user)` in memory only. A gate with no stage signers: no rule, `gate.waiting` and `gate.passed` exactly as today, `approve` and `accept_plan` exactly as today (the new optional arguments are refused on such a gate with "this gate names no seats"). The sample's stages and loops name no signers. Task 0 pins three runs before any change; Task 12 runs them again. A stage that names signers in a small org records `gate.signed` with seat `me`; SoD clauses fail for the sole person, so such a gate needs an org file with the policy (the explicit setting the owner asked for) or a second signer.

**8. Review-only loops with documents as statements.** `add_document { name, version, text, marking? }` splits a document at its headings into parts of at most 4000 characters (at most 32 parts) and adds each as the person's statement (basis `told`, detail `document <name> <version> part <i> of <n>, sha256 <whole-text sha256>`), in one commit. The three loops ship in `synth/root/loops/`: frame → assemble (`product: decision-record`, tools `list_cards, read_card, propose_options, propose_narrative, propose_assessment, ask_person`) → checks → decide (publish gate, `signers`, `decision`). No plan, research, step or pivot. Their gates are the rulings'. The synthetic product schema admits the DR fields; the sample's does not change. `bun run synth reviews` makes one case per loop from three synthetic package documents in `synth/documents/` (outside the overlay, since every Markdown file in a root must be a manifest; build copies them to `<synth>/documents/`), each requested by a persona (`requested_by`), its documents added by the person.

**9. Seats for the SOC + CSIRT month, and tiered vs swarm.** The synthetic org `acme` (`synth/root/orgs/acme.yaml`) is built from the roles index's seats:

| team | seats (acts_as ← work_roles) | held by |
|---|---|---|
| `soc` | `soc-l1` (soc-analyst ← PD-WRL-001), `soc-l2` (soc-analyst ← PD-WRL-001, PD-WRL-003), `soc-l3` (soc-analyst, threat-analyst ← PD-WRL-003, PD-WRL-006), `shift-lead` (soc-analyst, security-manager ← PD-WRL-001, OG-WRL-014) | `synth-person` holds `soc-l2`; `persona-l1`, `persona-l3`, `persona-shift` |
| `csirt` | `ir-lead` (incident-commander ← PD-WRL-003), `forensics` (forensic-examiner ← PD-WRL-002) | `synth-person` holds `ir-lead`; `persona-forensics` |
| `cti` | `cti-analyst` (threat-analyst ← PD-WRL-006) | `persona-cti` |
| `grc` | `assessor` (assessor ← OG-WRL-012), `security-manager` (security-manager ← OG-WRL-014), `ao` (authorizing-official ← OG-WRL-013) | `synth-person` holds `assessor`; `persona-secmgr`, `persona-ao` |
| `arch` | `architect` (security-architect ← DD-WRL-001), `enterprise-architect` (enterprise-architect ← DD-WRL-002) | `persona-architect`, `persona-ea` |
| `exec` | `ciso` (leader ← OG-WRL-007) | `persona-ciso` |
| `business` | `system-owner` (requester) | `persona-sysowner` |

Gate rules: `design-review/decide` quorum 2 (the review board); `investigation/publish` seats `[soc-analyst]` (tiered: the author may sign). The swarm variant (`tests/fixtures/orgs/acme-swarm.yaml`, the same id) replaces the SOC tiers with pods (`pod-identity`, `pod-endpoint`: each seat soc-analyst) and its `investigation/publish` rule adds `sod: [not-author]` (a peer signs). The acceptance test runs the same investigation loop under each file: tiered passes on the person's own sign-off; swarm refuses it (`not-author`) and passes on a pod persona's. That is the roadmap's test, narrowed to gate signing: routing, escalation and claim/release need queues and handoffs (slices 18, 19). The SOC month's later gates are ready to be named: the triage note's publish gate (soc-analyst), the declaration gate (incident-commander, shift-lead after hours by window), the external-notice gate (counsel + leader, quorum 2, slice 23), the AR gate (security-manager + system owner, slice 19), the control assessment's publish gate (assessor, `not-same-team` against the system's team).

**10. How a future composite Hunt–Clear–Harden–Assess loop would use seats (not built).** A loop of four `runs: loop` stages, each a child case that binds the same org: **Hunt** (a threat-hunt child: threat-analyst signs its plan and its AS), **Clear** (a triage/IR child: soc-analyst disposes, incident-commander signs a declaration or a clear), **Harden** (an AR child: security-manager signs, the system owner accepts by `request`), **Assess** (a control-test child: assessor signs the CR with `not-author` and `not-same-team` against the Harden phase's authors, then an authorize-system DR if residual risk remains). Two things it needs that this slice leaves out: SoD across cases (a clause such as `not-author-of: [stage]` that reads the children's ledgers through `subloop.*`, as `verifyLinks` already does), and `request`/`spawn` handoffs (slice 19). Seats, rules, sign-offs and decision records as built here carry over unchanged.

**11. What stays out.** No sign-in or second identity per server. No recurring shifts (slice 20). No `not-system-owner` (slice 21). No multi-signer plan, scope or authority gates (slice 23). No persona behaviour, queue or orchestrator (slice 26). No routing rules, queues or escalation (slices 18, 19). No registers fed by decisions (slice 21). No scoring of DR tasks (no `decision` part field). No pivot change.

## What can run in parallel

Tasks in one wave touch disjoint files. A wave starts when the one before it is committed.

| Wave | Tasks |
|---|---|
| W1 | **Task 0** (goldens, tests only) ∥ **Task 1** (`src/core/org.ts`, pure) |
| W2 | **Task 2** (actor, entries, fold, DR types) ∥ **Task 4** (org loading, config, trusted kind, CLI synthetic check) ∥ **Task 5** (stage `signers`/`decision`, STAGE_PRODUCTS) |
| W3 | **Task 3** (DR envelope checks, `propose_options`, drafts) ∥ **Task 6** (engine: bind, rules on gates, sign-offs, decision, bundle) |
| W4 | **Task 7** (server commands and views, CLI run) ∥ **Task 8** (verify; the load fence) ∥ **Task 9** (documents as statements) |
| W5 | **Task 10** (synth: org, personas, review loops, documents, `reviews`, `sign`, build) ∥ **Task 11** (GUI and documents) |
| W6 | **Task 12** (acceptance, boundaries, 0.17.0) |

## File Structure

| File | Responsibility | Task |
|---|---|---|
| `tests/repo/today-golden.test.ts` (new), `tests/helpers/golden-runs.ts` (new) | Entry hashes and verify lines of three fixed-clock runs, recorded on 83e2b1f | 0 |
| `src/core/org.ts` (new), `tests/core/org.test.ts` (new) | Org shapes, `orgProblem`, `smallOrg`, `effectiveRule`, `seatsHeld`, `qualifies`, `sodFailures`, `decisionOf` | 1 |
| `src/core/types.ts` (Actor, Payloads, ENTRY_TYPES, Product DR fields), `src/core/envelope.ts` (DR types and constants only), `src/core/state/org.ts` (new), `src/core/state/apply.ts`, `src/core/state/types.ts` (OrgState), `src/core/state/shapes.ts`, `tests/core/state-org.test.ts` (new), `tests/core/types.test.ts` (added) | `persona` actor; three entries; the fold's `org` state (bound org, current wait's sign-offs, decisions); `sodContextOf` | 2 |
| `src/core/envelope.ts` (DR checks), `src/agents/tools/analysis.ts`, `src/agents/tools/index.ts`, `src/agents/draft.ts`, `src/pipeline/stages/assemble.ts`, tests | `envelopeProblem` for DR; `propose_options`; `buildProduct` for DR | 3 |
| `src/modules/org.ts` (new), `src/modules/config.ts`, `src/modules/registry-record.ts` (trusted kind), `src/cli/serve.ts`, `src/cli/run.ts`, `src/cli/cases.ts`, `src/pipeline/engine.ts` (EngineDeps type only: `org`, `synthetic`), tests | `loadOrg`; `config.org`, `config.synthetic`; `setupOf` called by the CLI | 4 |
| `src/pipeline/manifests.ts`, `src/pipeline/loops.ts` (inline stage schema, only if it has its own), `src/modules/loop-stage.ts` (test only), tests | Stage `signers`, `decision`; `STAGE_PRODUCTS` adds `decision-record`; pipeline checks | 5 |
| `src/pipeline/signoff.ts` (new), `src/pipeline/engine.ts`, `src/pipeline/plans.ts`, `src/pipeline/publish.ts`, `src/pipeline/next.ts` (only if the gate step needs the rule), tests | `org.bound` at start; rules on `gate.waiting`; `signPlan`, `signPublish`, `simulateSign`; quorum; decision; bundle files; `simulated` | 6 |
| `src/server/commands.ts`, `src/server/app.ts` (the `me` read, deps), `src/server/views.ts`, `src/cli/run.ts` (`--seat`, `--option`), tests | `accept_plan`/`approve` with a seat; `simulate_sign`; the `me` view shows org and seats; the case view shows the waiting rule | 7 |
| `src/core/verify.ts`, `src/cli/verify.ts`, `src/core/workbench.ts` (`synthetic` option, `loadCase` fence), tests | `verifySeats`, `seatLines`; `verifyGates` persona rule; the load fence | 8 |
| `src/pipeline/person.ts` (`addDocument`), `src/server/statement-commands.ts` (`add_document`), tests | Documents as statements | 9 |
| `src/synth/build.ts`, `src/synth/reviews.ts` (new), `src/synth/review-script.ts` (new), `src/cli/synth.ts`, `synth/root/orgs/acme.yaml`, `synth/root/loops/{authorize-system,risk-decision,design-review}.yaml`, `synth/root/stages/assemble-decision.yaml`, `synth/root/context/schemas/product.yaml`, `synth/root/case-types.yaml`, `synth/documents/*.md`, `reference/nice/roles.yaml` (three loops built), `tests/fixtures/orgs/acme-swarm.yaml`, tests | The synthetic org, review loops, packages, `synth reviews`, `synth sign` | 10 |
| `src/web/*` (gate panel, `describe.ts` for the new entries, product view for DR, actor display), `src/web/style.css`, `README.md`, `docs/seats.md` (new), `docs/synthetic-company.md`, `tests/repo/readme.test.ts`, web tests | Seats shown; sign at a gate; DR shown; docs | 11 |
| `tests/synth/seats.acceptance.test.ts` (new), `tests/server/boundaries.test.ts`, `package.json`, `src/core/casefile.ts` | End to end; boundaries; 0.17.0 | 12 |

## Review Focus

Inputs a person will meet, most likely first. Each has its test in the task named.

1. **Today's sample, an improve run and a slice 16 synthetic setup, after the upgrade.** Same entries, same hashes, same verify lines. *Task 0; Task 12 Step 4.*
2. **The sole person at an SoD gate in the small-org default.** Refused, naming `not-author` and the entry that made them an author, and saying an org file with `single_signer_sod: true` is the way. *Task 6 Step 3.*
3. **The same person with an org of one and the policy on.** Accepted; the sign-off and the DR record `by_policy: ["not-author", "not-requester"]`; verify agrees and counts it under "by policy". *Task 6 Step 3; Task 8 Step 1.*
4. **The policy set in an org with two persons, or with a persona.** The org does not load, with the sentence. *Task 1 Step 1; Task 4 Step 1.*
5. **A persona sign-off in a real setup** (the command, a hand-made ledger, a case file loaded into a real workbench). Refused, BROKEN, refused. *Task 7 Step 1; Task 8 Steps 1 and 3.*
6. **A quorum-2 design review where the two board personas choose different options.** The gate keeps waiting; when one changes, the decision is recorded with both. *Task 6 Step 3.*
7. **An org rule that tries to lower a quorum, drop a clause or widen the seats.** Refused when the run starts, with the sentence, nothing written. *Task 1 Step 1; Task 6 Step 1.*
8. **A new draft at a decision gate after one board member signed.** The earlier sign-off no longer counts; the count starts again. *Task 6 Step 3.*
9. **A probe child of a loop whose plan gate names signers.** `improve-probe` accepts the free steps with no `gate.signed`; verify's seats and gates lines stay ok. *Task 6 Step 3; Task 12 Step 2.*
10. **`authorize-with-conditions` signed with no condition, or `deny` with an expiry.** Refused with the option's rule. *Task 1 Step 1; Task 6 Step 3.*
11. **An analyst's DR whose options are not the gate's, or whose recommendation is none of them.** The draft is refused with the sentence. *Task 3 Step 1.*
12. **Tiered vs swarm by swapping the org file.** The same loop's publish gate passes on the author's sign-off under tiered and needs a peer under swarm. *Task 12 Step 1.*
13. **A config whose user is not in the org, or whose role is not a view the user holds.** The server does not start. *Task 4 Step 1.*

---

### Task 0: Goldens before any change

**Wave W1** (beside Task 1). Brief: `task-0-brief.md`.

**Files:** Create `tests/helpers/golden-runs.ts`, `tests/repo/today-golden.test.ts`.

- [ ] **Step 1:** On unmodified 83e2b1f, with the existing fixture helpers and an injected clock, drive three runs to their end: (a) the sample investigation on the scripted model, through plan and publish gates; (b) an improve run with one candidate and one repeat; (c) a TINY synthetic source-health case seeded and published. For each, record the canonical list of `[seq, type, hash]`, the head hash, and the exact `verify` lines, as literals. They pass on 83e2b1f: this is a guard, not a RED. **Step 2:** full run, typecheck. **Step 3: commit alone** `test: pin today's runs, entries and verify lines before seats`.

### Task 1: The org model, pure

**Wave W1** (beside Task 0). Brief: `task-1-brief.md`.

**Files:** Create `src/core/org.ts`, `tests/core/org.test.ts`.

**Interfaces (Produces):** plan §1–§5's types and `orgProblem(body, ctx: { synthetic: boolean; seatKinds: ReadonlySet<string>; roleSeat: ReadonlyMap<string, string> }): string | null`, `smallOrg(user)`, `effectiveRule`, `seatsHeld`, `qualifies(org, rule, signer, seat, at): string | null`, `sodFailures`, `decisionOf(rule, signoffs: SignOff[]): Decision | null | { problem: string }`, `signoffProblem(option, conditions, expiry, at): string | null`. Browser-safe: no runtime import from outside `src/core`.

- [ ] **Step 1: failing tests.** `orgProblem` refuses: an unknown seat kind in `acts_as`; an `acts_as` kind no work role justifies; a NICE id not in the file; `*` in an org file; a persona in a real org; a synthetic org when `synthetic` is false; `single_signer_sod` with two persons or a persona; duplicate ids; a hold naming no seat; two rules for one loop and stage; an id breaking the pattern; each limit + 1. `effectiveRule`: union of sod, max quorum, org seats ⊂ stage seats accepted and ⊄ refused, org rule on an ungated stage gives null, adopt refused, plan quorum 2 refused, `not-system-owner` refused. `sodFailures` for each clause over hand-built contexts (author, requester, same team at the author's time but not now). `decisionOf`: quorum 1 and 2, disagreement → null, conditions union sorted and deduplicated, nine conditions refused, earliest expiry, `required`/`none` rules. `smallOrg` lets any human sign anything.
- [ ] **Step 2: FAIL, implement, PASS. Step 3:** full run, typecheck. **Step 4: commit** `feat(core): the org model: seats, signers, separation of duties and decisions, in pure code`.

### Task 2: The persona actor, three entries, the fold

**Wave W2** (beside Tasks 4 and 5). Consumes Task 1. Brief: `task-2-brief.md`.

**Files:** Modify `src/core/types.ts` (Actor `persona`; `isActor`; `Payloads` for `org.bound`, `gate.signed`, `decision.recorded`; optional `gate.waiting.signers`, `product.published.simulated`, `case.created.requested_by`; `ENTRY_TYPES`; `Product` DR fields typed from envelope), `src/core/envelope.ts` (DR types and constants only: `DR_VARIANTS`, `DrOption`, `DrRisk`, `PackageItem`; `PRODUCT_KINDS` adds `decision-record`; no check yet), `src/core/state/apply.ts`, `src/core/state/types.ts` (`CaseState.org: OrgState`), `src/core/state/shapes.ts`. Create `src/core/state/org.ts`. Test `tests/core/state-org.test.ts`, added cases in `tests/core/types.test.ts`.

```ts
export interface OrgState {
  bound: { org: string; version: number; hash: string; blob: BlobRef; synthetic: boolean; seq: number } | null;   // null: the small-org default
  wait: { gate: "plan" | "publish"; stage: string; rule: EffectiveRule; seq: number; signoffs: SignOffState[] } | null;
  decisions: { seq: number; stage: string; draft_hash: string; option: string; simulated: boolean }[];
  requested_by: Signer | null;
}
```
The fold reads `gate.waiting.signers` into `wait`, appends `gate.signed` (latest per signer replaces), clears `wait` on `gate.passed`, a new `gate.waiting`, `draft.revised` (publish) or `run.finished`. A malformed new entry is skipped like any other. `sodContextOf(entries, seq)` lives here.

- [ ] **Step 1: failing tests.** A persona actor with an extra key is not an actor. Each new payload shape accepted and its malformed forms skipped. The fold of Task 0's three ledgers is deep-equal to before plus `org` at its empty value (and `skipped` `[]`). A sequence of sign-offs folds to the latest per signer; a new draft clears it. `sodContextOf` over a fixture ledger lists the plan acceptor, a statement's maker and a person's ruling, and no agent.
- [ ] **Step 2: FAIL, implement, PASS. Step 3:** full run, typecheck; Task 0's goldens pass. **Step 4: commit** `feat(core): personas as actors, sign-offs, decisions and the bound org in the ledger`.

### Task 3: The decision record and `propose_options`

**Wave W3** (beside Task 6). Consumes Tasks 2 and 5. Brief: `task-3-brief.md`.

**Files:** Modify `src/core/envelope.ts` (`envelopeProblem` for kind `decision-record`), `src/agents/tools/analysis.ts`, `src/agents/tools/index.ts` (`STAGE_TOOLS` gains `propose_options`), `src/agents/draft.ts` (`DraftWork` holds the options; `buildProduct` for DR: `package` from cited statement cards, `authority_ref` from the stage's rule), `src/pipeline/stages/assemble.ts` (reads `stage.product === "decision-record"` and the stage's `decision.options` by the loop's decide stage; tells the analyst the options to analyse). Test `tests/core/envelope.test.ts`, `tests/agents/tools-analysis.test.ts`, `tests/agents/draft.test.ts`, `tests/pipeline/stages-analysis.test.ts` (added cases).

- [ ] **Step 1: failing tests.** A DR with options not equal (ids or order) to the gate's, a recommendation not among them, an empty package, a package card that is not a statement, 33 risks, `signed_by` or `decision` on the product: each refused with its sentence. `propose_options` refused in a non-DR stage; refused with a dead cite; latest call wins. `buildProduct` puts each cited statement card with the sha256 of its canonical body; an assessment draft and a CR draft keep their hashes (Task 0 and slice 16 tests unchanged).
- [ ] **Step 2: FAIL, implement, PASS. Step 3:** full run, typecheck. **Step 4: commit** `feat(agents): a decision record's options, recommendation and package, drafted by the analyst; never the decision`.

### Task 4: Loading the org

**Wave W2** (beside Tasks 2 and 5). Consumes Task 1. Brief: `task-4-brief.md`.

**Files:** Create `src/modules/org.ts`. Modify `src/modules/config.ts` (`org` key; `Config.org`, `Config.synthetic`), `src/modules/registry-record.ts` (`org` trusted-only), `src/pipeline/engine.ts` (the `EngineDeps` type only: `org?: { org: Org; bytes: string; hash: string } | null`, `synthetic?: boolean`), `src/cli/serve.ts`, `src/cli/run.ts`, `src/cli/cases.ts` (call `setupOf` when `config.synthetic`; load the org; refuse to start on its problem), `src/cli/compose.ts` (passes the loaded org into deps, if deps are built there). Test `tests/modules/org.test.ts` (new), `tests/modules/config.test.ts`, `tests/cli/serve.test.ts` (added cases).

`loadOrg(registry, config): { org: Org; bytes: string; hash: string } | null | { problem: string }`: null when `config.org` is null; the problem when the id names no org manifest, the manifest is in an untrusted root, `orgProblem` refuses it, `config.user` is not a person, or `config.role` is not a view of a seat the user holds. `bytes` is `canonical(org)`; `hash` its sha256. Seat kinds and `roleSeat` come from `src/reference/roles.ts` (the index loader, read once).

- [ ] **Step 1: failing tests.** Each refusal sentence. A synthetic org with `config.synthetic` false refused; with a `synth.json` beside a temporary configuration, accepted. An org manifest in an untrusted root refused by the registry. `serve` with a bad org exits with the sentence and leaves nothing open. A configuration with no `org` key loads to the same `Config` as today plus `org: null, synthetic: false`.
- [ ] **Step 2: FAIL, implement, PASS. Step 3:** full run, typecheck. **Step 4: commit** `feat(modules): an org file, named by the configuration, from a trusted root`.

### Task 5: Stage `signers` and `decision`

**Wave W2** (beside Tasks 2 and 4). Consumes Task 1. Brief: `task-5-brief.md`.

**Files:** Modify `src/pipeline/manifests.ts` (STAGE_SCHEMA `signers`, `decision` (`{ variant, options }`, variant one of `DR_VARIANTS`); `StageManifest.signers?`, `decision?`, each set only when written; `STAGE_PRODUCTS` adds `decision-record`; `pipelineProblem`: a `decision` only with `gate: publish`, and a loop with a decision gate has an assemble stage with `product: decision-record` and the reverse), `src/pipeline/loops.ts` (the inline-stage schema, if it is separate). Test `tests/pipeline/manifests.test.ts`, `tests/pipeline/loops.test.ts`, `tests/modules/loop-import.test.ts` or the candidate tests (a candidate that changes `signers` is refused by `STAGE_ONLY`).

- [ ] **Step 1: failing tests.** `signers` on a gate-less stage, on adopt, with an unknown clause or `not-system-owner`, quorum 0 or 6; `decision` on a plan gate; two options with one id; one option; a decision gate without a DR assemble, and the reverse: each refused with its sentence. The sample's stage manifests and loop locks keep their hashes. An improve candidate changing `signers` is refused.
- [ ] **Step 2: FAIL, implement, PASS. Step 3:** full run, typecheck. **Step 4: commit** `feat(pipeline): a gate names its signers and a decision gate its options`.

### Task 6: Sign-offs at the gates

**Wave W3** (beside Task 3). Consumes Tasks 1, 2, 4 and 5. Brief: `task-6-brief.md`.

**Files:** Create `src/pipeline/signoff.ts`. Modify `src/pipeline/engine.ts` (`start`: `org.bound` in the start commit after `memory.bound`, rules checked; the gate step writes `gate.waiting.signers`; `acceptPlan`, `approve` take `seat?`, `option?`, `conditions?`, `expiry?`, `note?`; `simulateSign`), `src/pipeline/plans.ts` (`acceptPlan` with a rule writes `gate.signed` in its commit; `probeAcceptPlan` unchanged), `src/pipeline/publish.ts` (`approve` with a rule: sign, and on quorum publish with `decision.recorded`, `signoffs.json`, `decision-record.json`, the DR's "Decision" section, `simulated`). Test `tests/pipeline/signoff.test.ts` (new), `tests/pipeline/publish.test.ts`, `tests/pipeline/plans.test.ts`, `tests/pipeline/engine.test.ts`, `tests/pipeline/improve-probe.test.ts` (added cases).

```ts
// src/pipeline/signoff.ts
export class SignRefused extends Refused {}
export function ruleAtGate(state: Readonly<CaseState>): EffectiveRule | null;
export function signerOf(actor: Actor): Signer | null;                 // human → person, persona → persona, else null
export function checkSignoff(session: CaseSession, org: Org, actor: Actor, input: SignInput): { seat: string; by_policy: SodClause[] } ;   // throws SignRefused
export function quorumAfter(state: Readonly<CaseState>, added: SignOffState): { complete: boolean; decision: Decision | null };
```
- [ ] **Step 1: failing tests (bind).** A run with an org writes `org.bound` with the canonical bytes as a blob and the right hash; with none writes nothing new (Task 0's golden). A rule problem refuses the start and writes nothing.
- [ ] **Step 2: FAIL, implement, PASS.**
- [ ] **Step 3: failing tests (sign).** Review Focus 2, 3, 6, 8, 9, 10. A quorum-1 publish gate passes on one qualifying sign-off in one commit, and the DR's bundle holds `decision-record.json` with the decision and signers. A non-qualifying seat is refused. A held window that ended before the sign-off is refused. A persona sign-off is refused when `deps.synthetic` is false or the org is not synthetic, and otherwise writes `simulated: true` and `played_by`, and the publication `simulated: true`. A gate with no rule refuses `seat`/`option`. A reject at a signed gate works as today. Replay of the case's entries folds to the live state at every seq.
- [ ] **Step 4: FAIL, implement, PASS. Step 5:** full run, typecheck; Task 0's goldens pass. **Step 6: commit** `feat(pipeline): gates signed by seat, quorum and separation of duties; decisions recorded by code`.

### Task 7: Commands, views and the CLI

**Wave W4** (beside Tasks 8 and 9). Consumes Task 6. Brief: `task-7-brief.md`.

**Files:** Modify `src/server/commands.ts` (`accept_plan`, `approve` take `seat`, `option`, `conditions`, `expiry`, `note`: an `approve` that does not complete the quorum records the sign-off and the run keeps waiting, so no separate sign command is added; `simulate_sign`), `src/server/app.ts` (deps carry the org and `synthetic`; the `me` read adds `org: { id, title, synthetic } | null` and `seats` held now), `src/server/views.ts` (the case view's waiting gate shows its rule, the sign-offs so far, the seats the person may sign as, and the clauses that stop them), `src/cli/run.ts` (`approve` and `accept-plan` take `--seat`, `--option`, `--condition` (repeated), `--expiry`, `--note`). Test `tests/server/commands.test.ts`, `tests/server/plan-commands.test.ts`, `tests/server/reads.test.ts`, `tests/cli/run.test.ts` (added cases).

- [ ] **Step 1: failing tests.** A body naming an actor is refused. `simulate_sign` in a server whose configuration is not synthetic: 403-style refusal with the sentence; with a synthetic one and an org persona: accepted. The `me` read in the small-org default is today's plus `org: null, seats: ["me"]`. The case view lists the waiting rule and the reasons. The CLI's `approve --option deny` signs a decision gate.
- [ ] **Step 2: FAIL, implement, PASS. Step 3:** full run, typecheck. **Step 4: commit** `feat(server): sign a gate as a seat; personas sign only in a synthetic setup`.

### Task 8: verify and the load fence

**Wave W4** (beside Tasks 7 and 9). Consumes Tasks 2 and 6. Brief: `task-8-brief.md`.

**Files:** Modify `src/core/verify.ts` (`verifySeats(caseDir): SeatsReport`, `seatLines`; `verifyGates` accepts a persona-passed gate only as plan §4 says), `src/cli/verify.ts`, `src/core/workbench.ts` (`Workbench.open(..., { synthetic?: boolean })`; `loadCase` refuses a synthetic case in a workbench that is not), the callers of `Workbench.open` in `src/cli/*` and `src/synth/*` pass `config.synthetic`. Test `tests/core/verify.test.ts`, `tests/cli/verify.test.ts`, `tests/core/workbench.test.ts` or `tests/server/cases.test.ts` (added cases).

`verifySeats` reads the ledger and the org blob alone. For each `gate.waiting` with `signers`: every `gate.signed` up to its `gate.passed` qualifies at its `ts` (seat held, kind accepted), its SoD recomputed equals none or its `by_policy` under the policy, simulated iff a persona actor and only under a synthetic `org.bound`; `gate.passed` is in the commit of the sign-off that completes the quorum and nowhere else; `decision.recorded` is canonical-equal to `decisionOf`; `product.published.simulated` and the bundle's are present iff a counted sign-off was simulated. A `gate.signed` with no rule waiting, a persona actor elsewhere, a persona not in the org, an org blob whose hash differs: BROKEN. A probe child's plan gate passed by `improve-probe` is skipped. A case with none of these prints nothing.

- [ ] **Step 1: failing tests.** Each BROKEN reason on a hand-edited copy of a signed case. Task 0's three cases print exactly their pinned lines. A by-policy case counts it. A simulated case says `S simulated and not counted`.
- [ ] **Step 2: FAIL, implement, PASS.**
- [ ] **Step 3: failing tests (load).** A case file of a synthetic case (simulated sign-off) loaded into a workbench with `synthetic: false` is refused with the sentence and nothing is written; into a synthetic workbench it loads. A case with no simulated mark loads as today.
- [ ] **Step 4: FAIL, implement, PASS. Step 5:** full run, typecheck. **Step 6: commit** `feat(verify): seats, separation of duties, quorum and decisions recomputed; simulated cases never load into a real workbench`.

### Task 9: Documents as statements

**Wave W4** (beside Tasks 7 and 8). Consumes nothing new beyond main. Brief: `task-9-brief.md`.

**Files:** Modify `src/pipeline/person.ts` (`addDocument`, `splitDocument`), `src/server/statement-commands.ts` (`add_document`). Test `tests/pipeline/person.test.ts`, `tests/server/statement-commands.test.ts` (added cases).

`splitDocument(text)` splits at Markdown headings, then at paragraph breaks, so no part exceeds 4000 characters; more than 32 parts is refused. `addDocument` writes every part's card in one commit, each passing `checkStatement`, basis `told`, the detail as the constraints give; secrets redacted first (as statements are).

- [ ] **Step 1: failing tests.** A 9000-character document with three headings gives the expected parts and details; the sha256 is of the whole text; a 33-part document refused; a non-person actor refused; a marking lower than the case refused. **Step 2: FAIL, implement, PASS. Step 3:** full run, typecheck. **Step 4: commit** `feat(person): a document given as the person's statements, part by part`.

### Task 10: The synthetic org, personas and review loops

**Wave W5** (beside Task 11). Consumes Tasks 3–9. Brief: `task-10-brief.md`.

**Files:** Create `synth/root/orgs/acme.yaml`, `synth/root/loops/authorize-system.yaml`, `risk-decision.yaml`, `design-review.yaml`, `synth/root/stages/assemble-decision.yaml`, `synth/documents/authorize-system.md`, `risk-decision.md`, `design-review.md` (outside the overlay: a Markdown file in a root must be a manifest), `src/synth/reviews.ts`, `src/synth/review-script.ts`, `tests/fixtures/orgs/acme-swarm.yaml`. Modify `synth/root/context/schemas/product.yaml` (admits the DR fields), `synth/root/case-types.yaml` (three types), `src/synth/build.ts` (configuration `user: synth-person`, `org: acme`; `synth/documents/` copied to `<synth>/documents/`, outside the root; build check of case types still passes), `src/cli/synth.ts` (forms `reviews` and `sign`), `reference/nice/roles.yaml` (the three loops `built`, no slice). Test `tests/synth/build.test.ts`, `tests/synth/reviews.test.ts` (new), `tests/cli/synth.test.ts`, `tests/reference/roles.test.ts` (added cases).

- The packages are synthetic (`acme.example`, documentation ranges): an ATO package for a synthetic system with residual risks stated, a risk-exception request, a design document with seeded flaws. Each holds nothing a truth would; no part is set.
- `synth reviews` makes one case per loop (titles `[synthetic] …`), each `requested_by: { persona: "persona-sysowner" }`, and adds its package with `addDocument` as `synth-person`.
- `synth sign CASE-N --persona ID [--option X] [--condition TEXT]… [--expiry ISO] [--note TEXT]` calls `simulateSign`.
- `review-script.ts` writes scripted turns for the three loops' agent stages from the package alone (frame; assemble with `propose_options` and one finding that cites the package; publish's title and note), for the tests and for a `--scripted` setup.

- [ ] **Step 1: failing tests.** A new TINY setup's configuration names `synth-person` and `acme`, and the org loads. `synth reviews` makes three cases with their documents and requesters. On the scripted model, authorize-system runs to its decision gate; `synth-person` is refused (`not-author`); `synth sign … --persona persona-ao --option authorize-with-conditions --condition "…" --expiry …` publishes a simulated DR. design-review needs both board personas. A slice 16 setup (no `org` key) behaves as before. `bun run roles coverage` lists the three loops as built.
- [ ] **Step 2: FAIL, implement, PASS. Step 3:** full run, typecheck. **Step 4: commit** `feat(synth): a tiered SOC and CSIRT org with personas, and three review-only decision loops`.

### Task 11: GUI and documents

**Wave W5** (beside Task 10). Consumes Tasks 6–9. Brief: `task-11-brief.md`.

**Files:** `src/web/describe.ts` (the three entries, the persona actor), the gate panel (wherever approve and accept plan are drawn: rule, sign-offs, seat picker, options, conditions, expiry, the clauses that stop the person, and in a synthetic setup a "Sign as persona" control), the product view (a DR: options, recommendation, package, decision and signers once published, `simulated` badge), the top bar (`org`, seats), `src/web/style.css`, `README.md` (seats, org file, the policy, the synthetic fence, the review loops, "no sign-in"), `docs/seats.md` (new: the org file format, the merge rule, SoD definitions, decision gates, verify lines, the composite loop note), `docs/synthetic-company.md`, `tests/repo/readme.test.ts`, the web tests that cover these panels.

- [ ] **Step 1: failing tests** (the web tests' DOM harness): a waiting rule shows its seats and quorum; a refused person sees the clause; a published DR shows its decision and signers; a simulated sign-off shows the badge. README names `org:`, `single_signer_sod`, `simulate_sign` and the three loops. **Step 2: FAIL, implement, PASS. Step 3:** full run with `WORKBENCH_REQUIRE_BROWSER=1`, typecheck. **Step 4: commit** `feat(web): seats, sign-offs and decision records shown; docs`.

### Task 12: Acceptance, boundaries, 0.17.0

**Wave W6.** Consumes everything. Brief: `task-12-brief.md`.

**Files:** Create `tests/synth/seats.acceptance.test.ts`. Modify `tests/server/boundaries.test.ts`, `package.json` (0.17.0), `src/core/casefile.ts` (`WORKBENCH_VERSION`), `tests/repo/pivot-seam.test.ts` only if it pins the workbench version.

- [ ] **Step 1: failing tests (tiered vs swarm).** A TINY setup, scripted, org `acme` tiered: an investigation case's publish gate passes on `synth-person`'s sign-off as `soc-l2`. Copy `tests/fixtures/orgs/acme-swarm.yaml` over `root/orgs/acme.yaml` and nothing else; a new case: `synth-person` refused `not-author`; `persona-pod-2` passes it, simulated. Loops' bytes unchanged between the two.
- [ ] **Step 2: failing tests (the fences).** The simulated case's file is refused by a real workbench; `verify` on it says `seats: ok, … 1 simulated and not counted`; a copy with the org's `synthetic` flipped in the blob is BROKEN. A probe child of a loop with a signed plan gate: no `gate.signed`, verify gates and seats ok. A one-person real org with the policy: authorize-system published by policy. No file under `src/pipeline`, `src/agents`, `src/server`, `src/core` or `src/web` imports `src/synth`; no code path but `signoff.ts` writes `gate.signed` or `decision.recorded` (a source scan).
- [ ] **Step 3: version.** 0.17.0 in both places. **Step 4:** Task 0's goldens pass; slice 14, 15 and 16 acceptance tests pass unchanged. **Step 5:** full run, typecheck. **Step 6: commit** `test: slice 17 acceptance: seats, quorum, separation of duties, decisions and the synthetic fence; 0.17.0`.
