# The CTI flow

The CTI flow is the stack layout's threat-intelligence rollup run as a loop with a `flow` block (see [docs/flow.md](docs/flow.md) for the rules of the block). It answers one threat question from the sources: frame it, plan the lookups, run them, assemble ICD 203 findings, check and evaluate them, publish at a person's gate, check what landed, and record feedback. The files are in `synth/layouts/stack/loops/` (`cti-rollup-4.yaml` is the full flow; `cti-lite.yaml` and `intake-triage-flow.yaml` are variants) and the profiles in `synth/layouts/stack/context/`. Loop files are immutable data: a new version or a variant is a new file, so an older file keeps its bytes and its hash.

## Stages

`cti-rollup-4` (version 4) runs these stages, in order:

| Stage | What it does |
| --- | --- |
| `frame` | Starts the case from the question, the observables and the window. |
| `plan` | Writes the plan: up to six hypotheses (H1 to H6), sub-goals and the skills and personas it needs. A person signs the plan gate. |
| `research` | Runs the plan's steps and pivots, with `read_card` and `ask_person`. A blocked sub-goal goes back to plan while `replans` is above 0. An evidence challenge comes back here. |
| `loose-ends` | Optional. Lists the case's dead ends by code and may send the work back to plan (see the loose-ends section of [docs/flow.md](docs/flow.md)). |
| `assemble` | Writes the draft: findings with their cites, the hypotheses part and the ACH matrix. |
| `checks` | Runs every check of the root and the opt-in checks the loop lists under `flow.checks`. |
| `evaluate` | Reviews the draft before the publish gate. |
| `challenge` | Raises challenges by class (`evidence`, `reasoning`, `bias`, `fallacy`), routed by `flow.routes_back`. |
| `publish` | The publish gate. A person passes it; the product is written to `published/<n>/` with a bundle. |
| `validate` | Script, after the publish gate. Recomputes what landed (see below). |
| `feedback` | Records the run's measures of performance and asks for lessons (see below). |

`cti-rollup-4` is the full flow. It reuses version 3's profile; its own loop file lists the six opt-in checks under `flow.checks` and the routes of version 4 (`evidence` to research; `reasoning`, `bias` and `fallacy` to assemble). The earlier versions `cti-rollup`, `-2` and `-3` keep their bytes.

## Caps

The `flow.caps` of `cti-rollup-4` are `replans` 2, `loose_ends_passes` 1, `loose_ends_per_pass` 3, `senior_data_requests` 1, `adversarial_routebacks` 3, `total_backedges` 7, `parallel_analysts` 2, `token_budget` 600000 and `soft_budget_fraction` 0.8. Each is held to the person's ceiling in `loops.flow_ceiling` (defaults: `replans` 3, `loose_ends_passes` 2, `loose_ends_per_pass` 3, `senior_data_requests` 2, `adversarial_routebacks` 3, `total_backedges` 8, `parallel_analysts` 3, `token_budget` 2000000). The rules of the caps, the groups and the pauses are in [docs/flow.md](docs/flow.md#caps).

Code also bounds the loose-ends pass: at most 20 candidates are ranked and kept (`LOOSE_MAX`), and a pass with fewer than 4000 tokens left in the run's budget pursues nothing (`LOOSE_TOKEN_COST`).

## The validate stage

The validate stage runs after the publish gate. It is code, in `src/pipeline/stages/validate.ts`, and calls `checkPublication` in `src/core/validate.ts`, which is the one rule shared with `verify`.

- It recomputes from the bytes, and trusts no recorded hash. The bundle blob must hash to its name, and its manifest to the files it holds. `product.json` must hash to the published draft's hash, and that draft's product must hash to its recorded hash. Each cite of the draft must be a live card.
- It checks only `published/<n>/`, the case's own folder of publication `n`. No delivery targets are configured, so there is no other target to check. A link is refused, never followed.
- It writes one `publish.validated` entry (`ok` and `problems`, at most 16 problems of 300 characters each) and records the result. A validation that is already recorded for the publication is not written again.
- A failed validation pauses the run with the problems as the reason. Nothing is published again and nothing is sent back. The person may resume past the failure, or end the run.
- A resume past it marks the run **FAILED VALIDATION**, with the person who resumed. The mark is derived from the ledger (`src/core/state/validation-mark.ts`) and shown by `verify`, the case lists and the run's record.

**Held handoffs and triggers.** In a loop with a validate stage, a publication is held from `product.published` until `publish.validated` says ok. A failed one stays held until a person resumes the run past it; if the person stops the run instead, it is held for good. One function answers this from the ledger and the bound lock (`src/core/state/publication-hold.ts`), for the host and for `verify` alike. A loop with no validate stage holds nothing.

