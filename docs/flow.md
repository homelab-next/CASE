# The `flow` block of a loop

A loop may declare a `flow` block. It bounds the work the loop may send backwards (a stage's `on_fail` or a challenge stage's route-back), sets a token budget for a run, names where a challenge sends a failed check, chooses how the senior analyst's pack is made, and lists the personas, skills and stages the loop may use. A loop with no `flow` keeps its constant: every edge is capped at 3 send-backs (`FLOW_EDGE_CONSTANT`), and nothing else changes.

The rules live in one module, `src/core/flow.ts`. The loop parser, the next-step decision, `verify` and the improve loop's save check all judge a flow by those functions, so a rule that holds live holds in the ledger. Every typed value is compared exactly: no coercion, no case folding, no trimming. Each refusal is a sentence.

## Shape

```yaml
flow:
  caps:
    replans: 2
    senior_data_requests: 1
    adversarial_routebacks: 3
    total_backedges: 6
    parallel_analysts: 2
    token_budget: 600000
    soft_budget_fraction: 0.8
  routes_back:
    evidence: research
    reasoning: plan
  pack: digest
  personas: [analyst, osint-analyst]
  skills: [writing-guide, sat-ach]
  optional: [checks]
  research: planned
```

Any other key under `flow` is refused: `the loop's flow names "x", which is no part of a flow (caps, routes_back, pack, personas, skills, optional, checks, lessons, sections, research, drafting, empty_lookups, revisions, audit, section_caps, review_calls)`. A key written twice is refused too, even where YAML would keep the last one silently.

## Caps

