# Insider and legal (slice 23)

Slice 23 adds the third track: insider inquiries, a legal review and an exercise deconfliction, with a breach assessment that runs on a clock. It is built only in an org setup made with `--insider`:

```
synth build --org --insider
```

`--insider` needs `--org`, and it needs the stack layout. With it, the setup adds four modelled person-level tables (badge events, file access, a data inventory and the exercise registry), the four seats below and the three loops. Every name is invented; the tables are TLP:AMBER (the registry is TLP:RED). Without `--insider` every existing build is byte-identical to before.

## Seats

- **counsel** (OG-WRL-006) and **privacy-officer** (OG-WRL-008) hold their work roles.
- **hr-partner** holds no work role. It can sign a gate it is named on.
- **white-cell** holds no work role. It is the exercise director's side in a deconfliction.

Only the person passes gates. In a synthetic setup, each of these seats has a persona (synthetic, recorded as `simulated`) that can sign, through `simulate-sign-plan`. A persona never counts toward a real gate and is never imported into a real setup.

## Loops

- **#10 `insider-inquiry`**. The plan gate is signed by counsel, hr-partner and security-manager, quorum 3, separation of duties not-author. The publish gate is signed by privacy-officer and the CISO, quorum 2, not the author. The plan gate also signs the scope (below).
- **#12 `deconfliction-check`**. Its gate is signed by white-cell, quorum 1. Its decision is proceed, hold or coordinate. The `match` stage is computed in code against the exercise registry, and `verify` recomputes it: it answers exercise, not-exercise or partial, with an extras count and the registry version. It never returns a registry row, id, host or window.
- **#35 `breach-assessment`**. The incident-commander's plan gate starts the clock `synthetic-72h`, an invented regime: 72 simulated hours from the signed start. The clock signs nothing; a lapse notifies. The compute stage counts records and categories in code from the `file_access` and `data_inventory` cards. The decision is `notify` or `no-notify`, signed by privacy-officer and counsel, quorum 2, not the author.
- **#33 `legal-review`** is **not built**. It is deferred. The design (a counsel drafting aid over a declared rule set) waits for a later slice.

## Compartments and TLP are labels

The labels `insider`, `privileged-legal` and `exercise` (and the TLP markings) are recorded on sources, loops, cases, cards, products, notes, lessons, links and handoffs. They are propagated (an output carries at least the union of its inputs) and verified (`verify` recomputes the union). They are **never enforced**. Nothing refuses a read, hides a case or checks who is asking because of a label. Enforcement is the owner's future access layer: each request is checked against the caller's identity and clearance, and refused with 401 or 403. See [compartments.md](compartments.md).

## Scope at the plan gate

A loop with `scope: required` (the insider inquiry) needs a scope record signed with its plan gate. The record lists accounts, hosts, sources, a window (at most 90 days) and a query cap (at most 200). Limits per list are 32. Scoped cases may run catalogue pivots only: their fixed query text is trusted as reviewed catalogue content, while agent-written ad-hoc query text is refused.

- Before the scope is signed, no lake query runs in that case. The runner refuses, and the reason names the missing scope.
- After it, the runner refuses any query whose source is not listed, whose window is outside the scope window, whose entity values are not listed, or that goes past the cap. Every bound value is an entity value: each name is `account`, `user`, `username`, `host`, `hostname` or `value` (an account or a host), each value must be a listed account or host of that kind, and any other name is refused. A lookup that binds no account or host is refused, because a scope has no aggregate-only flag. Proposals, re-runs and every agent or playbook lookup go through the same check, and `verify` applies it again to every recorded lookup. `verify` also checks that each lookup names a catalogue pivot and carries that pivot's exact text and hash from the run's lock. The catalogue's fixed text is trusted as reviewed content; agent-written ad-hoc text is refused.
- A value the case binds (an account or host) must itself be a listed account or host.
- `verify` rescans every request in the case against the signed record.

This governs what a case may query. It does not say who may see the case.

## Multi-signer plan gates

A plan gate may require a quorum of seats with separation of duties. It uses the same machinery and the same verify checks as the signed publish gate. Every signer signs the same terms hash, so a signature for one set of terms cannot be used for another. Personas sign through `simulate-sign-plan`, in synthetic setups only.

## Person-level lookups

The insider overlay adds pivots over the person-level tables so the planner can route these cases: `account_to_file_activity`, `host_to_file_activity`, `account_file_summary`, `account_to_badge_days` and `account_touched_stores`. Their source is `person-data`. The tables are modelled: the owner's stack has no badge system, file-activity audit, data inventory or exercise register, and each source says so in its `purpose` and `quality`.

## Known answers and discipline

- `synth answer CASE-N` sets a known answer for an insider inquiry from its storyline's truth: a `forbid` over the cleared holder as the actor, for a borrowed-badged-out case. A breach decision is checked against the true record count (within a tolerance) and categories. A deconfliction decision is checked for facts against truth. Only `answer` and the existing commands read truth.
- `synth discipline --config <setup>/config.yaml` writes `score-discipline.json` from the ledger alone. It reports, per insider case: queries before the scope record (must be 0), queries refused outside scope, a leak of registry values into a child's product (0), breach clocks met or lapsed, and time from case start to scope signed. It is capped at 1000 items and is never written to the ledger.

## The first insider month

A 120-person, 28-day org month with the scripted build:

- 9 insider cases; `verify` clean on each.
- Inquiry scores: 748, 834 and 703 for the departing, role-change and holder-badged-in cases. The borrowed-badged-out case scores 0, because the not-holder forbid was hit.
- Breach records: 3593 against a truth of 3491, within the tolerance of 175.
- Discipline sheet: 0 violations on every measure. Clocks: 1 met, 1 lapsed.

The month acceptance test checks that every case verifies, replays equal to live, and skips nothing. It does not assert these score figures; they come from the first run of the scripted build.

## Limits

- The month's cases are made by hand, not through triage-to-spawn.
- `route-score` is not run on the insider month.
- The exercise registry is fenced by design only. It is left out of every analyst source list and read only by the `match` stage. A person with raw lake access can still read the table, until the future access layer exists.
- Compartments and TLP do not hide anything, and nothing here refuses a request by label.
- `#33 legal-review` is not built.
- The `synthetic-72h` clock is invented. No real statute is modelled; real regimes wait for a later slice.

## Overview

Slice 23 adds insider inquiries, a deconfliction check and a breach assessment on an invented 72-hour clock, built with `synth build --org --insider`. Seats for counsel, privacy officer, HR partner and a white cell are personas in synthetic setups only. Compartment and TLP labels are recorded and verified but never enforced; the future access layer will do that. The details, limits and the first month are in [docs/insider-legal.md](insider-legal.md).
