---
kind: readme
id: personas
title: The personas of the sample
---
The source of these files is LOADOUT; edit there and run the sync.

Each `<id>.md` here is one persona, loaded by id when a loop runs. LOADOUT holds the text (`persona.<id>` and `know.persona-<id>`); these are
CASE's copies, so the sample runs with nothing else installed. `CASE_LOADOUT_DIR=<LOADOUT records folder> bun run personas sync` rewrites them
from LOADOUT (front matter and body), and writes nothing for a persona LOADOUT lacks. With `CASE_LOADOUT_DIR` set, a run says plainly which copy differs from LOADOUT or is missing there; it always reads the copy, because the ledger records the hash of the file it loaded. A copy carries no provenance line, because its bytes are pinned.
