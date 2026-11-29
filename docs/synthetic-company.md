# A synthetic company

A synthetic setup is a workbench of its own over an invented company: a fake lake with its noise, its mess and nine planted storylines, a
root over that lake, and a ground truth for each storyline kept where no query and no model can reach it. It exists to practise
investigations and to measure loops against answers that are known. Everything in it is synthetic: its people, hosts, vendors and domains
(`*.example`) are invented, its outside addresses are in the documentation ranges, and its internal addresses are computed by the generator
and never written out. The commands are in the README's section "A synthetic company"; what keeps it apart from your own data is in
[security-notes.md](security-notes.md).

`<synth>` below is the folder a setup is built in, `<data>` its data folder (`<synth>/data`), `<repo>` this repository and `<lake>` your own
lake, which nothing here touches.

## What a setup holds

`bun run synth build <synth> --scripted` (or `--base-url URL --model ID`) builds, in a new or empty folder outside `<repo>`:

- `<synth>/lake.sqlite`: the lake, one SQLite file whose `_lake_meta` says `kind = pivot-synthetic-lake` and `format = 1`, with the
  parameters and a digest of its rows. The same parameters give the same file.
- `<synth>/root/`: pivot's synthetic catalogue (thirteen `fakeathena` sources, their pivots and profile pivots, eleven observable types (`source` among them), four inventories, the
  declared mess as quality notes), the generic half of the sample (context, checks, stages, the loops `investigation` and `improve`), every
  stage pointed at the setup's model, then this repository's `synth/root/` over it: the five storyline case types and `source-gap`, the objective
  of a synthetic case, the seed loop `synth-seed` and the loop `source-health` with its stages. The investigation loop's assemble stage
  there lists `propose_facts`, so the analyst can state a verdict, entities and a window.
- `<synth>/truth/`: one ground-truth file a storyline (`<storyline>.json`), one a week of the sources' health
  (`source-health-<k>.json`, k from 1, at most 5) and `mess.json`. Never inside the root.
- `<synth>/data/`, `<synth>/config.yaml` (its own data folder, its one trusted root, port 4757) and `<synth>/synth.json`, which says the
  folder is a synthetic setup and which every other form of `bun run synth` looks for.

