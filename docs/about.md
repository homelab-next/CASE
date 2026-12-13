# What the workbench is

**CASE** (Case Analysis & Synthesis Environment) is this repository's name on GitHub, `homelab-next/CASE`; it was `Research-Workbench`. It works with **PATH** (Pivot Analysis & Traversal Hub, `homelab-next/PATH`, formerly `pivot`). Inside the code the names are still the old ones for now: this package is `research-workbench`, PATH's package and command are still `pivot`, and the page is titled Workbench.

## What this is

A workbench for an analyst who investigates on their own network. You ask a question. Agents do the legwork: they frame the run, plan routes over the data you can reach, run the queries, put the findings together, check them and attack them. You stay at the gates. Nothing is published until you press Approve. The aim is speed without losing control.

Every action is written to an append-only ledger, and each entry is chained to the one before by a hash. The exact queries, the sources, the models' answers and your own decisions are all in it. Any finding can be traced to the bytes behind it, re-run, and replayed one action at a time. That chain of custody is the point.

The catalogue of sources and pivots, the query guard, the connectors and the route search come from [PATH](https://github.com/homelab-next/PATH) (Pivot Analysis & Traversal Hub; the package is still named `pivot`), the workbench's one first-party dependency, pinned to the tag `v0.18.1` in `package.json` (the lock file pins the hash of the commit the tag names). pivot only plans and reaches sources; the workbench keeps its own custody. Every query it sends goes through its runner and into the case's ledger, never through pivot's run endpoint or log. There is no third-party runtime dependency.

This first slice is one investigation, end to end, on one machine, for one person. What it leaves out is listed in section 2 of [the design spec](superpowers/specs/2026-11-23-investigation-slice-design.md).
