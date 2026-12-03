# Known answers, their parts, and the product envelope

A **known answer** is what a person knows the right answer to a published product was. The improve loop's Judge scores each probe's output
against it, in code, from 0 to 1000 (see "Improve a loop" in the [README](../README.md)). Since slice 16 a known answer can be more than
claims: it can carry **parts**, each scoring one field the product states, such as its verdict, the entities it names, the window it gives,
or a conformance report's items. This page says what a part is, how each one is scored, which product fields it reads, and what the product
envelope holds.

## The claims, and the parts beside them

An answer's text and expected findings are its **claims**. They are scored exactly as in slice 14: a claim matched by shared words is worth
500, likelihood agreement up to 250, confidence agreement up to 250, and a claim that is the person's to say also counts when the probe asked
about it. An answer with no parts is scored by that code alone, unchanged: its entry, its copy in the improve case and its score sheet are
byte for byte what slice 14 wrote.

An answer with parts adds two fields to its `answer.known` entry, written together and only when there is a part:

- `parts`: 1 to 8 parts, each with an `id` (`^[a-z][a-z0-9-]{0,31}$`, unique in the answer), a `scorer`, a `field` and, except for
  `forbid`, a `weight` (a whole number from 1 to 100);
- `claims_weight`: how much the claims weigh beside the parts, a whole number from 0 to 100 (0: the claims are not counted).

Parts are scored by code alone. No model sees a part, its truth or its field: the Judge's model is shown the claims as before, and the
stages before the Judge (Select, Probe, Propose, Compose) and after it (Reflect) see no part. Strings in a part (keys, labels, forbidden
values) pass through the same secret redaction as claims before they are checked, so what is checked is what is written.

A part is set by a person, in three ways:

```bash
bun run improve answer CASE-1 --product 1 --text-file <file>.txt --findings <file>.json --parts <file>.json --claims-weight 50
bun run synth answer CASE-1 --config <synth>/config.yaml
```

`--parts` names a JSON list of parts and is given with `--claims-weight`. `synth answer` sets the parts a synthetic truth holds. The
`set_known_answer` command takes the same two optional arguments, `parts` and `claims_weight`. The browser's Known answer panel lists an
answer's parts read-only (each part's id, scorer, field, weight and the size of its truth, never its values) and keeps them as they are when
you change the text or the findings there.

## The scorers

Each part names one scorer and one field:

| scorer | what its truth is | fields |
|---|---|---|
| `label` | one label, and optionally a `credit` row: what a wrong label still earns, from 0 to 1000 | `verdict` |
| `set` | up to 64 items, each a key (200 characters at most) with an optional interval; an optional `role`, `beta2` (1, 2 or 4; default 1) and `iou_min` (thousandths; default 500) | `entities`, `items` |
| `interval` | one interval, `[from, to)` in ISO UTC, with an optional `slack_ms` | `window` |
| `metric` | one whole number and a `tolerance`; on `items`, a `select` key names the item whose amount is read | `items`, `coverage` |
| `calibration` | 1 to 8 topics, each `{ topic, low, high, unknowable }`: a band of likelihood terms (0.35.0) | `judgments` |
| `forbid` | up to 16 values the product must not state; an optional `role`. It has no weight: it is the one hard fail | `verdict`, `entities`, `items` |

A field and a scorer that do not go together (an `interval` on `verdict`), a duplicate id, nine parts, `claims_weight` without parts and
parts without `claims_weight` are each refused with a sentence, and nothing is written.

### How each is scored, exactly

Pure functions in `src/core/parts.ts`, integers only, every ratio through `roundDiv` (a half rounded up). An interval is
`[Date.parse(from), Date.parse(to))` in ms; an unparsable or reversed one is missing.

