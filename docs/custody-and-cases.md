# Custody, and cases: load and unload

## Custody

- The chip. The brief at the top of a case shows a custody chip, for example "chain intact · 412 entries", or an amber warning naming the failing entry. The chip runs every check `verify` runs on a case, not only the chain, and names the checks that fail; loading a case file runs them too (without sibling cases or stores) and refuses a case that fails one.
- `bun run verify <case folder>` recomputes every hash from the first entry and checks every blob, with no server running. It exits 0 when the chain, the blobs, the published folders and every check pass. A case is anchored on the workbench chain when it is published, when its run finishes and when it is closed, and `verify` checks that each anchored head is still an entry of the case, so a case cut back afterwards is reported. It reads the chain from `../../workbench.sqlite` beside the case (`--chain <file>` names another); with none to read it prints `anchors: NOT CHECKED`, which fails under `--strict`.
- Verify, on a card, re-runs the card's stored query as a new logged query and compares the result. It says validated, differs (the source may have changed) or could not run. The original is never replaced.
- Replay, a lens, steps through the case one recorded action at a time.

### Upgrading to 0.40.0

In 0.40.0, load, unload and the integrity chip now run every verification check that `bun run verify` runs on a case, not only the hash chain. A case that was shown as intact before may now be reported, a case file that loaded before may now be refused, and a loaded case that fails a check can no longer be unloaded (it stays loaded). Nothing in a ledger is rewritten, and a lookup recorded under an earlier PATH still verifies.

Check existing cases first, with the new version and the server stopped:

```bash
# each loaded case: exit 0 means every check passed; otherwise the lines marked BROKEN say what failed
for d in <data_dir>/cases/CASE-*; do bun run verify "$d" || echo "FAILED: $d"; done

# a case file in the store: unpack it into a new, empty folder and check that
mkdir <new folder> && tar -xzf <store>/CASE-1.TLP-GREEN.tar.gz -C <new folder>
bun run verify <new folder> --chain <data_dir>/workbench.sqlite
```

Load and Unload read a case on its own (no sibling case and no store), so the command line, which does read them, may report more than they do. Add `--strict` to also fail what could not be checked.

## Cases: load and unload

A case is **loaded** while its folder is in `<data_dir>/cases/` (`ledger.sqlite`, `blobs/`, `published/`); the case list shows the loaded cases and nothing else. **Unloading** packs the case into one file in the **case store** and takes it out of the working set. **Loading** checks a case file, verifies the chain it holds, and brings the case back. The case store is a folder you choose, `<data_dir>/store` unless the configuration says otherwise; a backup disk, a share, or a folder another program reads will do. Export and import are the same two operations against another folder: `unload --to <dir>` and `load <file>`.

```yaml
cases:
  store: /srv/workbench/store   # the case store (default <data_dir>/store); relative to this file
  on_complete: keep             # keep (default) or unload: the default of "Unload after publishing"
  max_bytes: 2147483648         # the largest case file a load accepts (2 GiB)
```

The four commands, with your configuration's `--config` on each:

```bash
bun run cases unload CASE-1 --config ~/workbench/config.yaml
bun run cases unload CASE-1 --to /mnt/backup/cases --config ~/workbench/config.yaml
bun run cases load CASE-1 --config ~/workbench/config.yaml
bun run cases load /mnt/backup/cases/CASE-1.TLP-GREEN.tar.gz --config ~/workbench/config.yaml
bun run cases store list --search 198.51.100.77 --config ~/workbench/config.yaml   # by id, title, question or starting value
bun run cases store delete CASE-1 --config ~/workbench/config.yaml
```

- `unload` and `load` take the workbench's lock, so the server must be stopped while they run (in the interface the server does the same work itself). `store list` and `store delete` read only the store folder, so they work while the server runs. `load` takes a case id (the file of that case in the store) or the path of a file.
- `store delete` shows the case and asks you to type its id; it removes only that file from the store (a loaded case is not touched) and writes a line to `<store>/deleted.log` (id, title, head, when, who) before the file goes. The server checks the typed id too.
- **The file.** One `CASE-12.TLP-AMBER.tar.gz` per case: the marking is in the name. Its first member is `case.json`, the manifest: the format (1), the case id, the hash of entry 1 (`origin`), the title, the question, the marking, the starting values, the run's status and outcome, the products published, the head (its sequence number and hash), the number of entries, the workbench version, when it was unloaded, and the size and sha256 of every other file. The rest is every regular file of the case folder, unchanged. Nothing is redacted or left out; a folder that holds a link or a special file is not packed, and the unload says which.
- **The record goes with the case.** The ledger records `case.unloaded` (who, the store's name and the head before it) before the file is made, so the file holds that entry and its head is the one `case.json` names. A load records `case.loaded` (who, the file's name and the head it arrived with). Every entry before them is the same, byte for byte, so `bun run verify <data_dir>/cases/CASE-1` checks a loaded case like any other, and Replay shows it from entry 0. A case that a load would refuse (a check of `verify` fails, a published folder is missing, a blob is gone) is not unloaded: the unload is refused with the reason and the case stays.
- **What may be unloaded.** Not while a run is running, a job or a query is running, or your agent is answering; pause or stop the run first. A paused or waiting run may be unloaded, and it comes back paused or waiting. The store file stays when a case is loaded; the next unload replaces it.
- **Unload after publishing.** At the publish gate a box beside Approve, "Unload after publishing", is ticked or not as `cases.on_complete` says, and you may change it before you approve. Its value is recorded on your approval, and once the run has finished as published the workbench unloads the case. `bun run investigate approve CASE-1 --unload` (or `--keep`) does the same on the command line. If that unload fails, the case stays loaded, its tile says "unload failed" with the reason, and the failure is in its ledger; it is not tried again by itself.
- **One id everywhere.** A case keeps the id it was made with, wherever it is loaded. A file whose id is held here by another case (another entry 1) is refused with "CASE-1 is taken here by another case"; the same case loaded twice is refused as "already loaded". The id counter never gives an id twice: it counts the loaded cases, the store's file names, `deleted.log` and a mark in the data folder (`cases/.high-water`) that only goes up, so an id stays used after its case was unloaded elsewhere, deleted, or while the store is unplugged.
- **A stop in the middle.** An unload writes the file under a temporary name, reads it back against `case.json`, puts it in place, and only then takes the folder out of the working set. A stop or failure before that last step leaves the case loaded; the ledger records `case.unload_failed` (at the next open, after a stop) and the next unload replaces any file already written. A load extracts to a temporary folder, checks every file and verifies the chain before the case appears, and refuses the whole file otherwise.