`flow.caps` takes the names `replans`, `loose_ends_passes`, `loose_ends_per_pass`, `senior_data_requests`, `adversarial_routebacks`, `total_backedges`, `parallel_analysts`, `token_budget`, `soft_budget_fraction`, `plan_subgoals` and `planned_lookups` (the last two only with [planned research](#planned-research-flowresearch)). Each integer cap is a whole number, 0 or more.

- **Ceilings.** The person sets the ceiling of each integer cap in the configuration, `loops.flow_ceiling`. The defaults are `replans` 3, `loose_ends_passes` 2, `loose_ends_per_pass` 3, `senior_data_requests` 2, `adversarial_routebacks` 3, `total_backedges` 8, `parallel_analysts` 3, `token_budget` 2000000, `plan_subgoals` 8 and `planned_lookups` 100. A loop cap above its ceiling is refused: `the loop's flow.caps.<name> is N, over the ceiling of M (loops.flow_ceiling)`.
- **Groups.** Each back-edge counts against one group, and a group's cap is bounded by the constant 3 (a manifest cap can only be lower):

| Group | Edge |
| --- | --- |
| `replans` | research to plan (a glean send-back, or a blocked sub-goal, see below) |
| `loose_ends_passes` | loose-ends to plan |
| `senior_data_requests` | assemble to research |
| `adversarial_routebacks` | challenge to research or assemble |

  An edge outside these groups counts only against `total_backedges`. `total_backedges` binds all of them together. It may not be below the largest single group cap (`... below its largest single cap`), nor above the sum of the other caps (`... above the sum of the other caps (N): it could never bind`).
- **`parallel_analysts`** limits the analysts running at once in research. It can only lower `research.parallel`.
- **`token_budget`** is set on the run when it starts, as the run's budget in tokens (`budget.set`), unless the run already has one. It is the per-run budget that a case's budget is measured against.
- **`soft_budget_fraction`** must be above 0 and at most 1. It is checked for range only; no code in this version acts on it.
- **`loose_ends_per_pass`** is checked against its ceiling only in this version.

Caps are counted from the ledger. Each send-back is a `stage.sent_back` entry, counted since the run's `run.started`. A person's resume can set the count aside, and the counts never come from a number an entry carries.

When a send-back would pass a cap, the run pauses before it is made: `<stage> has sent work back to <stage>: the cap on <group> is N and M are used`. The total reads `the cap on total_backedges is N and M are used`. `verify` reports a send-back that passed a cap with `the send-back <edge> is the Nth on <group>, and the loop this run bound caps it at N`.

## Progress rule

A second send-back along the same edge is paused when nothing new was made since the last one on that edge: no card and no draft. The run records the card and draft counts at each send-back. The pause reads `<stage> has sent work back to <stage> again with no new card and no new draft since the last time (edge <edge>)`.

## Route-backs by challenge class

`flow.routes_back` names where a challenge stage sends a finding by its class: `evidence`, `reasoning`, `bias` or `fallacy`. Each target must be a stage of the loop (`... names "x", which is not a stage of this loop`). Each target edge is counted like any other challenge edge (see the table above).

The `evidence` target must name a research-role stage (`... which is not a research stage: an evidence challenge asks research a question`); an evidence route-back never goes to plan. The engine writes `research.requested` from each blocking evidence challenge, quoting its text as data between « and » (line breaks and control or format characters become spaces, and the text is capped at 600 characters). Each challenge class is one of `evidence`, `reasoning`, `bias` or `fallacy`. `evidence` and `reasoning` block on their own; `bias` and `fallacy` block only with a `finding` and a `quote` that is a substring of that finding's claim, matched exactly, and are otherwise recorded as `consider`. The `cti-rollup-4` loop (`synth/layouts/stack/loops/cti-rollup-4.yaml`) is the example. A person's resume sets the route-back counters aside, as it does the caps; the token budget still binds.

## Opt-in checks (`flow.checks`)

`flow.checks` lists check ids, each once, that the loop's checks stage runs besides every other check. Each must be an opt-in check of the root (`... names "x", which is no opt-in check here`), and a loop that lists checks needs a checks stage. The sample root ships six opt-in checks, and a loop that does not list them never runs them:

| Id | What code reports |
| --- | --- |
| `bluf` | The first sentence of `summary` holds at least half the claim words of the headline finding. |
| `banned-phrases` | A phrase from the list is used as whole words (ASCII case folded). |
| `section-lengths` | A text section is over its length cap. |
| `hypothesis-comparison` | Each hypothesis of the accepted plan is compared. |
| `ach` | The matrix supports the verdicts. |
| `read-before-cite` | A cited card was not read. |

The BLUF rule, the banned-phrase list and the section caps are SAMPLE content, for the owner to replace. There is no passive-voice check yet. The last three checks take their facts from `src/core/senior.ts`, which `verify` recomputes. The sample's assemble guidance tells the analyst to read each card it cites that is not in its context in full, where the loop lists `read-before-cite`.

## Named sections (`flow.sections`)

`flow.sections` names the product's `required` and `optional` sections. The rules and refusal sentences are in [docs/cti-flow.md](cti-flow.md#named-sections-cti-rollup-5).

## Pack

`flow.pack` is `digest` or `full`. `digest` gives the senior analyst one code-made line per live card, with no model call: its id, its source, its row count, its coverage, the types of the values it holds, how it was derived and the sub-goals and hypotheses it bears on (each line is shorter than 300 characters). The full text goes only to the cards the previous draft cited and the cards bearing on an open hypothesis. The model reads any other card with `read_card`. Cards are ordered by priority, not recency. `digest` needs an assemble stage (`the loop's flow.pack is digest, and the loop has no assemble stage`).

## Personas, skills and optional stages

- `flow.personas` and `flow.skills` list the ids the loop may use. Each id must exist in the registry (`names "x", which is no persona here`), and a list may not name an id twice. The planner's `needs` may name only ids from these lists.
- The improve loop may add a persona or a skill to a flow only if `loops.flow_allow` in the configuration lists it (`a candidate may add only a persona the configuration allows (loops.flow_allow.personas)`).
- `flow.optional` lists stages that may be skipped. The entry stage cannot be listed (`... the entry stage, which cannot be skipped`), and each id must be a stage of the loop.

## Improve loop's save check

`flowSaveProblem` decides whether a candidate flow may be saved over its base. A candidate may lower or keep a cap, never raise one, and may not drop a cap (dropping it lifts it to the ceiling). It may narrow the persona and skill lists and add only what `loops.flow_allow` lists. Its `routes_back`, `pack`, `optional`, `checks`, `lessons`, `sections`, `research`, `drafting`, `empty_lookups`, `revisions`, `audit`, `section_caps` and `review_calls` must stay as they were. A candidate may not add a flow to a loop that has none, nor remove the flow of a loop that caps its work.

## Providers: max_concurrent

A model manifest may set `max_concurrent`, a whole number of at least 1, under exactly that key. It limits the requests in flight to that provider in this process, across every case the process runs. A call that throws frees its slot. A key spelt another way (padded or in another case) is refused, not read as the setting.

## Hypotheses and needs (plan)

A loop with a flow lets the planner state its hypotheses and name what it needs.

- A plan states at most 6 hypotheses, `H1` to `H6`, each exactly as spelt, once each. Each has a `statement` and `would_confirm` and `would_refute` (text, at most 200 characters each), and at most 6 `assumptions` of at most 200 characters.
- A sub-goal's `tests` names hypothesis ids the plan states, each at most once. `hypotheses` and `needs` belong to the plan, not a sub-goal (`sub-goal ... holds "needs", which belongs to the plan and not to a sub-goal`).
- `needs` has `skills` and `personas` only, each drawn from the flow's lists.

## Issues and unmet sub-goals (research)

An analyst may log `issues` for its sub-goal: at most 8, each with a `kind` of `blocked`, `gap`, `conflict` or `weak-source`, a `text` of 1 to 300 characters, and an optional `step` that names a step of that sub-goal.

When a sub-goal ends blocked, research sends the work back to plan, if the loop's `replans` cap is above 0. The reason begins `A sub-goal is not met:` and names each blocked sub-goal, and the edge is counted with the glean send-backs under `replans`. The planner's pack then carries a part, "What was not met", listing each blocked sub-goal with the issues its analyst logged.

## Planned research (`flow.research`)

`research: planned` is the only value. It needs a research stage. In such a loop code runs the lookups of the accepted plan, and the researcher only reads them. A loop without the key is as it was.

- **What runs.** For each sub-goal, each accepted step in the sub-goal's order, each hop of a route. A step runs through `run_step`, the same call a model makes: the acceptance, the pins, the signed scope, the guard, the runner's refusals, reuse of a recorded answer, and a costly step's proposal paid only by the budget the person signed.
- **Later hops.** A step with no value of its own follows what the nearest earlier accepted step of its sub-goal found of its type: the columns that step's pivot yields as that type, read from every row, in the order returned. A discarded card is not followed, nor one whose marking the Research stage's model may not receive.
- **Caps.** At most 5 values a hop, 1 for a costly step (the plan's budget pays a step once) and 20 lookups a sub-goal (`src/core/planned.ts`, constants). What is left is counted in the record and said in the step's note.
- **Plan-wide caps** (in the loop, both required). `flow.caps.plan_subgoals` is the most sub-goals a plan may hold: a planner's plan over it is refused with a sentence and asked again once, and a person's explorer plan or a profile's is refused too. `flow.caps.planned_lookups` is the most lookups code runs under one accepted plan, across its sub-goals; a step with no room is recorded as unrun, and a step with some takes only that. The count starts again with a new plan, which `replans` bounds. Code runs the planned steps of one sub-goal at a time so that each step's room is what the records before it leave; the researchers' turns still run side by side. A playbook step's lookups are not counted: its own limits bound them, and the sub-goal cap bounds how many there are.
- **Record.** `step.started` is marked `by: workbench`; `step.finished` holds `planned`: the plan, where the values came from, each value with its query and how it ended, how many were not of the type or left over a cap, and why a step ran nothing. Every `query.issued` of such a lookup, a person's budgeted one too, carries `planned: { plan }`, and its why says that code ran it under the signed plan. A step ends `answered` or `empty` only when every value was looked up in full.
- **What did not run** becomes an issue of the sub-goal, written by code ahead of the researcher's own, and a part of the assemble, evaluate and challenge packs. A blocked sub-goal still sends the work back to plan as below.
- **The researcher** takes one turn per sub-goal with the cards and what did not run, and answers in the same schema. It has no `run_step`. The stage's other tools are as listed, so it may look something more up with `run_pivot`; such a lookup is its own and carries no mark. A playbook step runs as before, with no researcher. A question sent back by a later stage is researched by the model as before.
- **Restart.** A finished step is not run again. A step left half done reads back the answered values and sends the rest.
- **Verify** (`verifyPlanned`) recomputes it from the ledger: each marked query is of an accepted step, on its pivot and window and on the plan's value or one the earlier step returned; each record accounts for every such value within the caps; no step lookup is unmarked; a research pass leaves no accepted step without a record; no accepted plan has more sub-goals than the cap, and no plan's records or sent values pass the lookup cap; and a mark or record in a loop that did not opt in is named. Not proved: that a value counted as not of the type is not, or why a changed pivot or a refusal stopped a step.

## Batch drafting (`flow.drafting`)

`drafting: batch` is the only value. It needs an assemble stage. Each model request resends the whole context and the conversation, so a draft written one call at a time costs many times the draft itself. In such a loop:

- the task asks for every call in one reply (every finding once, every section, then the answer) and says when there is no open challenge;
- in a loop with `pack: digest`, every live card comes in full beside the digest lines when together they are at most 60,000 characters, so no card needs a `read_card` turn (and `read-before-cite` is met);
- after each reply of proposals the analyst is told what the draft now holds and what is still missing; after the second reply that leaves nothing missing and had no refused call, the next request is the answer turn (no tool is offered to run);
- a finding proposed again with the same claim and likelihood replaces the one held, so a draft sent twice does not hold its findings twice;
- with a plan that states hypotheses, an answer whose comparison the product could not hold (one left out, an id not compared, a refuted one with no card) is asked for again with the rule's sentence instead of ending the stage;
- a section other than `gaps_and_limits` may not cite, by tool, a card that is not seen, and `gaps_and_limits` may cite one only by naming it in its text;
- named sections (`flow.sections`) are set with `propose_narrative` like the other sections, and the answer holds none. A missing required one is asked for before the answer is accepted.

Nothing about the ledger, the product or any check changes. A loop without the key is as it was.

## What a revision keeps (`flow.revisions`)

`revisions: keep` is the only value, for a loop with `drafting: batch`. Without it an answer that leaves out the claims audit, the judgments, the comparison or the named sections gives a draft without them, so a revision that only fixes a sentence can drop them. With it (`src/core/carry.ts`):

- `claims`, `judgments`, `hypotheses` and `matrix` an answer leaves out are those of the draft before; one it gives replaces the whole part, and an empty `claims`, `judgments` or `matrix` removes it. A comparison is kept only while the accepted plan states hypotheses, and is held to the same rule as a new one (a finding it names must be in the new draft);
- a named section not set again is kept with its cites. An optional one set to `-` is removed. One that cites or names a card discarded since is not kept: the task says so and the answer is not accepted until it is set again;
- a finding proposed again in the same words keeps its id, so a kept comparison still names it.

The text sections and stated facts were kept before this. Findings are not: a draft holds the findings proposed for it, and so does a conformance report its stated items. A person's edit states the whole product. `verify` rebuilds every revision of such a loop by the same function (`revisions: ok` or `revisions: BROKEN: ...`).

## Held while drafting (`flow.audit`, `flow.section_caps`)

Both are for a loop with `drafting: batch`. The rules are in `src/core/drafting-limits.ts`; the assemble stage and its tools refuse by them and `verify` judges the ledger by the same functions (`drafting: ok` or `drafting: BROKEN: ...`).

- `audit: required`. When the case's cards hold claim ids (a `claim_id` column), the answer schema requires `claims` and its example shows one marked `unverified`. The task says that no tool takes the audit and that prose in a section does not replace it. An answer with no audit, or with none of the cards' claim ids in it, is asked for it again in the same turn. What is asked names no count and nothing an answer is graded on, and `unverified` is always accepted. A revision that keeps an earlier audit (`revisions: keep`) is not made to give it again. A case whose cards hold no claim id asks for none. `verify` checks each assessment an analyst wrote; a person's edit states its own. The evaluate and challenge stages, which are given the cited cards only, are also given where each audited claim id is, by card, so that a claim of an uncited card is not read as one the case does not hold. An answer that fails its schema and compares no hypothesis is told both in the one re-ask.
- `section_caps: { summary: 600, ... }` names the most characters of `summary`, `assessment`, `alternatives` or `gaps_and_limits`. `propose_narrative` refuses a longer text with the count and the limit. The checks still run on the finished draft. The caps are written in the loop, so a setup that changes its length check changes them too.

## Review replies (`flow.review_calls`)

`review_calls: batch` is the only value. The challenge stage, and a researcher sent back for a question, are told to put every call into one reply, and after a reply that held one call are told so again. A reply could always hold up to 16 calls; this only asks for them.

## Recorded gaps (`flow.empty_lookups`)

`empty_lookups: gap` is the only value, for a loop with `research: planned`. A sub-goal whose planned lookups all ran and found nothing (a later hop may have had nothing to follow) is still `blocked` in the research output, but gets a `gap` issue per empty step and is not sent back to Plan: a new plan would send the same lookups. A sub-goal with anything not run, refused, failed or left over a cap is sent back as before. A research pass in which no sub-goal was answered still fails.

## Hypotheses part and ACH matrix (product)

A product may carry a `hypotheses` part. It compares each plan hypothesis with the draft's findings and cards, with a `verdict` of `supported`, `refuted` or `open`, the `finding_ids` it rests on and the `cites` it names. At most 6 hypotheses, and at most 24 references each. A `matrix` needs the hypotheses part (`a product's matrix needs its hypotheses part`). Its rows are the compared hypotheses (at most 6), and each row holds at most 24 cells, one per card, marked `consistent`, `inconsistent` or `neutral`. `verifyHypotheses` (in `src/core/verify.ts`) checks a product's part against the plan's hypotheses and the same rule the product is checked by.

## Loose ends (the loose-ends stage)

A loop with a `loose-ends` stage (role `loose-ends`) looks at the dead ends of the case once per pass, between research and assemble. The rules live in `src/core/looseends.ts`, and the stage in `src/pipeline/stages/looseends.ts`. The `cti-rollup-3` loop (`synth/layouts/stack/loops/cti-rollup-3.yaml`, version 3) is the example.

- **Candidates, by code.** `looseEnds()` is pure. A candidate is one of five kinds: `unvisited-value` (a value an extract rule gave that no query was bound to), `empty-not-proof` (an empty step whose `empty_means` is `not-seen`: the empty result proves nothing), `partial`, `blocked` (a step that is blocked or failed) or `goal-unreached` (an unanswered goal no step has reached). A starting value, a value on a discarded card, and a value no pivot starts from are not candidates. Refs are `value:<type>:<value>`, `empty:<step>`, `partial:<step>`, `blocked:<step>` and `goal:<goal>`.
- **Pricing.** A candidate whose route weighs more than the frame's weight limit, or any candidate when fewer than 4000 tokens (`LOOSE_TOKEN_COST`) are left in the run's budget, is dropped as `over-budget`. The rest are ranked (most open hypotheses it bears on, then the stronger evidence grade, then the cheaper route, then the ref) and cut at 20 (`LOOSE_MAX`); the rest are dropped as `over-limit`. Each input pool holds at most 200 values or steps and the catalogue slice at most 400 pivots.
- **Optional model pick.** The stage runs a script (the best ranked) or an agent (a pick among the candidates only). The model's answer must be a list of candidate refs, each spelt exactly as listed and each once. Asked once more on a bad ref; on a second bad answer the pass pursues nothing and records the refusal (at most 20 entries, each at most 120 characters). Code cuts the pick at `flow.caps.loose_ends_per_pass` (default 3). The model has no tool and runs no lookup.
- **Decision.** Something pursued: the stage finishes `fail` with a reason beginning `Loose ends worth following`, and the work goes back to plan, where the plan gate stays and a person signs the new plan. Nothing pursued: the stage passes and the run goes on.
- **Skips.** A pass is skipped, with no read and no question, when the run's passes have reached the cap (`skipped: passes`). The cap is `flow.caps.loose_ends_passes`; with none named, the edge constant of 3 applies. An optional stage also passes at once when the run's tokens used have reached `flow.caps.soft_budget_fraction` of its budget (`skipped: budget`).
- **Ledger.** One `looseends.assessed` entry per pass, written by the engine, with exactly the keys `candidates`, `pursued`, `dropped`, `inputs`, `skipped` and `refused`. The passes used are counted from the ledger, not from a number an entry carries.
- **Manifest.** The loop's `flow` names `loose_ends_passes` and `loose_ends_per_pass` in `caps`, and lists `loose-ends` under `optional`. The stage's refusals are sentences, for example `a stage of role loose-ends has no tools: it runs no lookup`, `a loose-ends stage has no gate`, `a loose-ends stage that runs a script has no model or schema`, `the loose-ends stage "loose-ends" needs a plan stage before it`, and `the loose-ends stage "<id>" sends its work back to a plan stage: its on_fail must name one, not "<x>"`.
- **Verify.** `verifyLooseEnds` (in `src/core/verify.ts`, run by `verify`) judges each pass against the state folded up to its start: the payload's shape, the candidates and dropped refs the recorded inputs give, the inputs' facts, the pass skipped exactly when `skipReason` says, the pick within the per-pass cap, a refused pick pursuing nothing, and each finish agreeing with its pass.

**Known gap.** `verifyLooseEnds` recomputes a value's route, weight, grade and bears from a catalogue slice recorded in the entry, and checks that slice against the plan's steps. The registry's pivots are not bound into the loop lock, so only the pivots the plan ran are cross-checked; a pivot the plan never ran is taken as recorded. Fully binding it means hashing the registry's pivot slice into the lock. That is future work.

## Verifying

`verifyFlow` checks a run's flow against the loop's lock. `verifyPlanned` checks planned research. `verifyHypotheses` checks the hypotheses part and the matrix. `verifyLooseEnds` checks the loose-ends passes. All three report in sentences, and a ledger that passes them is one the rules above hold for.

## Pin moves

Adding a flow moves the pins of the stack overlay and the built stack, and of the generic, org, insider and hardened roots that carry the new loop files. Every existing lake digest and loop hash is unchanged. The pins are held by the tests under `tests/synth/` (`org-pins`, `insider-pins`, `evidence-loops`, `hardened.acceptance`); the workbench does not keep a separate pins table.

## Validate stage (CTI flow, task 5)

A loop that publishes may end its publish gate with a `validate` stage (`runs: script`, `role: validate`), then `feedback`. The stage calls `checkPublication` (`src/core/validate.ts`), the one rule `verify` also uses, and recomputes what landed from the bytes: the bundle blob hashes to its name, its manifest to the files it holds, `product.json` to the published draft, each cite is a live card, and `published/<n>/` holds exactly the bundle's bytes. It checks only the case's own `published/<n>/`, since no delivery targets are configured. Problems are capped at 16 of 300 characters. The result is one `publish.validated` entry with `ok` and `problems`.

A failed validation pauses the run with the problems as its reason. Nothing is published again or sent back. A person may resume past it, and then the run is marked **FAILED VALIDATION** with who resumed (`src/core/state/validation-mark.ts`), shown by `verify` and the case lists.

**Known gap.** The mark is shown but does not act: anchor, bundle, handoffs, `deadline.met`, triggers and the measure values ignore it, and handoffs can fire while the run is paused.

## Measures and lessons (CTI flow, task 5)

The five flow measures are `back_edges_total`, `passes_by_stage`, `loose_ends_pursued`, `challenges_blocking` and `tokens_by_stage` (`FLOW_MOP_IDS`, `src/core/mops.ts`). They are recorded only when the case's objective lists them, beside the seven base measures.

A loop with `flow.lessons: structured` writes code's gap sentence, `<measure> <value> vs target <target>`, after any measure past the target the run was bound with. Its feedback stage asks for structured lessons only when code finds a reason: a measure missed its target, work was sent back, a blocking challenge was raised, a person rejected, or the validation failed (`REASONS`, `src/core/lessons-structured.ts`). Each lesson has `root_cause` (300 characters), up to four `contributing_factors` (200 each), `lesson` (200) and `fix` (300), and a lesson may explain only a measure code listed a gap for. The whole CTI flow is in [docs/cti-flow.md](docs/cti-flow.md).
