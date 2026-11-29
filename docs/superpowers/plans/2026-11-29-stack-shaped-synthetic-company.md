# A stack-shaped synthetic company (pivot v0.6.0) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The synthetic company can be built in the shape of the owner's stack. A build parameter `layout: "stack"` writes a lake whose tables carry the owner's real table and field names (never a real value): the Wazuh archive (`wazuh_events`, one row per event, the decoder's fields in `data_json`: Windows Security and Sysmon, auditd, sshd/pam/sudo, FIM, Suricata EVE, Zeek conn and dns, Caddy access JSON, UniFi CEF with the firewall's extensions in `full_log`), the OpenSearch alert index (`wazuh_alerts`), seven OCSF tables, the honeypot, SafeLine's attack events and a modelled per-request WAF log, and a modelled Wazuh agent list. Its catalogue documents every column and the JSON paths pivots read, and its pivots walk the realistic routes (address → UniFi client → MAC → agent; host → Sysmon process → hash; Zeek ↔ Suricata by community id; WAF event → requests → Caddy). Eleven storylines (the nine ported, two new) write their evidence through the same renderers as the noise; the mess has stack effects; each week's source-health truth names the stack's sources. `layout` absent builds exactly what v0.5.0 builds.

**Architecture:** Two repositories, two parts, one hand-over (as in slices 15 and 16).
- **Part A, pivot v0.6.0** (Tasks 0 to 7), in `<pivot>`, branch `stack-layout` off tag `v0.5.0` (6b149cc). Task 0 pins today's bytes and opens the seam (the parameter, table specs with their own time column and derived tables, catalog format 2 and width-weighted cost). Task 1 writes the stack world, the event-kind renderers and the derivations as pure code. Task 2 makes the thirteen stack tables and their noise. Then three tasks side by side: the catalogue (Task 3), storylines that name event kinds (Task 4), the stack mess and its health truths (Task 5). Task 6 writes the eleven storylines. Task 7 wires the build and the CLI, documents it, and tags `v0.6.0` locally. Nothing is pushed by a task.
- **Part B, the workbench** (Tasks 8 to 10), in `<repo>`, branch `stack-setup`, after the owner pushes `v0.6.0`. The pin moves from `v0.4.1` (across v0.5.0), `synth build --layout stack` builds a stack setup, an overlay for the stack's compare rules and two case types are added, and an acceptance test runs a stack setup end to end on the scripted model.

**Tech Stack:** Bun 1.3.14, TypeScript 7 (strict), `bun test`, `bun:sqlite`. No new dependency.

**Inputs:** the owner's request and rulings (`rulings.md` O1 to O3), the stack field reference (table and field NAMES only; summarised in `global-constraints.md` §Names; it is not copied into either repository beyond those names). Every exact value is in `global-constraints.md`; every decision is a "Ruling:" line in `rulings.md`. Each task's brief is `stack-briefs/task-N-brief.md`.

## Global Constraints

The full list, with every exact value, is `global-constraints.md`. Every task keeps all of it. In short:

- **Names yes, values never.** Real table and field names of the standard tools and the owner's lake may be committed; no real hostname, address, account, MAC, path, policy, signature or count. Synthetic values only: the invented company, the fixed infrastructure names, documentation ranges, computed `10.x`, `*.example`. No exploit content: payloads are markers.
- **Byte identity of the generic layout.** Absent or `generic`, the lake file, digest, root, truth, mess.json, projected bytes and every scan price are those of v0.5.0. Task 0 Step 1 pins them on unmodified code; every later task keeps that test green, unedited.
- **Determinism.** Every draw from `stream(seed, …)` under a stated name; canonical JSON in every JSON column; no clock, no folder, no locale in any byte.
- **Size.** DEFAULT_PARAMS with `layout: "stack"` project at most 1.4 GB; TINY builds at most 8 MB; MAX_LAKE_BYTES unchanged.
- **The explorer is not changed.** The stack catalogue is shaped to pass a stated gate.
- **Tests:** real RED first, then green; `state.skipped` is `[]`; tiny builds in `mkdtempSync` folders; no absolute durations.
- **Process:** no `pgrep`, `until` or `while … grep` waits; no background process; nothing left running; temp folders deleted by exact path; commits by exact path; never pushed.

## How the hard questions are answered

**1. How the lake mirrors the stack.** One SQLite file, thirteen tables in six sources (table in global-constraints):