While a publication is held (a register request in such a loop with no publication yet is held too):

- No handoff its loop declares on the product is made. The links section of the case says `held: failed validation` (or `held: awaiting validation`); the case list and `verify` say it with the FAILED VALIDATION mark.
- A trigger takes no baseline from it. The schedule or manual firing itself still happens, with the latest case before it whose publication is not held as its previous case, or none.
- A register event (`register.expiry`, `register.claim`) of an entry asked with it does not fire, and is not consumed. `synth clock run` prints it as held. A wall-time tick does not backfill, so an event that came due while held, before a restart, is not found again. A source case that is unloaded cannot be asked, and its register events fire as before.

After a person's resume the handoffs are made once each, and a later firing from the publication happens as usual. `handoff.made`, `handoff.received` and `trigger.fired` then carry `failed_validation` (the publication, the `publish.validated` entry and who resumed). `verify` flags a handoff or firing made while its publication was held, and a mark that is missing, changed or invented. A firing whose source loop has a validate stage records `judged`, the last entry of the source ledger it looked at (seq and hash), and `verify` judges exactly that chain-verified prefix. A firing without it (an older one, or an unmarked one it was stripped from) is judged as of its time. A marked firing without it is flagged.

**Known gap.** `deadline.met`, anchor, bundle, the register store's mirror of a signed request and the measure values do not act on a failed validation. In particular a deadline is met by any publication of its kind before its due time, validated or not, so no lapse handoff fires for it.

## Measures of performance

Each run's feedback stage records measures once each, into `feedback.recorded`. The seven base measures (`elapsed_seconds`, `queries_run`, `query_cost`, `model_tokens`, `steps_blocked`, `send_backs`, `checks_failed`) are recorded when the case has no objective, and otherwise only those the objective lists.

The five flow measures, computed from the entries of the current run by `computeFlowMops` in `src/core/mops.ts`, are recorded only when the objective lists them:

- `back_edges_total`: the back edges the run took.
- `passes_by_stage`: the starts of each stage, as `stage count` pairs.
- `loose_ends_pursued`: the loose ends the loose-ends stage chose to follow.
- `challenges_blocking`: the challenges raised that had to be addressed.
- `tokens_by_stage`: the input and output tokens of each stage, as `stage count` pairs.

## Gap sentences and structured lessons

A loop with `flow.lessons: structured` gets two more things.

