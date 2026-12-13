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
  stage pointed at the setup's model, then this repository's `synth/root/` over it: the seven storyline case types (the generic layout's five, `web-attack` and `blocked-connection`) and `source-gap`, the objective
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

## The stack layout: the same company in a security stack's shape

Everything above is the **generic** layout, the default. `bun run synth build <synth> --scripted --layout stack` builds the same invented
company in a second shape, pivot's **stack** layout (pivot v0.6.0 and later): the tables, catalogue, storylines and mess of a security stack
of Wazuh (manager, archive and OpenSearch alert index), Windows Event Log and Sysmon, auditd, Zeek and Suricata sensors, a Caddy web front
behind a SafeLine-style WAF, a honeypot, UniFi gateways sending CEF, and an OCSF copy of it all. `--layout generic` and no flag build what
they built before, byte for byte; `layout: "stack"` is kept in `synth.json`'s parameters and in the lake's catalog, so `synth show` says
which layout a setup is. A stack setup's root is pivot's stack catalogue, then this repository's `synth/root/`, then
`synth/layouts/stack/` over it (the source-health compare rules and profile below); a compare rule that names a pivot the root does not have
is refused at build, naming it, and no folder is left.

**What it mirrors: six sources, thirteen tables.** SQLite has no schemas, so a Trino `<schema>.<table>` is written `<schema>_<table>`.

| Source | Tables | What it is for | Cost |
|---|---|---|---|
| `wazuh-archive` | `wazuh_events` | The manager's archive: every event, `decoder_name` saying which tool wrote it (`windows_eventchannel`, `auditd`, `sshd`, `zeek-conn`, `json` for Suricata and Caddy, `unifi-cef` …), the tool's own fields in `data_json`, the original line in `full_log`. The firewall is here, not a table of its own: UniFi's CEF extensions are in `full_log`. | costly |
| `wazuh-alerts` | `wazuh_alerts` | The OpenSearch alert index, its dotted fields flattened with `_` (`rule.level` is `rule_level`): the archive's rows at level 3 or more. | costly |
| `ocsf` | `ocsf_authentication`, `ocsf_network_activity`, `ocsf_dns_activity`, `ocsf_http_activity`, `ocsf_file_activity`, `ocsf_detection_finding`, `ocsf_vulnerability_finding` | The OCSF copy: six tables computed from the archive's rows (Linux PAM, SSH and sudo; Zeek connections and Suricata flows; Zeek DNS; Caddy access; auditd watches and integrity checks; integrity and custom-rule findings) and a weekly vulnerability scan of its own. Windows logons are not mapped into `ocsf_authentication`: a Windows sign-in is found in the archive. | costly |
| `honeypot` | `honeypot_events` | Hits on the trap from outside; requests, payloads and credentials are markers only (`<synthetic-payload-NNN>`, `synthpw-…`). | free |
| `safeline` | `safeline_attack_events`, `waf_requests` | The WAF's attack events, with its API's field names and types (`start_at`, `end_at` in epoch seconds, `event_time` the lake's copy of `start_at`); and a per-request log joined by `event_id`, which is modelled, not SafeLine's own. | free |
| `wazuh-agents` | `wazuh_agents` | Wazuh's agent list, modelled: every host with an agent, its address, MAC, OS, group, site and status. The complete host inventory; it has no owner column, so who uses a host is found from its logons. | free |

Every stack table has its tool's own time column (`event_timestamp`, `timestamp`, `time`, `event_time`) and no `dt`. JSON columns hold
canonical JSON of at most 4000 characters a cell; the stack's pivots read them with SQLite's `json_extract(data_json, '$.win.eventdata.targetUserName')`,
whose Trino spelling is `json_extract_scalar`; `json_each` and every table-valued function are refused by the plan check. The alert index and
the six derived OCSF tables follow the archive, after the storylines and the mess, so one event is in three places and an archive defect
shows downstream too. A stack lake's catalog is format 2: each column has a simulated width, and a statement pays the share of a partition
its named columns weigh, so one that reads `data_json` pays most of a day of the archive and one that names a few narrow columns pays a few
per cent. The rule ids (100100 to 100909), the agent list, the per-request WAF log and UniFi's client-event extensions are modelled; every
host, account, address, domain, path, signature (`SYNTH …`) and CVE (`CVE-2099-NNNN`) is invented.

**Its storylines and case types.** Eleven storylines. Seven keep their generic ids and stories on the stack's tables; `ssh-key` (a leaked
deploy key used over SSH from outside) and `travel-ssh` (an administrator signing in over SSH from a hotel address) take the places of
`cloud-key` and `vpn-travel`, as the stack has no cloud audit and no VPN log; and two are new, of two new case types: `waf-burst`, of
case type `web-attack` (a WAF and a web front's answers) and `firewall-beacon`, of `blocked-connection` (a host trying to reach what the firewall stops). No storyline id is a case
type, so a case record, which names its type, names no storyline. As in the generic layout they are
listed by id only, and every command but `show --reveal` names them by label.

| Storyline | Case type |
|---|---|
| `password-spray`, `ssh-key`, `travel-ssh` | `suspicious-signin` |
| `phish-chain`, `crypto-miner`, `it-admin` | `suspicious-process` |
| `insider-exfil`, `backup-job` | `large-transfer` |
| `smart-tv` | `unknown-device` |
| `waf-burst` | `web-attack` |
| `firewall-beacon` | `blocked-connection` |

**Its mess and its source health.** The seven mess rules keep their names with the stack's effects: a six-hour sensor outage (no Zeek or
Suricata row; declared by `wazuh-archive` and `ocsf`, with its hours), the last site's sensor never connected, UniFi's own clock seven
minutes ahead, a renamed workstation, a wireless client with a new randomised MAC each day, partial guest DNS (inventories `zeek-dns-corp`
and `zeek-dns-guest`), and a re-sent sensor buffer whose copies differ from their originals only in `ingested_at`. The health week's case
(`health-<k>`, of the type `source-gap`) is worked by the same loop `source-health`, whose compare rules in a stack setup are the stack's:
a gap rule per profile pivot that reads the pivot's `row_count` at its source's cadence (the archive's every row of every decoder, the
alert index, each OCSF table, the honeypot, the WAF's events and requests, a day with no row being the gap; the vulnerability scan by the
week), coverage of `ocsf_network_sensor_daily`'s sites against `wazuh_agents_sites` (a site with agents and no network activity), and
duplicates from `wazuh_events_duplicate_keys`, which counts rows equal but for `ingested_at`. The sensor outage is declared, not measured:
it leaves the archive's other decoders writing, so no row count shows it; `wazuh-archive` and `ocsf` declare it in their notes, and compare
copies those in with their hours, so the known answer's gap-hours and skew-minutes are scored from them. The re-sent buffer is declared by
both sources too (`sensor-resend-duplicates` and `ocsf-sensor-resend-duplicates`, over the same window), so `ocsf|duplicate` is found as
`wazuh-archive|duplicate` is. Partial guest DNS (declared by inventories, which no compare rule reads) and the renamed workstation are
left for the analyst to state.

**A known limit: weekly buckets.** compare counts buckets on UTC boundaries from the epoch, so a week bucket starts on a Thursday, not on
the setup's `--start`, while the stack's vulnerability scan runs every seventh day from the start. A setup whose `--start` falls on a
Monday, Tuesday or Wednesday can therefore have a week bucket at the edge of the window that holds no scan day: a false weekly gap on
`ocsf_vulnerability_finding`, though the scan never missed a week. The bucket
alignment is kept as it is, as the generic setup's pinned answers depend on it; read a lone weekly vulnerability gap against the scan's
own days before calling it one.

**Seeding a stack setup.** A stack setup's seed loop is the stack layout's own (`synth/layouts/stack/loops/synth-seed.yaml`), naming the
stack sources its seed routes read rather than the generic ones. `synth seed-tasks` seeds each stack storyline on its seed route as it does a generic one, but most stack routes
read a costly source (the archive or OCSF), so a seed's costly step is accepted with a budget of 1 USD, as you give one at the plan gate; a
seeded lookup over a task's window costs a small part of it. The health week is seeded in its free steps only, as before.

**The size of the seed script.** The registry reads a manifest file of at most 1 MiB, and the seed script holds the turns of every queue item (about 7 KB
each, written out), so a setup with a large queue (a hardened one, or many users and days) would not load. The build writes the script plain when it
fits the limit (every setup that loaded before, unchanged); else compact, a queue item's turns being one shared template (`templates`) and the
item's values (`use`, `with`), which the loader expands to the very same turns (a hardened 40-user, 28-day, org setup: 2.7 MB plain, about 320 KB compact);
and when even that is over, split over part files `synth-seed-2.yaml`, ... (`part_of: synth-seed`), each under 900,000 bytes and read together in order. The
files may hold 16 MiB together; beyond that the build is refused, and the loader leaves the script out, with a sentence that names the size.

**Three worked pivots** (the values are the synthetic company's):

- *A WAF event to what got through.* `address_to_waf_events` (the WAF's attack events from an outside address in `203.0.113.0/24`: the
  event id, the site, how many requests it denied and passed) → `waf_event_to_requests` (the requests of that event: each URL, attack type
  and action) → `url_to_web_requests` (Caddy's access log through OCSF HTTP: who asked for a passed URL and what it answered).
- *A process to its connection on the wire.* `host_to_processes` (Sysmon 1 on `ws-1234`: the image, the account, the SHA256, the process
  GUID) → `process_guid_to_network` (Sysmon 3 of that GUID: where it connected) → `address_conns_in` (OCSF network activity towards that
  address, with each flow's Community ID) → `community_id_to_flows` (the Zeek `conn` row and the Suricata `flow` row of that one connection).
- *A blocked address to the machine behind it.* `address_blocked_from` (UniFi's Blocked by Firewall rows of an internal address: where it
  tried to go) → `address_to_unifi_client` (the client events of the address: its MAC, hostname and access point) → `mac_to_agent` (the
  agent list: the host and its agent).

**The route explorer is now in pivot.** pivot v0.5.0 added `explore`, which plans routes from types alone, ranked by hops or cost; over
the stack's catalogue every single-goal plan between two types completes at five hops. The workbench pins it but does not call it yet: its
planner still names routes of the catalogue's pivots, and every lookup is still the runner's.

### The stack's queue, its ITSM source and its triage truths (slice 18)

A stack setup (and only a stack setup) holds an **L1 queue**: the alerts of `wazuh_alerts` at level 8 or more, grouped per entity within two hours into
items (PATH's `queue.json`; the rules are in [triage.md](triage.md)). Beside the six sources it has a seventh, a *modelled* ITSM, `itsm`: the tables
`itsm_change_request` and `itsm_cmdb_ci`, free to read, with covering change requests for the benign storylines and for the benign lines of background
alerts, and each host's business criticality in the CMDB, which decides whether a hostile item routes to `incident-response` or to `investigation`. The
build adds background lines so that no rule fires only on a storyline's rows: every rule that fires on a storyline also fires on at least two background
rows.

Each item has a **triage truth**, `<synth>/truth/triage/<item>.json` (a GroundTruth of kind `triage`, whose id is the item's id), and the index
`<synth>/truth/triage/queue.json`; both are beside the root, never in it, and no lake column holds a disposition, a line or a storyline. The truth holds a
`cost` part on the disposition, a `route` label part and, for a hostile item, an `entities` set. The truths are read by `synth triage`, `synth seed-tasks
--triage` (which also reads the dispositions, to stratify) and `synth queue`, and by `show --reveal`. A generic setup has none of it: no queue, no
ITSM tables, no `intake-triage` loop, no `alert-triage` case type; it is built byte for byte as before. A stack setup built before slice 18 keeps working as
built (no queue, eleven case types).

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

The org a stack setup can be built with (`--org`, and `--variants`), its modelled people tables, its three owner seats and its scoring commands are in [org-data.md](org-data.md).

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

A storyline is one YAML file in pivot's `synth/storylines/` (`kind: storyline`; a stack storyline is in `synth/storylines-stack/`, and
names an event kind such as `caddy.access` or `unifi.blocked` with its fields, rendered by the code the noise uses, or a plain-row table),
and needs no code:

- `id`, `title`, `malicious`, `case_type` (one of the storyline case types), `span_days` and `start` (`earliest`, `latest` as fractions of the period, and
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
named in its report. In the workbench its `case_type` must be one of the seven storyline case types of `synth/root/case-types.yaml` (`source-gap` is the
source-health tasks' own): a build checks that the root has them.

## The controls month (slice 21)

In a stack setup the simulated month has a controls part: a granted exception whose expiry (day 13) reopens a case through the trigger machinery, plan-of-action items opened from risk decisions, claims that items are fixed (one false claim is rejected, one true claim closes by measurement, one closes by a recorded attestation that `verify` prints as `OVERRULED`). The claims are planted by a person's command:

```bash
bun run synth claims --plant N --config <dir>/config.yaml
```

Its public file is `<setup>/claims.json`; the truth of each claim is kept beside the cases and read only by `bun run synth answer`. The closure truth is partly circular, as [registers.md](registers.md) explains. Nothing in the month is a person's signature: personas pass the gates of the synthetic month and every such entry is recorded `simulated`.


## Build and use a setup

A **synthetic setup** is a whole workbench over an invented company: pivot's fake lake (a month of thirteen log sources, with their noise,
their mess and nine planted storylines), a root over it, and the ground truth of each storyline. It is for practising investigations and for
giving the improve loop tasks whose answers are known. It shares nothing with your own setup: it is built in a folder of its own, with its
own data folder, its one trusted root and its own configuration, and it never reads or writes `<lake>`, your data folder, your roots or your
configuration. Everything in it is synthetic. What is in it, how a query is priced and where its answers are kept is in
[docs/synthetic-company.md](synthetic-company.md).

Build one in a new or empty folder `<synth>` outside `<repo>`, on the scripted model or on a model of yours:

```bash
bun run synth build <synth> --scripted
bun run synth build <synth> --base-url http://127.0.0.1:1234/v1 --model example/model-a
```

`--layout stack` builds the same company in pivot's second shape, a security stack's: a Wazuh archive (`wazuh_events`, with the UniFi
firewall's CEF lines in it), the OpenSearch alert index (`wazuh_alerts`), seven OCSF tables, a SafeLine-style WAF (`safeline_attack_events`
and a modelled `waf_requests`), a honeypot (`honeypot_events`) and Wazuh's agent list (`wazuh_agents`), six sources in all, with eleven
storylines, two of them of the case types `web-attack` and `blocked-connection`. With no flag, or `--layout generic`, the build is the one
above, unchanged:

```bash
bun run synth build <synth> --scripted --layout stack
```

Its pivots read the tools' JSON with SQLite's `json_extract` (Trino spells it `json_extract_scalar`), its health week is compared over the
stack's own profile pivots, and a stack seed's costly step is accepted with a budget; what each table mirrors, its storylines, its mess and
three worked pivots are in [docs/synthetic-company.md](synthetic-company.md#the-stack-layout-the-same-company-in-a-security-stacks-shape).

**Alert triage.** A stack setup also holds an L1 queue (the alerts at level 8 or more, grouped per entity within two hours), a modelled ITSM source
(changes and a CMDB) and loop #1, `intake-triage`, of the case type `alert-triage`. The analyst drafts a **`triage-note`** with the stage tool
`propose_disposition` (a disposition and a route; code fills the alerts it disposes and the seats its route reaches), a `soc-analyst` seat signs the
publish gate, and the note is scored in code by the **`cost` scorer**: a true alert called false costs the whole task, a false one called true a part
of it. `bun run synth triage` makes the queue's cases in time order, blind to what is true of them; `bun run synth seed-tasks --triage` seeds a
stratified blind sample for an improve run; `bun run synth queue --score` prints the class-balanced score; and the **queue view** (`#/queue`) lists the
triage cases with their disposition, route and seats once published. A generic setup has none of it. What it is and how it is scored is in
[docs/triage.md](triage.md).

The build refuses a folder that is not empty, a folder inside this repository, and a folder that is, holds or sits inside the data folder, a
root or a store of the configuration the workbench would load with no `--config`, and it fails closed: when that configuration is named
but does not load, the build is refused, naming it. It prints the tables with their simulated sizes and the storylines placed by a neutral
label (`story-1` … `story-9`) and case type, never an id, a title or whether one is malicious: an agent working a case is never told which
storyline it is. A `--scripted` setup's stages name the scripted model `synth-run`,
which is not shipped: write `<synth>/root/scripts/synth-run.yaml` before a run. Every other form takes the setup's own configuration and
refuses one with no `synth.json` beside it, so a synthetic case is never made in your data folder:

```bash
bun run serve --config <synth>/config.yaml
bun run synth tasks --config <synth>/config.yaml
bun run synth answer CASE-1 --config <synth>/config.yaml
bun run synth seed-tasks --config <synth>/config.yaml
bun run improve start investigation --type suspicious-signin --marking TLP:GREEN --config <synth>/config.yaml
```

`serve` opens the setup on port 4757. `synth tasks` (with the server stopped) makes a case for each storyline's task, titled `[synthetic] …`,
of its case type, marked `TLP:GREEN`, and puts its ground truth beside the cases folder, at `<data>/synth-truth/<case>/ground-truth.json`.
Work the case as any other; once it is published, `synth answer` sets its known answer from that truth, as you. `synth seed-tasks` makes, for
each storyline, a case of the scripted seed loop `synth-seed`, accepts its plan with no budget, approves its product and sets its known answer:
a task for the improve loop at once, with nothing costly run. Its product judges nothing (it is not the answer, so Propose is never shown the
truth). `improve start` then tries changed versions of the investigation loop against those tasks. `bun run synth show --config
<synth>/config.yaml` prints the setup and the case each storyline label became; `tasks --only story-2` and `seed-tasks --only` take labels;
`--reveal` maps each label to its storyline and verdict, and spoils the cases.

**Source health.** Besides the storylines, a setup built with pivot v0.4.0 holds a truth of the sources' own health for each week of the
period (`<synth>/truth/source-health-<k>.json`, at most 5; a tiny setup has one), made from what the mess did. `synth tasks` makes a case of
the type `source-gap` for each, labelled `health-1`, `health-2` …, which the loop `source-health` works: `profile` proposes a plan of aggregate-only
profile queries in code and waits at the plan gate for you, `research` runs what you accept, `compare` turns the stored results and the
sources' quality notes into items in code, and the analyst assembles a **conformance report**: its items, each `conform`, `deviate` or
`unknown`, measured or declared by code or stated by the analyst. Its known answer scores the deviating items as a set, with the gap's hours
and the clock skew's minutes as metrics. `seed-tasks` seeds one with the plan accepted in its free steps only, with no budget, so only the free sources are measured.
What the parts, the envelope and the two stages are is in [docs/known-answers.md](known-answers.md); slice 17 adds signers, slice 18
the triage note's disposition and route.

**What costs money there.** Nothing is real money: the `fakeathena` connector bills in simulated USD, as a scanning lake does. Seven sources
are costly (`signins`, `process`, `dns`, `proxy`, `flows`, `email`, `cloud`): 5 USD a terabyte of the simulated bytes a statement reads, only
the days its window touches and the share of the columns it names, at least 10 MB a query. `reputation` costs 0.002 USD a lookup; `groups`,
`dhcp`, `wifi`, `vulns` and `assets` are free. At the plan gate each costly step shows its estimate in USD, made by an estimate query the
runner records, and waits for the budget you give it; a budget below the estimate runs nothing of it:

```bash
bun run investigate accept-plan CASE-1 --budget s2=0.5 --config <synth>/config.yaml
```

**Sizes.** The default company (30 days, 200 people, 300 hosts, 3 sites) is a lake file of about 1.1 GB whose tables read, at the default
scale, as a few terabytes. The tests build a tiny one (4 days, 12 people, 16 hosts, 2 sites, a twentieth of the volume): a file under 1 MB
whose tables read as about 13 GB. A build is projected first (the rows of each table at their width, times 1.8 for SQLite's overhead), and one
projected over 2 GB is refused before a file is made; take fewer days, hosts, people or less volume.