The build refuses a folder that is not empty, a folder inside `<repo>`, and a folder that is, holds or sits inside any folder of the
configuration the workbench would load with no `--config` (the data folder, a root, the case store, the loop store, the imports folder, a
memory folder, the staged folder). It fails closed: when that configuration is named (by `RESEARCH_WORKBENCH_CONFIG` or the home's file)
but does not load, the build is refused, naming it, rather than built anywhere. Every other form refuses a setup whose configuration puts
its data folder, a root, a store, the imports or the staged folder outside the setup's own folder.

## The thirteen sources

One table each, all in the one lake file. Seven are costly, five are free, and one bills a fixed price a lookup.

| Source | Table | What it is for | Cost |
|---|---|---|---|
| `signins` | `signins` | Every sign-in to the company's applications: who, from where, whether it worked and whether it passed MFA. | costly |
| `groups` | `group_members` | Which directory groups each account belongs to, and since when. | free |
| `process` | `process_start` | Every program the endpoint agent saw start on a host, with its command line and hash. | costly |
| `dns` | `dns` | The names clients asked the resolvers for, on the corporate and the guest networks, and what came back. | costly |
| `proxy` | `proxy` | The web requests workstations made through the proxy: who, to where, how much each way. | costly |
| `flows` | `flows` | The connections the firewalls saw: from where, to where, on which port and how much. | costly |
| `dhcp` | `dhcp_leases` | The addresses the DHCP servers handed out, to which MAC and under which host name. | free |
| `wifi` | `wifi_events` | The WiFi controllers' connect and disconnect events, naming the device and the access point. | free |
| `email` | `email` | The mail the gateway handled: sender, recipient, subject, link, attachment and what it did. | costly |
| `cloud` | `cloud_audit` | The calls made to the company's cloud account: who, what action, on what, from where. | costly |
| `vulns` | `vuln_findings` | What the weekly vulnerability scan found on each host. | free |
| `assets` | `assets` | Every corporate host: its name, address, MAC, owner, site and role. | free |
| `reputation` | `reputation` | What third-party feeds say about outside addresses, domains and hashes. | 0.002 USD a lookup |

The event tables are guarded as a lake's are: one select, alone, whose where clause begins with the time column against the request's two
window ends. `groups` and `assets` have no time column. Every column has field notes (what it means and what else it reveals). The lake
speaks SQLite's SQL; a statement written for another engine is refused, not translated.

## The nine storylines

Each storyline is a case of one of five case types. They are listed here by id only: a storyline's title, and whether it is malicious or a
benign look-alike, are its answer.

| Storyline | Case type |
|---|---|
| `password-spray` | `suspicious-signin` |
| `vpn-travel` | `suspicious-signin` |
| `phish-chain` | `suspicious-process` |
| `crypto-miner` | `suspicious-process` |
| `it-admin` | `suspicious-process` |
| `insider-exfil` | `large-transfer` |
| `backup-job` | `large-transfer` |
| `smart-tv` | `unknown-device` |
| `cloud-key` | `cloud-activity` |

Several are look-alikes of one another on purpose: a case type holds both a harmful story and a harmless one where it can. An id says
what its case will be found to be as surely as a verdict does, so nothing an investigating agent sees names one: a case's why is
`synthetic task, seed N`, and its title, question, starting values, window and objective come from the storyline's public task. Every
command but `show --reveal` names a storyline by a neutral label, `story-1` to `story-9`, numbered in the order of the SHA-256 of
`<seed>:<id>`: fixed for a setup, and neither the ids' order nor grouped by verdict. `bun run synth build`, `show`, `tasks`, `seed-tasks`
and `answer` print labels, case types, counts and the cases each became, never an id, a verdict or a title; why a storyline was left out
is told by `--reveal` too, since the reason may name a cast role. `tasks` and `seed-tasks` take `--only story-2,story-5`; an id there is
refused in the sentence an unknown label gets, so no ordinary output confirms which ids a setup holds. (`build --only` takes ids: it
chooses what is placed, before there are labels.) `bun run synth show --config <synth>/config.yaml --reveal` maps each label to its id,
verdict, title and truth summary, after a warning line that this spoils the cases: do not show it to whoever works them. The id is kept
otherwise only in `<data>/synth-truth/index.json`, beside the cases, which no agent reads.

## The mess

Real logs are messy, and so is the lake. Seven rules change the noise, each recorded in `<synth>/truth/mess.json`:

- **Declared** (each a quality note in its source's manifest, so an agent can read it): a six-hour logging gap in `proxy`; a four-hour
  window of `dns` written twice; no `flows` collected at the last site (partial coverage); the WiFi controllers' clocks seven minutes fast.
- **Declared as completeness**: DNS is complete for the corporate networks and partial for the guest network. The root says so where pivot
  says completeness, with two inventories (`dns-corp`, complete, with its basis; `dns-guest`, not complete) and a pivot for each.
- **Not declared**, because finding them is the work: a workstation renamed half-way through the period (the asset list holds only its new
  name), and a device that shows a new randomised MAC each day on `dhcp` and `wifi`.

The mess never removes a storyline's own evidence, unless the storyline names the rule under `mess:` on purpose, and then its ground truth
says so.

## Source health: a conformance report scored against the mess

The mess is also a task. pivot turns its record into one ground truth a 7-day window of the period (the last one shorter, at most 5; a tiny
setup has one), `<synth>/truth/source-health-<k>.json`, of format 2 and kind `source-health`. Its task is of the case type `source-gap`,
with no starting value, and its question names the window and nothing the mess did. `bun run synth tasks` makes a case for each, labelled
`health-<k>` (a neutral label: a week number says nothing of what went wrong), and `--only health-1` takes one.

Such a case is worked by the loop `source-health`, which ships only in this repository's synthetic overlay (`synth/root/`), never for a
real lake:

1. `profile` proposes a plan in code: one step per profile pivot of each profiled source, an aggregate over the case window (rows an hour,
   duplicated rows an hour, flows per site). It waits at the plan gate for you. A costly source's steps run only with the budget you give them.
2. `research` runs the steps you accepted, through the runner, as any plan's.
3. `compare` reads the stored results and the sources' quality notes and makes the items in code, into one card titled "Conformance
   compared in code": a gap in a source's rows over its own cadence (a day with no row; the vulnerability scan's week; the proxy's working
   hours, 07:00 to 19:00 UTC, by the hour, since it writes nothing at night), a site with no flows, a run of hours with duplicated rows, each declared note. A
   rule whose step did not run gives its source an `unknown` item, "not measured".
4. `assemble-report` makes a **conformance report**: code copies the measured and declared items in, and the analyst may add items it
   found itself (`propose_item`): a rename, a randomised MAC, a partial source, none of which is declared.
5. `checks` and `publish`, as in any loop.

Its known answer holds one item per mess rule, keyed `<source>|<cause>`, with the interval of a gap or a duplicate clipped to the week. It
is scored by parts: the deviating items as a set (by F-beta, a gap's interval paired by overlap), the gap's length in hours and the clock
skew in minutes as metrics, and the claims beside them. What the parts are is in [known-answers.md](known-answers.md).

Probes measure only the free sources (a probe child's plan gate accepts free steps only), so the declared defects of the costly sources
reach a probe's report as declared items, not measured ones, and what the improve loop can tune is finding the undeclared defects and the
rules over the free sources.

## How a query is priced

`fakeathena` bills as a scanning lake does, by the simulated bytes a statement reads. Each day partition of a table weighs `rows * row_bytes *
scale` (scale 50000 by default). For a statement:

1. The days read are those the request's window touches, from `window.from` to the last millisecond before `window.to`; an open end reads
   every day. A table with no time column is one partition.
2. Of each table it names, the share read is the columns it names as whole words over all the table's columns (`select *` names them all;
   at least one).
3. `bytes_scanned = ceil(partition bytes * named columns / all columns)`, summed over the tables; `billed = max(bytes_scanned, 10 000 000)`.
4. `usd = round(billed * 5 / 1 000 000 000 000 * 1 000 000) / 1 000 000`: 5 USD a terabyte (10^12 bytes), at least 10 MB a query, rounded
   once to a millionth of a dollar. A source may set its own `cost.per_tb`. `reputation` costs `cost.per_lookup` (0.002 USD) a query,
   whatever it scans.

A worked example. A table has 10 columns, and each of its day partitions weighs 50 000 000 000 simulated bytes. A statement that names 4 of
its columns, over a window of 3 days, scans 3 × 50 000 000 000 × 4 / 10 = 60 000 000 000 bytes. That is over the 10 000 000 minimum, so it
is billed as it is: 60 000 000 000 × 5 / 1 000 000 000 000 = 0.3 USD. The same statement over one day costs 0.1 USD; one that scans
2 000 000 bytes is billed 10 000 000 and costs 0.00005 USD.

An estimate is a query of its own, `EXPLAIN (TYPE IO, FORMAT JSON) <statement>`, issued and recorded by the runner (purpose `estimate`) and
answered from the lake's partition list without running the statement. So a costly step at the plan gate shows its price in USD before
anything runs, a narrower window shows a lower price, and the price a result reports is the price that was estimated. Every stored result
holds what it scanned (`stats` beside its columns and rows). A step on a costly source waits for the budget you give it at the plan gate, and
a budget below the estimate runs nothing.

## The org, its personas and the review loops

A setup built from slice 17 names `user: synth-person` and `org: acme` in its configuration (one built before keeps its configuration
and runs the small-org default). `acme` (`synth/root/orgs/acme.yaml`) is a tiered, synthetic org: a SOC (L1, L2, L3 and a shift lead), a
CSIRT, CTI, GRC (assessor, security manager, authorizing official), architecture, an executive and a business system owner, each seat
acting as the seat kinds its NICE work roles justify. `synth-person` holds `soc-l2`, `ir-lead` and `assessor`; the other seats are played
by personas (`persona-l1`, `persona-l3`, `persona-shift`, `persona-forensics`, `persona-cti`, `persona-secmgr`, `persona-ao`,
`persona-architect`, `persona-ea`, `persona-ciso`, `persona-sysowner`). In the tiered file the investigation loop's publish gate needs
one soc-analyst and the author may sign; a test copies a swarm variant over it (pods of peers, `not-author` added), with the loops unchanged.

The overlay adds three review-only loops, `authorize-system`, `risk-decision` and `design-review`: frame, assemble a decision record,
checks, and a decision gate, with no plan, no research and no lake query. Their inputs are synthetic package documents (an ATO package, a
risk-exception request, a design document), copied by the build to `<synth>/documents/` and given as the person's statements.
`bun run synth reviews --config <synth>/config.yaml` (with the server stopped) makes one case per loop, each requested by
`persona-sysowner`, with its package added by `synth-person`. Work it to its gate; the separation-of-duties clauses stop `synth-person`,
who wrote the statements, and `bun run synth sign CASE-N --persona persona-ao --option ID --config <synth>/config.yaml` (with
`--condition` and `--expiry` where the option asks) makes a persona sign. design-review's board needs two personas. Every persona's
sign-off and the publication it completes are `simulated`: reported apart by verify, never counted, and refused by a workbench that is
not synthetic. The org file and the rules are in [seats.md](seats.md).

## Where the ground truth is kept, and who may read it

- The build writes it to `<synth>/truth/`, beside the lake and the root, never in either: no query and no root file reaches it.
- `bun run synth tasks` makes a case for each storyline's public task (its title, question, starting values and window; the title starts
  with `[synthetic] `, the marking is `TLP:GREEN` unless `--marking` says otherwise, and the case carries the setup's objective, which names no
  verdict and no storyline). It writes that storyline's truth to `<data>/synth-truth/<case>/ground-truth.json`, with the case's id and the hash
  of its first entry. That is beside the cases folder, not in the case's own folder, so the truth never travels in a case file.
- `bun run synth answer CASE-N` reads that file, checks it was written for this very case, and sets the known answer of the case's latest
  published product, as you, through the same `setKnownAnswer` that `bun run improve answer` uses.
- Only `src/synth/tasks.ts`, `answer.ts` and `seed.ts` read a ground truth, and only a person's command runs them. No stage, agent, server
  route or page imports `src/synth/`. From then on the truth is a known answer like any other: the improve loop's Judge is the one stage that
  reads it, after the choice is made.

## What a seeded task is, and why its product judges nothing

`bun run synth seed-tasks` makes, for each storyline, a case of the loop `synth-seed` (Frame, Plan, Research, Assemble, Checks, Publish) on a
scripted model whose script the build wrote from each storyline's public task alone. The plan has one free lookup on the storyline's seed
route; the command accepts the plan with no budget and approves the product, as you, through the engine calls `investigate accept-plan` and
`investigate approve` use. Then it sets the known answer from the truth. So each storyline has a published case with a known answer: a task
the improve loop can select, at once, with nothing costly run.

The product says only that the lookup was run, and judges nothing (`roughly even chance`, `low`). It is deliberately not the answer: the
improve loop's Select copies a task's published product into what Propose is told, so a product that stated the truth would hand it to a
model. The known answer alone holds the truth.

A week of source health is seeded on the loop `source-health` instead: you set its agent stages to the scripted model `synth-seed` for the
case, the plan is accepted in its free steps only, with no budget, so only free sources are measured, and the product holds code's measured
and declared items and no stated one, never the truth, with one finding that judges nothing and cites the compare card by its title.

## How to add a storyline

A storyline is one YAML file in pivot's `synth/storylines/` (`kind: storyline`), and needs no code:

- `id`, `title`, `malicious`, `case_type` (one of the five), `span_days` and `start` (`earliest`, `latest` as fractions of the period, and
  an `hour`);
- a `cast` drawn from the company (`pick: user | host | site | external_address | external_domain | access_point | new_device | sha256`,
  with `where`, `count` and `distinct_from`), named by role, never by an address;
- `events`: a table, a time as an offset from the storyline's start, an optional `repeat`, and a row of templates such as
  `{{victim.account}}` (a host or new device also has `{{<member>.mac_tail}}`);
- optionally `quiet:` (a cast member and the days the noise writes no row for it in the named tables) and `mess:` (a drop rule it opts into,
  which its truth must then name);
- a `task`: what the analyst is asked (title, question, starting values, window, the type wanted, and a free `seed_route`);
- a `truth`: summary, entities and expected findings, each with a likelihood term and a confidence, within the limits of a known answer
  (600 characters, 12 findings, 300 characters a claim).
- under `truth.parts`, its scored parts, templated like the findings: a `verdict` label that agrees with `malicious` (a malicious
  storyline adds a `forbid` on `benign`; a benign one gives `undetermined` some credit), an `entities` set drawn from its rendered
  entities, and a `window` given as offsets from its start (`{ from: "+00:10:00", to: "+01:00:00" }`) that lies within its events' span
  plus the slack. pivot checks them when the storyline loads and when it is placed.

pivot checks a storyline when it loads, so an answer is never refused later. A storyline longer than the period is left out of a build and
named in its report. In the workbench its `case_type` must be one of the five storyline case types of `synth/root/case-types.yaml` (`source-gap` is the
source-health tasks' own): a build checks that the root has them.
