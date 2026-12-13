# Org-shaped synthetic data (slice 22)

A stack setup can be built with an org: `bun run synth build <synth> --scripted --layout stack --org [--variants N]`. Without `--org` the stack setup is what it was, byte for byte. Everything here is synthetic: the company, its people and its tickets are invented, and the tables of people are **modelled**, so they name no real person. Those tables are TLP:AMBER by the owner's decision of 2026-11-30 (open question Q3, provisional): built only under `--org`, and no real-setup path reads or imports them. The badge table is deferred to slice 23.

## The org

Three business units, `unit-a`, `unit-b` and `unit-c`, each with two teams (`team-<unit>-<n>`), a manager chain at most four deep and a head who is an administrator or staff account (never a service account). `unit-c` holds the OT segment: its OT hosts are rows of `org_unit_assets` with `kind: ot` and no other data. Every user, host and application belongs to exactly one unit.

Each unit has an owner seat, `owner-unit-a`, `owner-unit-b` and `owner-unit-c` (the seat's team is in `synth/layouts/stack-org/orgs/acme.yaml`), played by a persona in a synthetic setup: `persona-owner-unit-a`, `-b` and `-c`. A persona's sign-off is recorded `simulated`, never counted.

## The modelled tables

Built only with `--org`. Each is invented and marked in its source's manifest.

- `org_people`: account, name, manager, team, unit, title, site, kind (employee or contractor), status (active, leave or left), start and end dates. TLP:AMBER.
- `hr_events`: join, move, notice, leave, leave-of-absence and return events, with the effective date and an HR ticket number or empty. TLP:AMBER.
- `helpdesk_tickets`: category (access, network, hardware, software, account or other) and free text drawn from a pool of templates. The text is untrusted, as any ticket is. TLP:AMBER.
- `org_entitlements`: which account holds which entitlement, when it was granted, by whom and when it was last used. The role matrix (`ROLE_MATRIX` in `pivot/synth/org/model`) grants them. TLP:AMBER.
- `org_unit_assets`: host, application, unit, owner team, owner account and kind (workstation, server or ot). TLP:GREEN.

The `org-access` source is a modelled view over entitlements, the roster and helpdesk tickets. It is TLP:AMBER.

The `hr.leave` event source gives the access review loop a case at each leave's effective date. It carries only public fields: the account and the date, no verdict.

## The loops

All of them are triggered and stop at their first gate. Their files are in `synth/layouts/stack-org/loops/`.

- **#29 `access-review`** runs weekly and on `hr.leave`. Its criterion stage tests six controls, each mapped to a planted truth set in code (`CONTROL_TRUTH` in `src/synth/org-map.ts`):
  - `leaver-holds-access`: leavers past a two-day grace who still hold an entitlement or sign in.
  - `excess-access`: entitlements outside the role matrix.
  - `orphan-account`: entitlement accounts with no person in `org_people`.
  - `dormant-access`: entitlements unused for 90 days or more.
  - `mfa-exempt-unticketed`: MFA exemptions with no ticket.
  - `admin-unused`: administrator grants that are not used.

  Each deviating control's request goes to its unit's owner seat. The loop gives no asks credit.
- **#53 `connectivity-diagnose`** is started by a connectivity ticket. It has a plan gate, an assessment with a `category` and an analyst's report, and a publish gate for the SOC analyst. Its category is one of `firewall`, `name-resolution`, `path`, `service`, `client` or `none`.
- **#46 `capability-rnd`** is started by hand. It runs a declared candidate detection over each variant's window, one request per variant, in batches of at most 16 for each of at most 4 batches, so at most 64 variants. Its adopt step is a gate a person passes.
- **The access-action receiver** takes the request a review sends to an owner seat; the owner's answer is the seat's gate, passed by a person (or a persona in a synthetic setup).

## The direct seeker

The org configurations of a stack-org setup may name the `direct` seeker.

## The `category` part field

A connectivity case's known answer is a part with the `label` scorer over `category`. The field is part of the CASE part set and of the assessment product, which `verify` checks.

## The org product schema admits `category` (0.26.0)

An org setup's product schema now admits the `category` property (the connectivity assessment's category, with the same enum). The first release left it out, so an org root's product carrying one failed the schema check. The change was made at build (`src/synth/build.ts`), so the root of every org setup built before 0.26.0 is the older one.

## Variants

`--variants N` (2 to 4, only with `--org`) places each storyline N times. Variant 1 is the same placement as without the flag. The truth of variant k is in `truth/<id>.v<k>.json`, and the variants' neutral keys (`v-001` and so on) are in `variants.json`, which only the scoring commands read.

## The three sheets

These are written by the person's commands, never read by a loop, and never written to the ledger.