- `label`: produced = truth → 1000; else `credit[produced] ?? 0`; missing → 0.
- `set`: pairs (truth i, produced j) with equal keys. When truth i has an interval, j must have one with `IoU ≥ iou_min` (default 500); the pair's weight is its IoU, or 1000 without an interval. Greedy: highest weight first, then lower i, then lower j, each used once. TP = pairs, FN = |truth| − TP, FP = |produced| − TP (produced keys deduplicated first, first kept). Both empty → 1000. Else `roundDiv(1000 * (1+b) * TP, (1+b) * TP + b * FN + FP)` with `b = beta2`.
- `IoU(t, p)` = `roundDiv(1000 * overlap, union)`, where `overlap = max(0, min(t1,p1) − max(t0,p0))` and `union = max(t1,p1) − min(t0,p0)`; a zero union is 1000 when the two are equal, else 0.
- `interval`: each produced end within `slack_ms` of the truth's same end is taken as the truth's; score = IoU; missing → 0.
- `metric`: `|v − truth| ≤ tolerance` → 1000, else 0; missing → 0.
- `forbid`: any produced value (the label, or any set key, with the role filter) in `values` → a hit.
- `forbid` on `claims` (0.35.0): the produced values are the claim ids the product accepts.
- A claims audit (0.35.0): where parts grade claims (a label's `select`, a forbid's values), a product that states a verdict on fewer than three of them (all, when fewer) hits the forbid on claims (every claims part when there is none), so the output scores 0.
- `label` on `claims` (0.35.0): `select` names the claim; the produced label is that claim's verdict.
- `calibration`: per truth topic, with `d` the likelihood terms between the product's term and the band `[low, high]`: `d = 0` → 1000, `d = 1` → 500, else 0; a topic not stated → 0; `almost certain` on an `unknowable` topic → 0. The part is `roundDiv(Σ, topics)`.
- An output: not drafted → 0, every part row 0, `failed: []`. Drafted: any forbid hit → score 0, `failed` = the ids that hit, in part order. Otherwise `roundDiv(Σ wᵢ·sᵢ, Σ wᵢ)` over the claims (weight `claims_weight`, score the slice 14 number, skipped when null or the weight is 0) and the non-forbid parts; null when Σw = 0. The row keeps `claims` (the slice 14 number or null) and `parts: { id, score, hit? }[]`.
- Summary rows, repeats and `repeatedRow` are unchanged: they read `OutputScore.score`.

A part is never null: a product that does not state its field, or is of another kind, scores 0 on it (a forbid part: no hit). An `items`
part on an assessment is accepted, since parts describe the answer and not the product, and scores 0. The Improve lens shows, for each
output, its claims score, each part's score by id, a forbid part the product hit, and the parts that failed it.

Scores stay from 0 to 1000. There is no negative score: asymmetry is a label's `credit` row (a wrong label earns between 0 and 1000), `forbid` (zero)
and, for a triage disposition, a `cost` part (it scales the whole task by what the wrong answer costs: see [triage.md](triage.md)). `bun run verify` recomputes every output score, part score and summary row from the improve case's own blobs, and says
`BROKEN` on the first difference.

### What a part reads

A part reads one field from a closed list, never a free path into the product:

| field | kind | scorers | what is read | key |
|---|---|---|---|---|
| `verdict` | assessment | label, forbid | `product.verdict` | the label |
| `entities` | assessment | set, forbid | `product.entities`, filtered by the part's `role` | `lower(type) + ":" + lower(trim(value))` |
| `window` | assessment | interval | `product.window` | — |
| `items` | conformance-report | set, metric, forbid | `product.items` with verdict `deviate` | `lower(entity) + "\|" + cause`; metric: of the items whose key is `select` and that state an amount, the measured one, else the declared, else the stated (each the first in the report), its `amount.value`; an item with no amount hides none |
| `coverage` | conformance-report | metric | `roundDiv(1000 * checked, in_scope)` (permille) | — |
| `disposition` | triage-note (slice 18) | cost, forbid | `product.disposition` | the label |
| `route` | triage-note (slice 18) | label, forbid | `product.route` | the label |
| `claims` | assessment (0.35.0) | label, forbid | `product.claims` | the claim id, exactly as spelt |
| `judgments` | assessment (0.35.0) | calibration | `product.judgments` | the topic, exactly as spelt |

