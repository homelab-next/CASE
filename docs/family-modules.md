# The family connection

## Family modules

CASE can show what another module of the family holds: HUNT's plans today, more tiles later. A module is **found one way**: the configuration names the command that starts it, as a list of words, and its data folder. Nothing is searched for or guessed from the machine, and a module the file does not name is `not set up`.

```yaml
family:
  modules:
    hunt: { command: [python3, -m, attackhunt], cwd: ~/HUNT, data: ~/hunt-data, seen: "0.1.0" }
```

- `command`: one to eight words, run without a shell. `cwd`: the working folder, for a module run from a checkout. `data`: the module's data folder (passed as `--data`, before the verb for HUNT and Strat2Task, after it for the others). `seen`: the version you last looked at; a different one is a note, never a refusal. The key under `modules` is the module's token (`hunt`, `s2t`, `goals`, `plans`, `eval`, `learn`, `asq`, `clear`, `harden`, `assess`, `detect`, `dissect`, `loadout`, `publish`); another token is refused when the file is read.
- Setting a module up turns on code you chose, as trusting a root does: CASE checks what it prints, not what it does.
- **Read only.** A tile's data comes from one `describe`, one `catalogue` and, when a plan is opened, one `get` of the module, held in memory for five minutes. No ledger entry is written, no file is written, no case is touched. A reading is never a record: it says when it was read and from which version, nothing more.
- **No data folder.** A module with no `data` folder answers from what it ships, and every screen says so under a banner. Which words it uses is CASE's own knowledge of the module (a table in `src/family/tokens.ts`, not the module's text): invented examples are "not your data"; HUNT's plans are its public library, with "no data folder of your own set".
- **Untrusted.** A module's output is checked (size, time, strict JSON, schema, library, contract, the catalogue's hash) and copied into CASE's own text-only shape before the page sees it; see [docs/security-notes.md](security-notes.md).
- On Home the **Hunt** tile counts the plans and opens the list; a line under the columns says how many modules answer and opens the **Modules** screen, which says for each module whether CASE found it, its version and contract, whether a data folder is set, and why a tile is empty.

```bash
bun run family check
bun run family check hunt --config ~/.config/research-workbench/config.yaml
```

`family check` prints the Modules screen at a terminal, with the text a failing command printed on standard error (which the page never shows). It exits 0 when every module it was asked about answers, 1 when one does not, and 2 for a wrong command line. The test that runs the real HUNT is `tests/family/real-hunt.test.ts`: it needs a checkout of HUNT at the commit in `tests/family/pins.json`, in `$CASE_FAMILY_DIR/HUNT` (default `~/HUNT`), and says that it did not run when there is none.
