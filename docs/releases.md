# Release notes: PATH and workbench releases

Newest first. Each entry says what changed for a person running the workbench.

## Workbench 0.41.0

Adds the first family connection: a module of the family (HUNT first) is run by a command the configuration names, what it prints is read as untrusted input, and the Hunt tile and a Modules screen show it, read only (see [Family modules](family-modules.md)). The My requests and My folders tiles are removed. No case, lookup, hash or golden changes; the only moved value is the recorded workbench version.

## Workbench 0.40.2

Pins PATH v0.18.1, whose one change is that pivot's reads of manifest, secrets and service-configuration YAML are bounded (size, node count, depth, and no collection reached twice, so an alias bomb is refused); the workbench's own wrapper around pivot's manifest parser is gone, and `src/core/yaml-guard.ts` stays for the YAML the workbench reads itself. No case, lookup, hash or golden changes; the only moved values are the recorded PATH and workbench versions.

## Workbench 0.40.1

Pins PATH v0.18.0, which changes only PATH's own catalogue snapshot (`pivot catalogue --json`: it lists inventories, pivots and playbooks, with the type ids and what each type reaches under `vocab`, and no longer lists sources; an id held by two of those kinds is left out and the command exits 3). The workbench does not read that snapshot, so no case, lookup, hash or golden changes; the only moved values are the recorded PATH and workbench versions.

## Workbench 0.40.0

Runs every verification check wherever a case is judged ([Upgrading to 0.40.0](custody-and-cases.md#upgrading-to-0400)) and applies the fixes of a code review.

## Workbench 0.39.0

Asks for the claims audit and holds section length caps while a draft is written (`flow.audit`, `flow.section_caps`), and asks review stages for their calls together (`flow.review_calls`) ([docs/flow.md](flow.md#held-while-drafting-flowaudit-flowsection_caps)).

## Workbench 0.38.0

Keeps the claims audit, judgments, comparison and named sections across revisions (`flow.revisions`, [docs/flow.md](flow.md#what-a-revision-keeps-flowrevisions)).

## Workbench 0.37.0

Adds batch drafting (`flow.drafting`), which writes a draft in few model requests, and recorded gaps (`flow.empty_lookups`) (see [docs/flow.md](flow.md#batch-drafting-flowdrafting)).

## Workbench 0.36.0

Adds planned research: a loop with `flow.research: planned` has code run the accepted plan's lookups (see [docs/flow.md](flow.md#planned-research-flowresearch)).

## PATH v0.15.0 to v0.17.0

Remove dead code and the timed probe of type patterns (a type or extract pattern with two unbounded repeats is refused by a static rule), refuse bracket identifiers and suffixed variables in SQLite query text, let a route pass through or end on a column beside a pivot's `to` (CASE says the type each hop hands on, claims no proven negative for such a column, offers a pivot's own routes beside the cheapest ones so such columns do not crowd them out, and says when a search stopped early), and give each pivot the hash of its own entry, not of its file: a lookup recorded now says so (`pivot_hash_of`), and verify holds an older record to its file's hash as before.

## PATH v0.14.1

Adds, in a `cti` build, the pivots `report_to_addresses`, `report_to_domains` and `report_to_hashes`.

## PATH v0.14.0

Adds an opt-in `cti` build parameter (stack layout only: invented open-source reporting and four rollup tasks, `bun run synth build --cti`; see [docs/cti-flow.md](cti-flow.md#measuring-0350)); a build without it is byte-identical to v0.13.0's.

## PATH v0.13.0

Adds an opt-in `effects` build parameter (stack layout only, synthetic setups only); a default build is byte-identical to v0.12.0's.

## PATH v0.12.0

Adds an opt-in `hardened` build parameter (stack layout only); a default build is byte-identical to v0.11.1's.