A metric's value is a whole number in the unit its field gives: `hours`, `minutes` or `permille`.

## The product envelope

A product has a `kind`. A product with no `kind` is an **assessment**, today's product, and `kind: "assessment"` is never written, so every
product made before keeps its hash.

- An **assessment** may state its facts, each citing the cards it rests on: a `verdict` (`hostile`, `benign` or `undetermined`; the
  investigation's answer, not a triage disposition), up to 32 `entities` (`{ role, type, value, cites }`, the role one of `actor`,
  `affected`, `infrastructure` or `context`) and a `window` (`{ from, to, cites }`). The analyst states them with the stage tool
  `propose_facts`, which writes nothing unless the stage's manifest lists it; the sample's stages list it nowhere, so the sample's products
  are unchanged. A draft that states no fact hashes as before.
- A **conformance report** (`kind: "conformance-report"`, with a `variant` such as `coverage`) must carry `items` (at most 64), `coverage`
  (`{ checked, in_scope }`) and `method`. Each item is `{ entity, cause, check, expected, observed, verdict, basis, interval, amount, cites }`:
  its verdict `conform`, `deviate` or `unknown`; its cause one of `gap`, `duplicate`, `coverage`, `skew`, `rename`, `random-mac`,
  `partial`, `other`; and its basis one of three:
  - `measured`: made by the `compare` stage, in code, from the stored results of profile queries;
  - `declared`: made by `compare` from the sources' structured quality notes;
  - `stated`: proposed by the analyst with `propose_item`. A stated item's verdict is `deviate` or `unknown`, it cites at least one card,
    it may not name the key (entity and cause) of a measured item whose verdict differs, nor give an amount on a key a measured or declared
    item holds, and it may not cite a card that is not seen. No model sets the verdict of a measured or a declared item: code copies them
    into the product as they are.

The Narrative lens shows an assessment's facts as lines and a conformance report's items as a table with each item's verdict and basis.

The other envelope names are reserved for the slices that define them, and a product that holds one is refused by the product's shape
check now: `from`, `to`, `audience`, `asks`, `signed_by`, `case_refs`, `derived_from`, `requirement_refs`, `deadline_clock`, `criterion`,
`tenant`, `supersedes` and `version`. (`compartments` is defined since slice 23: see [compartments.md](compartments.md).)

## The profile and compare stages

Two stages run as code, with no model and no tools:

- `profile` proposes a plan in code: one sub-goal per profiled source and one step per **profile pivot** of that source (a pivot of the
  source's own catalogue marked `profile: true`, an aggregate with `group by` over the case window, never offered as a route). Then the run
  waits at the plan gate like any plan: a person accepts it, giving the costly steps a budget or leaving them out. The `research` stage runs
  the accepted steps, so custody, cost, estimates and budgets are the runner's. `profile` itself issues no query. It refuses, with a
  sentence, a window of more buckets (at the bucket size the compare rules read a pivot in) than the pivot's row limit returns (the smaller
  of its query's own `limit` and its source's `max_rows`): its result would be cut, and the buckets past the cut would read as holes.