- **Gap sentences.** Code compares each measure with the target the run was bound with (`loop.bound`, the lock's `objective_targets`), never with the objective file as it reads now. A value past its target gets the note `<measure> <value> vs target <target>` (`gapSentence`, `src/core/mops.ts`), appended to the measure's note. Gaps are recomputed from the ledger, not from a stored value.
- **Structured lessons.** The feedback stage asks for lessons only when code finds a reason. The reasons, in order, are `a measure missed its target`, `work was sent back`, `a blocking challenge was raised`, `a person rejected` and `the validation failed` (`REASONS`, `src/core/lessons-structured.ts`). A clean run asks for none. A lesson has `root_cause` (at most 300 characters), `contributing_factors` (at most 4, each at most 200), `lesson` (at most 200) and `fix` (at most 300), each one line with no control characters. The rendered text is at most 1200 characters. A lesson may explain only a measure code listed a gap for. The schema is `lessons-structured-output` (at most 3 lessons). A lesson whose parts break a cap is dropped, not the whole answer.

## Named sections (`cti-rollup-5`)

`cti-rollup-5` is version 4 with `flow.sections` and the validate stage after the publish gate, so a failed validation holds handoffs and triggers. It reuses version 3's profile; the earlier files keep their bytes.

```yaml
sections:
  required: [narrative, sources]
  optional: [executive_summary, active_exploitation, vulnerabilities, ransomware, supply_chain, outlook]
```

- **Declaration.** Ids are lower snake case, at most 40 characters, each once and never in both lists, at most 16 in all. The loop needs an assemble stage whose agent writes an assessment. The improve loop may not change a loop's sections.
- **Product.** The assemble answer gives `sections`, each `{ id, text, cites }`; the product holds them in the declared order (required, then optional). A required one that is missing is refused: `the loop requires the sections narrative, sources, and this draft lacks narrative`. So is an undeclared or repeated id, any other key, a text with no visible letter or digit, a text over 4000 characters, more than 24 cites and a cite of a card that is not a live card of the case. So is a card that a finding or any text only names (`[c9]`) and that is not live, and a product marked under a card it cites or names; assemble and an edit raise the marking for a named card as for a cited one. The rule is one function, `productSectionsProblem` (`src/core/sections.ts`), used by the assemble stage, a person's edit and `verify`.
- **`sources`.** Code builds it from the cards the draft cites, one line a source; neither a model nor a person writes it, and it can only be required. A draft that cites no card is refused.
- **Empty optional sections.** An optional section an answer gives with no visible text is treated as left out (a model held to the answer schema can list every id with an empty text); a required one with none is still refused. The assemble stage says so only in what it records as omitted. `propose_narrative` sets none of the named sections, and its refusal in such a loop says they go in the answer.
- **Omissions.** An optional section may be left out, never silently: code records `sections_omitted` in the product, and `verify`, the product's page, `product.md` and the case list say `sections omitted: ...`. `verify` derives the list again from the bound lock. The case store's rows (unloaded cases) do not show it.
- **Checks.** The checks are given the product schema with the two fields admitted, in code, only for a loop that declares sections. A loop with a flow whose draft holds a `hypotheses` part or a `matrix` has those two admitted the same way.

A person may edit a draft that holds the flow's fields. The section rules apply to the edit, `sources` is rebuilt, and the `hypotheses` part and `matrix` stay as the analyst stated them (an edit that changes or removes them is refused).

## Variants

`cti-lite` is the cost control for routine rollups. It keeps frame, plan, research, assemble, checks, evaluate, publish, validate and feedback. It has no loose-ends stage and no challenge stage, caps `replans` at 2, `senior_data_requests` at 1, `total_backedges` at 3, and sets `flow.lessons: structured`. Its profile is `cti-lite`.

`intake-triage-flow` is the flow variant of intake triage, to be measured against `intake-triage` before anything adopts it. It keeps the intake-triage stages, adds a challenge stage whose route-back is for evidence only (`routes_back: { evidence: research }`), has one replan and one analyst at a time (`parallel_analysts` 1), and has no loose-ends stage and no senior beside the assembler. It has no trigger and no handoff, so a measurement run starts and hands off nothing by itself. Its profile is `intake-triage-flow`.

### Making a variant

1. Copy the closest loop file to a new file with a new `id` and `version: 1`. Never edit an existing loop file: its hash is pinned.
2. Remove the stages you do not want, and repoint every `on_pass` and `on_fail` to a stage that remains. Every stage must still be reached from `entry`, and a gate has at most one stage.
3. Keep the `validate` stage after `publish` if the loop publishes, with `runs: script` and `role: validate`, and `feedback` after it.
4. Set `flow.caps` lower than the ceilings where you can, and list only the `flow.checks` you want. Keep `flow.routes_back` to stages the loop has.
5. Give it a profile (a copy of the parent's, under a new id) or reuse one that is immutable and already pinned.
6. Check it with `validate_manifest`, then measure it on the same case set as its parent before adopting it. A new file moves the pins of the stack overlay and built roots that carry it; the tests under `tests/synth/` hold those pins.

The loop and stage refusals are sentences from `src/core/flow.ts` and the loop parser. `tests/loops/variants.test.ts` checks that the two variants resolve and run to the publish gate on the scripted provider.

## Measuring (0.35.0)

PATH v0.14.0's `cti` option (`bun run synth build <synth> --scripted --layout stack --cti`) adds invented open-source reporting and four rollup tasks: `intel-actor`, `intel-cve`, `intel-nation` and `intel-window`. A cti setup also has the case type `cti-rollup`, and its product and answer schemas admit two fields of an assessment. A setup built without the option is as it was.

- `claims`: the claims the analyst audited, `{ claim_id, verdict }`, verdicts `accepted`, `rejected` or `unverified`; 1 to 32, each id once.
- `judgments`: `{ topic, likelihood }`, the likelihood one of the seven terms; 1 to 8, each topic once.

Both are written only when the answer holds them, compared exactly as spelt, and shown in `product.md`. A person's edit of a draft cannot hold them (nor the entities an assessment states).

Parts score them in code ([docs/known-answers.md](docs/known-answers.md)); no model sees a part:

- a `label` on `claims` reads the verdict of the claim its `select` names, with its credit; an id the truth does not hold is not read.
- a `forbid` on `claims` is hit by accepting any of its claim ids.
- `calibration` on `judgments`: for each topic of the truth, 1000 inside its band, 500 one likelihood term outside it, 0 further or when the topic is not stated, and 0 for `almost certain` on a topic marked `unknowable`; the part is the mean, rounded by `roundDiv`.

**The audit is required.** Where an answer grades claims (a `label` or a `forbid` on `claims`), the product must give a verdict on at least three of the claims it grades (all of them when it grades fewer). Otherwise the output scores 0, as a hit forbid does, and `synth answer` says `no claims audit` or `claims audit too thin`. Auditing other claims does not count towards the three, and nothing the analyst sees says which claims are graded. Without the rule, leaving the audit out would keep the forbid from firing. Limits: an honest audit of fewer than three graded claims also scores 0 (likeliest on `intel-window`, which grades only rejected claims), and auditing very many claims as `unverified` can still meet the rule and score well.

`synth tasks --only intel-actor --loop cti-lite --start` makes a task case on a named loop and starts it; `synth triage` takes `--loop`, `--only q-...` and `--start` the same way, so two loops are measured on the same items, each with its own data folder over one lake. `synth answer` prints each part's score for a rollup. `synth discipline` takes a cti setup and writes, under `flow` in `score-discipline.json`, what each case of a loop with a flow took, from its ledger alone: stage passes, back-edges, caps hit, tokens by stage, pauses and stalls.

## Planning content of a cti setup (`cti-lite-2` to `cti-lite-6`, `cti-rollup-6` to `cti-rollup-10`)

`synth build --cti` also copies `synth/layouts/stack-cti/` over the stack overlay; a setup without it is as it was. It holds two loop versions, `cti-lite-2` and `cti-rollup-6` (the stages and flow of `cti-lite` and `cti-rollup-5`), whose profiles give the planner the `cti-planning` skill and the researcher the `cti-collection` skill, and the playbooks `cti-actor-reporting`, `cti-cve-reporting` and `cti-nation-reporting` (the reports naming the value, then every claim of each report). The build adds a publish gate for each of the two loops to the setup's org, signed by a `threat-analyst` seat: the synthetic user holds none, so a persona signs (`synth sign CASE-N --persona persona-cti`), recorded simulated. The plan gate has no seats; a persona cannot pass a plan gate alone, so the person accepts the plan.

From PATH v0.14.1, `report_to_addresses`, `report_to_domains` and `report_to_hashes` lead from a report to the indicators its claims name. The skills of `cti-lite-2` and `cti-rollup-6` were written before that and still say no planned route reaches an indicator: they are left as they are, so those two versions keep their hashes.

`cti-lite-6` and `cti-rollup-10` are the versions to use. Each is `cti-lite-5` or `cti-rollup-9` with the claim audit [asked for while drafting](flow.md#held-while-drafting-flowaudit-flowsection_caps), the sample's section caps held at the drafting call, and [review calls asked for together](flow.md#review-replies-flowreview_calls) (0.39.0).

`cti-lite-5` and `cti-rollup-9` are each `cti-lite-4` or `cti-rollup-8` with [revisions that keep their parts](flow.md#what-a-revision-keeps-flowrevisions), the procedure `assemble-batch-sop-2`, which states the length caps and banned phrases of the sample's form checks (a test holds the two together), and `research-planned-2`, which asks for every call in one reply (0.38.0).

`cti-lite-4` and `cti-rollup-8` are each `cti-lite-3` or `cti-rollup-7` with [batch drafting](flow.md#batch-drafting-flowdrafting) and [recorded gaps](flow.md#recorded-gaps-flowempty_lookups), and a profile whose assembly procedure is `assemble-batch-sop` (0.37.0).

`cti-lite-3` and `cti-rollup-7` (each with `plan_subgoals: 6` and `planned_lookups: 40`, as their successors) are each its predecessor with [planned research](flow.md#planned-research-flowresearch): code runs the accepted plan's lookups, the research stage offers no `run_step`, and the profile gives the planner the `cti-planning-routes` skill and the researcher the `cti-collection-planned` skill and the `research-planned` procedure. A route such as `nation_to_reports`, `report_to_addresses` reaches the indicators. The route finder offers no hop from a type to the same type, so who held an indicator and what the feed holds are not planned: the researcher looks them up with `run_pivot`. The build adds a persona publish gate for each, as for the other two.

Both loops list the check `bluf-noted` in place of `bluf`: `checks/18-bluf-noted.yaml` of the overlay runs the sample's `12-bluf.ts` with `blocking: false`, so a failure is a noted exception and never sends the draft back. The sample rule is the owner's to replace. The other loops keep `bluf`, which blocks.

A plan for a question that needs lookups should have at least one route sub-goal, so a researcher runs (a playbook alone runs in code). This is guidance only, in the `cti-planning` skill and the plan goal of the two profiles: a loop or playbook file has no way to require it, and no code refuses a plan without one.