- `synth answer CASE-N` sets a case's known answer from its truth. Access reviews and control assessments use `set` over `control|entity` or `account|entitlement` keys, with recall weighted by `beta2` 2, and a `forbid` for a planted benign item reported as a deviation. A connectivity case uses `label` over `category` and its entities. A borrowed-credentials case uses a `forbid` over the holder as the actor.
- `synth route-score --config <setup>/config.yaml` writes `score-routing.json`. Per queue item: the expected and actual route, unit and edges. It gives routing accuracy (route and unit both right), edge precision and recall per kind and in total, and the count of items with no case. Edge truth is PATH's abstract edges mapped to CASE's handoff kinds in one table. A mismatch between the two is reported, not hidden. At most 1000 items.
- `synth discriminate --capability CASE-N --config <setup>/config.yaml` writes `score-discrimination.json`. It gives the confusion matrix (TP, FP, TN and FN), precision, recall and F1, and the cost in USD from the case's ledger. At most 64 variants.

Routing and edges are scored from the ledger's structure, not from a product's parts: an edge is a fact of the ledger, and a part reads a product.

## The first small org month

A month with 40 users, 2 variants and 28 days: 132 cases (134 since 0.25.0, which adds the two unit-owner requests below). The weekly access answers score 1000, 600, 643 and 1000. Six of the 84 queue items are triaged in the acceptance month. Routing accuracy was 0 of 84 with 0.24.0, because triage made no unit-owner requests: route right 6, unit right 9, edges 0 right. With 0.25.0 it is 6 of 84 (all six triaged items), route right 6, unit right 15, edges 2 right and none not expected; the other 78 items wait for a person. Discrimination F1 is 364.

### Routing to the unit's owner (0.25.0)

A triage note may carry `unit`, the business unit that owns the host or account the alerts are about, which the analyst reads from the org lookups (`host_to_unit`, `account_to_person`) and never from a truth file. The route is a proposal: nothing is routed until a person signs the publish gate. In an org setup `intake-triage` is version 4 (`synth/layouts/stack-org/loops/intake-triage.yaml`): a note that escalates and names a unit also makes a `request` to `access-action`, whose seat is that unit's owner seat (`signers: { seats_from: unit }`), accepted at the receiver's gate like any request. A note that names no unit, or a unit the org has no owner seat for, makes none (the second is reported refused, and the publish stands). `route-score` reads a case's unit from the published note, else from the owner seat of a request it made; the ledger names a seat by kind (`programme-manager`), so the sheet maps the kind back to the unit through the org's `owner-<unit>` seats. The org setup's product schema admits `unit`; every other setup keeps the stack's schema, and nothing else changes without `--org`.

## Hardened builds (0.28.0)

`synth build --layout stack --hardened` (PATH v0.12.0's opt-in build parameter) brings the eleven older stack storylines to the standard the org, insider and evidence layers already meet: no query over the lake separates a storyline's rows or actors from the background's, except what the analyst is meant to find. It is for the stack layout only (refused on the generic layout), composes with `--org`, `--insider` and `--evidence`, and is recorded in the setup's params only when set.

When to use it: measurement and improvement runs on the triage loop, because the older storylines carry artifact tells (a value, a rhythm or an id that only a storyline has) that a model can learn instead of the work. The org, insider and evidence layers already meet the standard, so they gain little from it.

A setup that is already built is not changed: `--hardened` applies to a build made with it, and a default build stays byte for byte what it was. A baseline or a measurement is comparable only within the same build mode: a hardened setup's scores are not set against a default one's, and a hardened setup is a different company from the default one of the same seed. A hardened build keeps more queue items, so a very small company can overrun the seed script's read limit; give it at least 10 users and 12 hosts.

## Limits

- The weekly cut is approximate; weeks 2 and 3 score low.
- An answer's truth is capped at 64 keys per set.
- PATH's edges are mapped to CASE's kinds through `EDGE_MAP`.
- No scripted connectivity-diagnose or borrowed-credentials run is made.
- Verify false-fails two lookups with identical empty result blobs; worked around, not fixed.
- No asks credit is given for #29.
- The badge table is deferred to slice 23, with the other person-level data that needs a compartment.
- The tenancy is three units in one lake. Whether units should be tenants is open (Q5).

## Org-shaped data and hardened builds: overview


A stack setup built with `--org` (and `--variants N` for more placements of each storyline) adds an invented org: three business units with owner seats, modelled people, HR events, helpdesk tickets and entitlements (TLP:AMBER, invented people only, built only with `--org`), the access-review, connectivity and capability loops, and three scoring commands, `synth answer`, `synth route-score` and `synth discriminate`. What it holds, its markings and its limits are in [docs/org-data.md](org-data.md).


`synth build --layout stack --hardened` builds the stack storylines to the standard the org, insider and evidence layers already meet: no query separates a storyline's rows from the background's but its intended signals (PATH v0.12.0's opt-in parameter; stack layout only, with or without `--org`, `--insider`, `--evidence`). Use it for measurement and improvement runs on the triage loop, because the older storylines have artifact tells. A setup that is already built is not changed, and a baseline or a measurement is comparable only within the same build mode. See [docs/org-data.md](org-data.md).