| source (cost weight) | tables | what it is |
|---|---|---|
| `wazuh-archive` (0.002) | `wazuh_events` | Every event the manager archived: `decoder_name` says which tool; `data_json` holds the decoder's fields under the tool's own names (`win.system`/`win.eventdata`, `audit.*`, EVE's `src_ip`/`dest_ip`/`alert`/`flow`/`dns`/`tls`/`http`, Zeek's `uid`/`community_id`/`srcip`, Caddy's `request.remote_ip`, UniFi's `srcip`/`id`); `full_log` the original line (JSON for JSON sources, the audit line, the sshd line, the CEF line). The big table. |
| `wazuh-alerts` (0.001) | `wazuh_alerts` | The OpenSearch index: the archive rows at level 3 or more, fields flattened (`rule.level` → `rule_level`), with alert `id`, `rule_groups`, `manager_name`. |
| `ocsf` (0.001) | `ocsf_authentication`, `ocsf_network_activity`, `ocsf_dns_activity`, `ocsf_http_activity`, `ocsf_file_activity`, `ocsf_detection_finding`, `ocsf_vulnerability_finding` | The normalised copy: six derived from the archive (as the owner's pipeline does), each with `ocsf_json`; the vulnerability scan has rows of its own (weekly). |
| `honeypot` (0) | `honeypot_events` | Trap hits from outside addresses, credentials and requests (markers only). |
| `safeline` (0) | `safeline_attack_events`, `waf_requests` | SafeLine's attack events (one per attacking ip × host × port session, its API's fields and types, plus the lake's `event_time`), and a modelled per-request log joined by `event_id`. |
| `wazuh-agents` (0) | `wazuh_agents` | Modelled agent list: every host with an agent, its address, MAC, OS, group, site and status. The complete host inventory. |

The firewall is the archive's `unifi-cef` decoder (R8): `Blocked by Firewall` rows carry `UNIFIsrcClientMac`, `UNIFIsrcClientHostname`, `UNIFIdstDomain` and the rest in `full_log`, so one row ties MAC, address, hostname and destination, as in the owner's stack. The derived tables (R7) are computed from the archive's final rows of each day, so one event is in three places and a defect of the archive (a sensor outage) shows in OCSF too.

**2. Today's thirteen tables: kept, not views.** Kept and byte-identical behind `layout` (R1). Views were weighed and refused (R2): a view reads base tables of another source, so the plan check (`planTables`, which sees what a statement opens) would refuse every generic query, the bill would name the wrong table, and the generic rows, drawn per table today, could not stay byte-identical. The workbench's slice 15/16 source-health truths, compare rules, storylines and golden pins depend on today's tables, so a generic setup must not move by one byte; a stack setup is a second, separate shape.

**3. The seam (Task 0).** `TableSpec` gains `time` (default `ts`), `dt` (default: present when partitioned) and `derive` (a base table and a map). `buildLake` takes the table list from `tablesOf(layoutOf(p))` and builds a derived table from the base table's final rows of the same day (held for the day only), keeping the insertion order by name; the indexes are on `(key, time)` and on `time` where there is no `dt`. `writeLakeCatalog` writes format 1 exactly as today when no table has widths, and format 2 (an extra `widths` column) otherwise; `readLakeCatalog` reads both. `scanOf` weights by widths when present (R20). `checkParams` takes `layout` and drops `generic`. Storyline loading takes the layout and checks table and kind names against it.

**4. JSON paths, pivots and field notes.** Each column of each table has a field note (meaning and reveals). `data_json` and `full_log` hold many tools' fields, more than a 200-character note can name, so they are documented three ways: the column's note says which decoders it holds and where the reference is; the catalogue's README (`kind: readme`) has a field reference per decoder, every JSON path pivots read with its meaning; and each pivot projects the paths it reads under an alias (`json_extract(data_json, '$.win.eventdata.targetUserName') as target_user`), declared in `yields` with its type and in the pivot's `columns` notes. Extract rules (at most 8 a field) are the net for raw cells shown in a result: on `data_json` `"srcip":"…"`, `"dest_ip":"…"`, `"destinationIp":"…"`, `"targetUserName":"…"`, `"queryName":"…"`, `SHA256=…`, `"community_id":"…"`, `"sni":"…"`; on `full_log` `src=`, `dst=`, `UNIFIsrcClientMac=`, `UNIFIsrcClientHostname=`, `UNIFIdstDomain=`, sshd's `from <address> port` and `for <account> from`. Sysmon writes hashes in upper case, so the stack's `hash` type accepts either case and pivots compare `lower(…)` (a realistic friction, said in the note). Arrays are matched with `like '%"T1110"%'`.

**5. How each storyline writes its evidence.** A stack storyline is a manifest like today's, whose events name either a plain table (`table:`, for the honeypot, SafeLine, WAF and vulnerability rows) or an event kind (`kind:` with `on:` the agent and `fields:`), rendered by the same `renderKind` the noise uses (R16). Its truth's entities, parts and seed route name stack types and pivots.

| storyline | starts from | evidence (kinds and tables) |
|---|---|---|
| backup-job (benign) | host `srv-bak01`-like server | `auditd.execve` backupd nightly ×3; `sensor.connection` ~48 GB to a benign storage address, long duration, `SF` |
| crypto-miner | host (Linux server) | `ocsf_vulnerability_finding` on it; `auditd.execve` from `/tmp` with rule 100310; `sensor.dns` pool name; `sensor.connection` to the pool every 10 min; `suricata.alert` `SYNTH POLICY coin mining pool login` |
| insider-exfil | account | `winsec.group_member_added` (the insider into a share group); after hours `sysmon.network_connect` and `sensor.tls` to a storage domain; `sensor.connection` large `bytes_out` |
| it-admin (benign) | host | `winsec.logon` type 10 and `winsec.special_logon` on several hosts; `sysmon.process_create` of the deploy tool; `sudo.command` and `auditd.execve` on Linux servers |
| password-spray | address (external) | `honeypot_events` from the address the day before; `sshd.failed` across many accounts on one server, rule 100402 once; `sshd.accepted` for one account; `auditd.execve` by it |
| phish-chain | host (workstation) | `sensor.http` download from the lure domain; `sysmon.file_create` in Downloads; `sysmon.process_create` writer → scripthost (rule 100210) with the hashes; `sysmon.dns_query` and `sysmon.network_connect` to the beacon; `sensor.connection` ×36 every 10 min; `sysmon.process_create` credential tool (100212); `winsec.logon` type 3 on two hosts from the workstation; stager on each |
| smart-tv (benign) | address (guest) | `unifi.wifi_connected` with a new MAC and hostname; `sensor.dns` to vendor names; `sensor.connection`; `unifi.blocked` guest → corp discovery traffic |
| ssh-key (new id) | account (`s.deploy`) | `sshd.accepted` publickey from an outside address at night to a build server; `auditd.execve` archive of a repository; `sensor.connection` upload to the same address |
| travel-ssh (benign, new id) | account (admin) | `sshd.accepted` publickey from a hotel's benign address on three days; ordinary `sudo.command`; `quiet`: the traveller's workstation is silent those days |
| web-attack (new) | address (external) | `safeline_attack_events` (deny 140, pass 3); `waf_requests` with attack types `sqli`, `xss`, `path_traversal`, markers only; `caddy.access` for the three passed (404, 400); `honeypot_events` from the same address earlier |
| firewall-beacon (new) | host (workstation) | `sysmon.process_create` of a new binary from a temp folder (100211); `sysmon.network_connect` tries to an outside address every 5 min; `unifi.blocked` for each, with `UNIFIsrcClientHostname` the workstation; `sensor.connection` with `conn_state` `REJ` |

The OCSF and alert rows of each storyline follow by derivation; its truth's `events` lists them by table as today.

**6. How the mess applies.** Seven rules, today's names, stack effects (table in global-constraints): a sensor outage (gap), the last site's sensor never connected (coverage, visible as `never_connected` in the agent list), UniFi's own clock 7 minutes ahead of the manager's (skew, inside the CEF line, R18), a renamed workstation (rename), a randomising wireless client (random_mac), partial guest DNS (dns_guest, declared by two inventories) and a re-sent sensor buffer whose copies differ only in `ingested_at` (duplicate, R19). The rules run on the archive (and the agent list for rename); the derived tables follow. Storyline rows are kept from each drop rule unless the storyline names it, as today. `sourceHealthTruths` gets stack defects with keys per affected source (`wazuh-archive|gap`, `ocsf|gap`, …).

**7. Determinism and size.** Streams: `stack:world`, `stack:noise:<table>:<day>`, `mess:stack:<rule>`, `story:<id>:…`. The Community ID is computed from the 5-tuple, the Zeek uid and GUIDs from the event's stream, hashes from `sha256Hex` of a synthetic string. Every JSON cell is `canonical()`; a mess change to a JSON cell parses and re-serialises it. Rates (global-constraints) keep DEFAULT stack at ≤ 1.4 GB projected (estimate: ~11k archive rows a day at 300 hosts, ~1.6 kB each, plus derived) and TINY at ≤ 8 MB, each noise kind at least once a day so every pivot has rows to return in TINY.

**8. Cost.** The fakeathena price is today's: per partition bytes (`rows × row_bytes × scale`) in the window's days, times the share of columns named. For a stack table the share is by width (R20): a pivot that names `data_json` pays about 44 % of an archive partition, one that names only `event_timestamp, agent_name, rule_id` about 3 %. The archive costs 0.002 a lookup weight, alerts and OCSF 0.001, the rest nothing; so the explorer under `sort: "cost"` prefers the alert index and OCSF over the raw archive where both answer, which is the lesson the owner's stack teaches.

**9. How big the catalogue can get.** Measured on v0.5.0's explorer with a structural copy of the stack graph (same types, from-types and yields, `files` stubs): the generic catalogue's 43 route pivots complete every single-goal plan at the default six hops (worst 73,226 of 100,000 steps), but a plan from `host` with every other type as a goal stops at the cap already. The stack's 53 route pivots over 17 types complete every single-goal plan at five hops (worst 50,771 steps) and storyline-shaped plans at five; at six, 2 of 272 single-goal plans stop at the cap (a goal with fewer than 20 minimal routes makes the search exhaustive) but every pair still returns routes. Removing pivots does not help monotonically (a 46-pivot cut gave 6 stopped pairs). Hence the gate in R22 and Task 3, and a note in the README; the explorer itself is not changed in v0.6.0.

## What can run in parallel

Tasks in one wave touch disjoint files. A wave starts when the one before it is committed.

| Wave | Repository | Tasks |
|---|---|---|
| A1 | pivot `<pivot>` | **Task 0** (goldens, the layout seam, derived tables, catalog format 2, width cost) ∥ **Task 1** (stack world, event-kind renderers, derivations: pure, under `src/synth/stack/`) |
| A2 | pivot | **Task 2** (the thirteen stack tables, their noise, derived tables wired, size bounds) |
| A3 | pivot | **Task 3** (the stack catalogue and the explorer gate) ∥ **Task 4** (storylines with event kinds, stack quiet) ∥ **Task 5** (stack mess and source-health truths) |
| A4 | pivot | **Task 6** (the eleven stack storylines) |
| A5 | pivot | **Task 7** (build and CLI, README and design, acceptance, 0.6.0, local tag); then the owner scans and pushes branch and tag |
| B1 | workbench `<repo>` | **Task 8** (pin `pivot#v0.6.0` from v0.4.1, seam goldens, `--layout`, setup file, two case types) |
| B2 | workbench | **Task 9** (stack overlay: compare rules, source-health profile, seeding) |
| B3 | workbench | **Task 10** (acceptance on a tiny stack setup, docs, version) |

## File Structure

**pivot (`<pivot>`):**

| File | Responsibility | Task |
|---|---|---|
| `tests/synth/generic-golden.test.ts` (new), `src/synth/params.ts`, `src/synth/tables.ts`, `src/synth/lake.ts`, `src/synth/format.ts`, `src/connectors/fakeathena-cost.ts`, `src/synth/storyline.ts` (layout argument and name checks only), `src/synth/company.ts` (`"dmz"` in `internalAddress` only), tests of each | Pinned bytes; `layout`; `time`/`dt`/`derive`; derived build; format 2; width share | 0 |
| `src/synth/stack/world.ts`, `kinds.ts`, `derive.ts`, `community-id.ts` (all new), `tests/synth/stack/*.test.ts` | Infrastructure, agents, uids; renderers; OCSF and alert maps; Community ID v1 | 1 |
| `src/synth/stack/tables.ts`, `src/synth/stack/noise.ts` (new), `src/synth/tables.ts` (`tablesOf`, `projectedBytes` by layout), `src/synth/noise.ts` (dispatch only), `tests/synth/stack/tables.test.ts`, `noise.test.ts` | STACK_TABLES with widths and rates; noise per kind; size bounds | 2 |
| `synth/catalogue-stack/**` (new: README, types, six sources, pivots, inventories, playbooks), `src/synth/paths.ts`, `tests/synth/catalogue-stack.test.ts`, `tests/synth/explore-stack.test.ts` | Field notes for every column; JSON-path pivots; profile pivots; explorer gate | 3 |
| `src/synth/storyline.ts`, `src/synth/stack/events.ts` (new), `tests/synth/storyline-stack.test.ts`, `tests/synth/fixtures/stack/*.yaml` | `kind:` events, `guid` pool, stack site and network of a row, quiet over JSON leaves | 4 |
| `src/synth/stack/mess.ts` (new), `src/synth/mess.ts` (dispatch only), `src/synth/health.ts` (stack defects), `tests/synth/stack/mess.test.ts`, `tests/synth/health.test.ts` | Seven stack rules, notes, record; health keys per source | 5 |
| `synth/storylines-stack/*.yaml` (11 new), `tests/synth/storylines-stack.test.ts` | The eleven storylines with parts; each found by its seed route on TINY | 6 |
| `src/synth/build.ts`, `scripts/make-synth.ts`, `src/index.ts`, `README.md`, `docs/design.md`, `src/version.ts`, `package.json`, `tests/synth/acceptance-stack.test.ts`, `tests/acceptance/explorer.test.ts` (version line), `tests/synth/build.test.ts` | Folders by layout, `--layout`, exports, documents, 0.6.0, tag | 7 |

**workbench (`<repo>`):**

| File | Responsibility | Task |
|---|---|---|
| `package.json`, `bun.lock`, `tests/repo/pivot-seam.test.ts`, `src/synth/setup.ts`, `src/synth/build.ts` (CASE_TYPES, layout passthrough), `src/cli/synth.ts` (`--layout`), `synth/root/case-types.yaml`, tests | Pin v0.6.0; `--layout stack`; setup file keeps `layout`; `web-attack`, `blocked-connection` | 8 |
| `synth/layouts/stack/stages/compare.yaml`, `synth/layouts/stack/context/source-health-profile.yaml` (new), `src/synth/build.ts` (overlay by layout), `src/synth/seed.ts` / `seed-script.ts` (only if a stack seed route needs it), tests | The stack's compare rules over its profile pivots; seeding on stack pivots | 9 |
| `tests/synth/stack.acceptance.test.ts` (new), `docs/synthetic-company.md`, `README.md`, `package.json`, `src/core/casefile.ts` | End to end; documents; version | 10 |

## Review Focus

1. **A generic build after the change.** Same lake bytes, digest, root, truth, mess.json, projections and prices as v0.5.0. *Task 0 Step 1; every task.*
2. **A stack storyline row told apart from the noise by shape.** Impossible by construction (one renderer); tested by comparing the key sets and column formats of a storyline row and a noise row of each kind. *Task 4 Step 3.*
3. **A JSON cell over 4000 characters, or not canonical.** The renderer throws naming the kind. *Task 1 Step 1.*
4. **A pivot that uses `json_each`, or names another source's table.** Refused by the plan check; the catalogue test runs every pivot through the connector. *Task 3 Step 1.*
5. **A derived row that disagrees with its archive row** (an alert whose rule differs, an OCSF row whose address differs). The derivation test checks every TINY archive row's images. *Task 2 Step 3.*
6. **A mess rule that changes a derived table directly, or a storyline row it should have kept.** *Task 5 Step 1.*
7. **The explorer stopping at the cap on the stack catalogue.** The gate test names the pair. *Task 3 Step 3.*
8. **A real value in a committed file.** The catalogue test scans for addresses outside documentation ranges, hosts outside `*.example`, home paths and tool-named hosts; hygiene stays green. *Tasks 3, 6, 7.*
9. **A stack setup in the workbench whose compare rules name generic pivots.** Refused at build. *Task 9 Step 1.*

---

## Part A: pivot v0.6.0

### Task 0: Goldens, the layout seam, derived tables, catalog format 2, width cost

**Repository:** pivot (`<pivot>`). Wave A1 (beside Task 1). Brief: `task-0-brief.md`.

**Files:** Create `tests/synth/generic-golden.test.ts`. Modify `src/synth/params.ts`, `src/synth/tables.ts`, `src/synth/lake.ts`, `src/synth/format.ts`, `src/connectors/fakeathena-cost.ts`, `src/synth/storyline.ts` (the `layout` argument and table-name check only), `src/synth/company.ts` (`internalAddress` `"dmz"` only). Test `tests/synth/params.test.ts`, `tests/synth/lake.test.ts`, `tests/synth/format.test.ts`, `tests/connectors/fakeathena-cost.test.ts`.

**Interfaces (Produces):** global-constraints §Exact names: `LAYOUTS`, `Layout`, `layoutOf`, `SynthParams.layout`, `TableSpec.time/dt/derive`, `tablesOf` (stack returns `[]` until Task 2), `LakeTable.widths`, format 2, `scanOf` by width, `loadStorylines(dir, layout?)`, `internalAddress(site, "dmz", n)`. `buildLake(file, company, opts)` gains `opts.tables?: readonly TableSpec[]` (tests inject a stack-shaped list).

- [ ] **Step 1: pin today, on unmodified v0.5.0.** Write `generic-golden.test.ts`: build TINY twice in temp folders; record the lake digest, the sha256 of the lake file, a sha256 over the sorted `(path, sha256)` of `root/` and of `truth/` (mess.json included), `projectedBytes(DEFAULT_PARAMS)` and `projectedBytes(TINY_PARAMS)`, and `scanOf` for five statements on the TINY catalog. Run it green on v0.5.0 and commit it alone (`test(synth): pin the generic layout's bytes before the stack layout`). If two v0.5.0 builds give different file bytes, pin the digest and the `_lake_*` rows instead and report it.
- [ ] **Step 2: failing tests.** `checkParams({ layout: "stack" })` keeps it; `{ layout: "generic" }` returns params without the key; `{ layout: "x" }` refused with the sentence; `layoutOf`. A two-table injected spec (`base` with `time: "event_timestamp"`, `dt: false`; `base_copy` derived with a map that drops half): rows, indexes on `(key, event_timestamp)`, no `dt` column, partitions by the time column's day, the derived rows equal to the map of the base's final rows (after a transform), format 2 catalog with widths read back. `scanOf` on a format 2 catalog: naming the widest column of three costs its width share; on format 1, the count share exactly as today. `internalAddress(site, "dmz", 2)` is `10.<i+1>.100.2`. `loadStorylines(dir, "stack")` refuses a generic table name with the sentence.
- [ ] **Step 3: FAIL, implement, PASS.** The golden test passes unedited.
- [ ] **Step 4:** full run, typecheck. **Step 5: commit** `feat(synth): a layout parameter, tables with their own time column and derived tables, catalog format 2 priced by width`.

### Task 1: The stack world, event-kind renderers, derivations

**Repository:** pivot. Wave A1 (beside Task 0). Brief: `task-1-brief.md`.

**Files:** Create `src/synth/stack/world.ts`, `src/synth/stack/kinds.ts`, `src/synth/stack/derive.ts`, `src/synth/stack/community-id.ts`, `tests/synth/stack/world.test.ts`, `tests/synth/stack/kinds.test.ts`, `tests/synth/stack/derive.test.ts`.

**Interfaces (Produces):** `stackWorld(c)`, `StackWorld`; `EVENT_KINDS`, `renderKind(kind, at_ms, agent, fields, ctx)` returning archive rows (plain objects keyed by the archive's column names of global-constraints); `RULES` (the rule table); `deriveAlerts(row, ctx)`, `deriveOcsf(table, row, ctx)` returning rows of the derived tables; `communityId(proto, src, sport, dst, dport)`. Pure; no file, no clock. (Task 0's `"dmz"` network is used through `internalAddress`; until Task 0 merges, the world test may stub the address function, but the committed code calls `internalAddress`.)

- [ ] **Step 1: failing tests.** The world of TINY and DEFAULT: infrastructure names and numbers as global-constraints; agent ids `000`… in name order, padded; Windows/Linux split; the last site's sensor `never_connected`; edge addresses not among externals; `makeCompany` output unchanged (deep-equal before and after). Each kind renders: decoder, location, rule id/level/description/mitre from `RULES`, data_json keys exactly the tool's names (§Names), canonical, under 4000 characters (a too-long field throws naming the kind); Sysmon `hashes` upper case `SHA256=…,MD5=…,IMPHASH=…`; `sensor.connection` gives a zeek-conn and a Suricata flow row sharing the community id; the Community ID of the spec's published TCP example equals the published value; `unifi.blocked` full_log is `CEF:0|Ubiquiti|UniFi Network|9.0.0|203|Blocked by Firewall|…` with every extension. Derivations: an alert for every level ≥ 3 row and none below; OCSF images per decoder with the class uids; a Windows logon yields no `ocsf_authentication` row.
- [ ] **Step 2: FAIL, implement, PASS. Step 3:** full run, typecheck. **Step 4: commit** `feat(synth): the stack world, one renderer per event kind, and the OCSF and alert images of an archive row`.

### Task 2: The thirteen stack tables and their noise

**Repository:** pivot. Wave A2. Consumes Tasks 0 and 1. Brief: `task-2-brief.md`.

**Files:** Create `src/synth/stack/tables.ts`, `src/synth/stack/noise.ts`, `tests/synth/stack/tables.test.ts`, `tests/synth/stack/noise.test.ts`. Modify `src/synth/tables.ts` (`tablesOf("stack")`, `projectedBytes` by layout), `src/synth/noise.ts` (one dispatch on the layout; generic body untouched).

- [ ] **Step 1: failing tests.** `tablesOf("stack")`: thirteen tables, names, sources, columns and widths of global-constraints, in name order, the derived ones with their base. TINY stack lake (built with `buildLake` and `opts.tables`): every noise kind has at least one row a day; the last site's hosts have no sensor rows only after Task 5 (here: rows exist); `wazuh_alerts` row count equals the archive's level ≥ 3 count per day; every OCSF row maps back to one archive row; the vulnerability table has rows on scan days only; `wazuh_agents` lists every agent once. `projectedBytes` of DEFAULT stack ≤ 1.4e9 and of 3000 hosts × 90 days × volume 4 over MAX; TINY stack file ≤ 8 MB and its projection within 35 %. Two builds: same digest and bytes. Generic golden unchanged.
- [ ] **Step 2: FAIL, implement, PASS. Step 3:** full run, typecheck. **Step 4: commit** `feat(synth): the stack layout's thirteen tables and their background, derived tables from the archive`.

### Task 3: The stack catalogue and the explorer gate

**Repository:** pivot. Wave A3 (beside Tasks 4 and 5). Consumes Task 2. Brief: `task-3-brief.md`.

**Files:** Create `synth/catalogue-stack/README.md`, `types.yaml`, `sources/{wazuh-archive,wazuh-alerts,ocsf,honeypot,safeline,wazuh-agents}.yaml`, `pivots.yaml`, `inventories/{wazuh-agents,zeek-dns-corp,zeek-dns-guest,unifi-blocks}.yaml`, `playbooks/{address-triage,host-triage}.yaml`; `tests/synth/catalogue-stack.test.ts`, `tests/synth/explore-stack.test.ts`. Modify `src/synth/paths.ts` (`SYNTH_CATALOGUE_STACK`).

- [ ] **Step 1: failing tests** (the generic `catalogue.test.ts` checks, over the stack root and a TINY stack lake): loads from a trusted root with no problems, refused from an untrusted one; six sources, each listing exactly its tables' columns in order; every column has a meaning and a reveals, one line each; every extract rule compiles and pulls its value from a TINY row; every pivot renders, passes the guard's three checks and the plan check, and runs on TINY; every projected alias has notes and a yields type; every type but `source` has a pivot from and to it; profile pivots as listed, ≤ 500 rows for 7 days; free/costly as stated; no address outside documentation ranges, no host outside `*.example`, no tool-named host, no home path; inventories with their basis.
- [ ] **Step 2: FAIL, write the catalogue, PASS.**
- [ ] **Step 3: the explorer gate** (`explore-stack.test.ts`, R22): every ordered pair of distinct non-source types complete at `max_hops: 5`; every pair has ≥ 1 route at the defaults; the eleven storylines' start-and-entity-type plans complete at 5 (the storyline files come in Task 6; here use the table in plan §5 as fixtures). If the gate fails, merge pivots of one source or drop a yield, never raise a cap, and record the final count and worst steps in the README.
- [ ] **Step 4:** full run, typecheck. **Step 5: commit** `feat(catalogue): the stack catalogue: field notes for every column and JSON path, pivots across the archive, alerts, OCSF, honeypot and WAF`.

### Task 4: Storylines that name event kinds

**Repository:** pivot. Wave A3. Consumes Tasks 0 to 2. Brief: `task-4-brief.md`.

**Files:** Modify `src/synth/storyline.ts`. Create `src/synth/stack/events.ts`, `tests/synth/storyline-stack.test.ts`, `tests/synth/fixtures/stack/*.yaml`.

**Interfaces (Produces):** an event is `{ table, at, repeat?, row }` (today) or `{ kind, at, repeat?, on, fields }` (stack only), `on` a template rendering to an agent name of the world; a new pool `guid` (Sysmon-style GUIDs drawn from the storyline's stream); `{{event.guid}}` and `{{event.uid}}`; the stack's `siteOf`/`networkOf` read `agent_ip`, `src_endpoint_ip`, `ip`, `client_ip`, `src_ip`; `quiet` matches a value in any column or JSON leaf; `keep`/`storedKey` over stack rows.

- [ ] **Step 1: failing tests.** A fixture stack storyline renders its kinds through `renderKind` and its plain rows; refused: a `kind` outside `EVENT_KINDS` (with the list), a field the kind does not take, `on` that is not an agent, `kind:` in a generic storyline, `table: wazuh_alerts` (a derived table cannot be written), JSON columns written by hand. A generic storyline file loads to the same object as before.
- [ ] **Step 2: FAIL, implement, PASS.**
- [ ] **Step 3: failing tests for shape.** For each kind, a storyline row and a noise row of a TINY stack lake have the same data_json key set and the same column formats; quiet silences a host in agent_name and inside data_json; derived rows of a storyline are counted in its truth's events.
- [ ] **Step 4: FAIL, implement, PASS. Step 5:** full run, typecheck. **Step 6: commit** `feat(synth): stack storylines write events by kind, through the noise's own renderers`.

### Task 5: The stack mess and its source-health truths

**Repository:** pivot. Wave A3. Consumes Task 2. Brief: `task-5-brief.md`.

**Files:** Create `src/synth/stack/mess.ts`, `tests/synth/stack/mess.test.ts`. Modify `src/synth/mess.ts` (dispatch on the company's layout only), `src/synth/health.ts` (stack defects), `tests/synth/health.test.ts`.

- [ ] **Step 1: failing tests** on a TINY stack lake with a fixture `keep`: gap (no zeek or Suricata row in the window; other decoders untouched; derived follow); coverage (no sensor row for the last site's hosts); skew (UNIFIutcTime = event_timestamp + 7 min on every UniFi row, data_json and full_log both, canonical); rename (agent_name and every JSON leaf from the middle day; agent list has the new name only); random_mac; dns_guest (≈ 60 % of guest zeek-dns dropped, corp untouched); duplicate (copies equal but for `ingested_at` + 20 min); kept storyline rows survive each drop rule; notes on the stack sources with kinds; the record's detail has `layout: "stack"`; a generic company's mess is the generic golden's.
- [ ] **Step 2: FAIL, implement, PASS.**
- [ ] **Step 3: failing tests for health.** TINY stack gives 1 week, DEFAULT 5; keys per affected source (`wazuh-archive|gap` and `ocsf|gap` in the gap's week only, with the gap-hours metric 6; `wazuh-archive|skew` metric 7 every week; `wazuh-agents|rename` from its day); the question names no cause word; generic health unchanged.
- [ ] **Step 4: FAIL, implement, PASS. Step 5:** full run, typecheck. **Step 6: commit** `feat(synth): the stack mess: a sensor outage, a missing sensor, UniFi's clock, a rename, a randomising client, partial guest DNS and a re-sent buffer`.

### Task 6: The eleven stack storylines

**Repository:** pivot. Wave A4. Consumes Tasks 3 to 5. Brief: `task-6-brief.md`.

**Files:** Create `synth/storylines-stack/{backup-job,crypto-miner,insider-exfil,it-admin,password-spray,phish-chain,smart-tv,ssh-key,travel-ssh,web-attack,firewall-beacon}.yaml`, `tests/synth/storylines-stack.test.ts`. Modify `src/synth/paths.ts` (`SYNTH_STORYLINES_STACK`) only if Task 3 did not add it.

- [ ] **Step 1: failing tests.** All eleven load for the stack layout; each places in TINY and DEFAULT; each truth is format 2 with parts passing `partProblem`; each task's start value, run through its seed route on a TINY stack lake with the catalogue, returns a row naming an entity of its truth; each malicious storyline's entities are each reachable by some pivot from the start within its window; benign ones' evidence is found; markers only (no payload outside `<synthetic-payload-NNN>`); case types as global-constraints.
- [ ] **Step 2: FAIL, write the storylines, PASS. Step 3:** full run, typecheck. **Step 4: commit** `feat(synth): eleven storylines in the stack's shape, two new: a web attack through the WAF and a beacon the firewall blocks`.

### Task 7: Build, CLI, documents, acceptance, 0.6.0

**Repository:** pivot. Wave A5. Consumes Tasks 0 to 6. Brief: `task-7-brief.md`.

**Files:** Modify `src/synth/build.ts`, `scripts/make-synth.ts`, `src/index.ts`, `README.md`, `docs/design.md`, `src/version.ts`, `package.json`, `tests/synth/build.test.ts`, `tests/acceptance/explorer.test.ts` (the version line). Create `tests/synth/acceptance-stack.test.ts`.

- [ ] **Step 1: failing tests.** `buildSynth(dir, { layout: "stack" })` uses `SYNTH_CATALOGUE_STACK` and `SYNTH_STORYLINES_STACK` unless `opts` name others; the root loads; truths for eleven storylines and the health weeks; `bun run synth <dir> --layout stack` prints the tables; `--layout nope` exits 2 with the usage; the version is 0.6.0 everywhere; acceptance: a TINY stack build twice gives the same bytes; a route from each storyline's start reaches its want type in the explorer; the generic golden passes unedited.
- [ ] **Step 2: FAIL, implement, PASS.**
- [ ] **Step 3:** documents: README (the two layouts, the stack's tables and sources, the field reference pointer, the Trino spelling, the explorer note, what is modelled); `docs/design.md` (derived tables, format 2, width cost, the stack mess). `VERSION = "0.6.0"`, package version.
- [ ] **Step 4:** full run, typecheck. **Step 5: commit** `feat(synth): build the stack layout: --layout stack, documents; v0.6.0`. **Step 6:** `git tag -a v0.6.0 -m "v0.6.0: the stack-shaped synthetic company"`. Do not push; report the tag's commit to the controller.

---

## Part B: the workbench (after the owner pushes pivot v0.6.0)

### Task 8: Pin pivot v0.6.0, `--layout`, two case types

**Repository:** workbench (`<repo>`). Wave B1. Brief: `task-8-brief.md`.

**Files:** Modify `package.json`, `bun.lock`, `tests/repo/pivot-seam.test.ts`, `src/synth/setup.ts`, `src/synth/build.ts` (CASE_TYPES; params passthrough), `src/cli/synth.ts` (`--layout generic|stack`), `synth/root/case-types.yaml`. Tests beside each.

- [ ] **Step 1: failing tests.** The seam: pivot's version is 0.6.0; every pivot export the workbench imports keeps its shape (the v0.5.0 seam goldens included; `explore` is exported but not yet used). `synth build --layout stack` writes a setup whose `synth.json` params hold `layout: "stack"`; `--layout generic` and no flag write the same setup as before (slice 15/16/17 goldens unchanged); `--layout nope` is a usage error. `web-attack` and `blocked-connection` are case types.
- [ ] **Step 2: FAIL, implement, PASS. Step 3:** full run, typecheck. **Step 4: commit** `build: pin pivot v0.6.0; synth build --layout stack; two case types`.

### Task 9: The stack overlay: compare rules, source-health profile, seeding

**Repository:** workbench. Wave B2. Brief: `task-9-brief.md`.

**Files:** Create `synth/layouts/stack/stages/compare.yaml`, `synth/layouts/stack/context/source-health-profile.yaml`. Modify `src/synth/build.ts` (a stack setup copies `synth/root` then the stack layout's files over it), and `src/synth/seed.ts`/`seed-script.ts` only if a test shows a stack seed route needs it. Tests in `tests/synth/`.

- [ ] **Step 1: failing tests.** A TINY stack setup's compare stage names only pivots its root has (a rule naming a generic pivot is refused at build, naming it); its rules: gap per profile pivot at its cadence (archive by decoder hourly, alerts, each OCSF table, honeypot, SafeLine, WAF), coverage `ocsf_network_sensor_daily` against `wazuh_agents_sites`, duplicate `wazuh_events_duplicate_keys`; `synth tasks` makes a case for every stack storyline and health week; `synth answer` of a health week scores 1000 on the scripted model; `seed-tasks` seeds every stack storyline on its seed route.
- [ ] **Step 2: FAIL, implement, PASS. Step 3:** full run, typecheck. **Step 4: commit** `feat(synth): the stack setup's overlay: compare rules over the stack's sources, seeded tasks on its pivots`.

### Task 10: Acceptance, documents, version

**Repository:** workbench. Wave B3. Brief: `task-10-brief.md`.

**Files:** Create `tests/synth/stack.acceptance.test.ts`. Modify `docs/synthetic-company.md`, `README.md`, `package.json`, `src/core/casefile.ts` (version, the next minor after `main`'s when Part B starts).

- [ ] **Step 1: failing acceptance.** A TINY stack setup: build, `synth tasks`, one storyline run and one health week run on the scripted model to their gates, scored; the generic setup's slice 15 to 17 goldens pass unchanged in the same run.
- [ ] **Step 2: FAIL, implement, PASS. Step 3:** documents (the stack layout, its sources, the two new case types, how to pivot through it). Full run, typecheck. **Step 4: commit** `test: a stack setup end to end; docs; <version>`.