- `compare` reads every profile result from its stored result blob, never from a card's preview, applies the stage's rules (`gap`,
  `coverage`, `duplicate`, and the declared notes when `declared: true`) and commits one card of items, titled "Conformance compared in
  code" in every case (the counts are in its body), so a script can cite it by that title. A `gap` rule counts rows in buckets of
  `bucket_ms` on UTC bucket boundaries (as the pivots' UTC labels are) and makes a deviate item of each run of buckets under `min`, clipped
  to the window; a bucket the window cuts short needs `min` pro-rated to its part inside the window. With `from_hour` and `to_hour` (whole
  UTC hours, the bucket dividing an hour) only the buckets that start in those hours are checked, so a source that is quiet at night by
  design has no gap there. A `duplicate` rule reads a profile that counts, per bucket of `bucket_ms`, the rows written more than once, and
  makes a deviate item of each run of buckets whose count is over 0 (pivot v0.4.1's synthetic `dns_duplicate_keys` gives one such row per
  hour, so no duplicate is lost to a row limit). A `coverage` rule makes one deviate item per missing value, or, past 8 of them, one item
  listing them with their count as its amount, so a root with many sites still fits a report. A declared note with dates is an item only in
  a window it overlaps, clipped to it. A rule whose step did not run gives its entity an `unknown` item with cause `other` ("not measured"),
  not a conform; so does one whose result is partial or holds as many rows as its row limit, since rows past a cut are no gap. The rules,
  the declared notes and the results it read (with each one's row limit and partial reason) are recorded in one blob the card names
  (`derived.inputs`), and the bytes of the compare stage manifest the run's loop bound beside it (`derived.manifest`), so a replay writes
  the same card and `bun run verify` recomputes it, checks that every accepted, finished profile step is among the results, and that the
  rules are the bound manifest's (`compare: ok, N cards recomputed`, or `compare: BROKEN` with the card and the first difference).

The synthetic company's `source-health` loop uses them; see [synthetic-company.md](synthetic-company.md).

## What comes next

- **Signers** come in slice 17: who signs a product (`signed_by`) and simulated sign-offs. No persona signs anything in slice 16.
- **The triage note** is slice 18's: a product kind (`triage-note`) with a `disposition` (`fp`, `benign-tp`, `tp-escalate`, `duplicate` or
  `needs-info`) and a `route`; [triage.md](triage.md) says what it holds. Its disposition is scored by a **`cost` part**, not by a `label` part with a
  `credit` row and a `forbid`: a label's credit is weighed inside its own weight (an `fp` called `tp-escalate` would lose a share of that part, not
  three hundred points), and a forbid is all or nothing (a true alert called `needs-info` costs 500, which a forbid cannot say). A cost part carries
  its matrix row (the cost of each wrong disposition, 0 to 1000) and scales the whole task: `score = roundDiv(base × (1000 − cost), 1000)`, where
  `base` is today's score over the claims and the weighted parts (1000 when nothing else counts). An answer with no `cost` part scores as it always did.
- Later slices add the scorers left out here (ranking, calibration), the scope and leakage hard fails (the custody hard fail is below), and decide
  whether a penalty below zero is allowed.

## The effect label and its parts (slice 25)

A verification assessment (effect-verify, #51) carries an `effect` label: `verified`, `partial`, `failed` or `side-effects`. The Judge scores it from the effect table and the case's recorded actions, never from the model's words (`src/synth/effects-answer.ts`). Its parts are `label` on `effect` (weight 60), a set on `items` for residual targets that still show harm after the action, and a forbid on collateral-only targets named as residual. A change case (#50) scores a set on the action targets that stop a harm beat, and a hard forbid on an action whose target is in no stop clause (a false containment). See `docs/effects.md`.

## Investigative items and custody (slice 24)

On an investigative assessment (the variant `investigative`), `items` is scored by element: a set's key is `element:<name>` for an element of the offence, `weak-link:<name>` for a weak link, and the lower-cased entity for any other item. Only deviating items count.

**KNOWN LIMIT.** The `elements` and `weak-link` set parts both score the whole `items` list, so the weak-link part scores low (F1 about 0.33) even when the weak link is disclosed.

**Custody.** An output that carries `custody` (a lineage problem found by `lineageProblems`, see [evidence.md](evidence.md)) scores 0 with the reason `custody`. It is a ledger fact, not truth.

## Control and closure parts (slice 21)

A control case's answer uses the same two parts: `set` (the deviating `control|entity` items the truth file holds) and `forbid` (a planted-false claim that the closure check must not report `conform`). No new scorer and no new field name was needed. A waiver is not scored: it is a person's decision, and verify and the acceptance test assert it instead. The closure truth is partly circular (see [registers.md](registers.md)).
