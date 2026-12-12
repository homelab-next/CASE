---
kind: readme
id: procedures
title: The procedures of the sample
---
The source of these files is LOADOUT; edit there and run the sync.

Each `<id>.md` here is one procedure, loaded by id when a stage names it. LOADOUT holds the text (`know.procedure-<id>`); these are CASE's copies, so the sample runs with nothing else installed. The front matter is CASE's and stays; the body after it is LOADOUT's. The file name need not be the id. `CASE_LOADOUT_DIR=<LOADOUT records folder> bun run context sync` rewrites them from LOADOUT (`bun run personas sync` is the same command), and writes nothing for one LOADOUT lacks. With `CASE_LOADOUT_DIR` set, a run says plainly which copy differs from LOADOUT or is missing there; it always reads the copy, because the ledger records the hash of the file it loaded.

The profiles (`*.yaml` in the folder above) are CASE's own: LOADOUT holds them as groups, a different shape, so they are not synced; with `CASE_LOADOUT_DIR` set a run only notes a persona or skill a profile names that LOADOUT lacks. `objective.yaml`, `framework.yaml` and `schemas/` are CASE's own too: data the code reads and enforces, not text an agent is loaded with.
