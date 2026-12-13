# Memory

A case can carry what was learned forward in two ways, and both are notes, never rules.

**The notebook** is a case's own memory: short notes (`fact`, `decision` or `pointer`, at most 600 characters, naming up to 10 cards), entries of the case's own ledger. An agent adds one with the tool `note_memory`, only where its loop's stage lists the tool; a person adds, revises or drops one in the case's **Memory lens** (key `m`). A note is not evidence and is never cited. It reaches a stage only where the loop names `memory: case/notes` for one of that stage's references, as the stage starts; at most `memory.max_notes` (40) notes are live at once.

**Shared lessons** are memory across cases. A lesson belongs to one **case type** (a `case-types` manifest of a trusted root: `id`, `title`, `about`), has a title (120 characters), a text (1200), a marking and up to 8 triggers (`{ observable: <type> }`, `{ source: <id> }`, `{ finding: <words> }`; all must match, and a lesson with none applies to every case of its type). Lessons live in the **memory store**, a ledger of its own at `<data_dir>/memory`, apart from every case.

How a lesson becomes shared:

1. It is **proposed**, from one of three places: a loop's Feedback stage that runs an agent with the `lessons-output` schema (after a published run of a typed case, its model is asked what would have made the case faster or more correct, and up to three answers are filed, each checked by code; one that does not check out is dropped with its reason, the others are filed as proposals); a person (the Memory page, or `bun run memory propose`); or a `lesson-seeds` manifest of a trusted root, which the workbench files once per item when `serve` or `investigate` loads the roots.
2. **A person accepts it** (or rejects it, with a reason). Only a person does; a model, a stage or a seed never shares a lesson. Accepting names the hash of the proposal the person was shown, so a proposal changed since then is refused, and it may raise the lesson's marking but never lower it. A shared lesson can later be retired, or replaced by a new version.
3. When a run of a loop that reads shared memory starts, code **selects** the shared lessons of the case's type whose triggers match the case (its observable types, the sources it used or its loop lists in `uses.sources`, the words of its latest findings) and that are not marked stricter than the case, newest acceptance first, at most `memory.max_lessons` (12). No model chooses what is loaded. What was selected, with each lesson's whole text, hash, marking, provenance and the triggers that matched, is **locked** into a blob of the case (`memory.bound`), so a replay or a case file needs no store. A lesson reaches only the stages whose loop names `memory: shared/<type>` (or `shared/*`) for a reference, as a part of its own after the stage's rules, persona, procedure and the case, under a line that says it is a note to weigh, not a rule.

A case gets its type at creation (`--type`, the new-case form, or the loop's `case_type`), or from the person later. A case of a loop that reads shared memory and has no type is asked: Frame proposes a type and the run waits on a blocking question after Frame; the person's answer sets the type, the lessons of that type are bound, and only then does Plan run. A resume without the answer goes on with no case type confirmed and no shared lessons loaded; the pause and the case's Memory lens say so. A case with no type is given no shared lesson. A loop that names no memory (the sample's investigation and triage loops) writes no memory entry at all.

The command line, with `--config <file>` on each; every form but `verify` needs the server stopped:

```bash
bun run memory list [--type unknown-device] [--status proposed]
bun run memory show LESSON-1
bun run memory propose --type unknown-device --title "..." --text "..." --marking TLP:GREEN --when observable=address
bun run memory accept LESSON-1 [--marking TLP:AMBER]
bun run memory reject LESSON-3 --reason "too general"
bun run memory retire LESSON-2 --reason "the asset list is no longer complete"
bun run memory export [--to <dir>]
bun run memory load <dir>/memory.TLP-GREEN.<12 hex>.memory.tar.gz
bun run memory verify [--case CASE-2]
bun run investigate start --type unknown-device ...
```

`export` writes a **memory file**, `memory.<marking>.<12 hex of its head>.memory.tar.gz`, into `memory.files` (`<data_dir>/memory-files`) and leaves the store in place. `load` replaces the whole store, and only when the store here is empty, holds only the seed proposals a first start filed (no person has proposed, accepted, rejected or retired anything in it), or the file is the same store further on; stores are never merged. After a load, the next start files again any seed of the roots the loaded store does not hold, as a proposal. `verify` checks the store's chain and every lesson's hash and, with `--case`, each lesson the case's runs were locked to against the store here. In the interface the **Memory** tile on Home opens the Memory page (proposals to review, shared lessons, export and load), and a case's Memory lens shows its type, its notebook and the lessons its run was given and why; see [docs/gui-guide.md](gui-guide.md). What memory holds, who writes it and how markings gate it is in [docs/security-notes.md](security-notes.md), and the sample's Unknown device loop in [sample/README.md](../sample/README.md).

The configuration's `memory` block, with its defaults:

```yaml
memory:
  store: <data_dir>/memory          # the shared store's ledger
  files: <data_dir>/memory-files    # where export writes and the Memory page lists memory files
  max_lessons: 12                   # the most shared lessons a run is given
  max_notes: 40                     # the most live notes a case's notebook holds
```
