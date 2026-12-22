# CASE: Case Analysis & Synthesis Environment

CASE is an analyst workbench with a browser page. You ask a question about your own network, agents plan and run the queries and draft findings, and you stay at the gates: nothing is published until you press Approve. TypeScript on Bun (1.3 or later), version 0.41.0. Apache License 2.0 (`LICENSE`, `NOTICE`). Inside the code it still carries the old name `research-workbench`, and the page is titled Workbench; on GitHub it is `homelab-next/CASE`. More on names and the ledger: [docs/about.md](docs/about.md).

https://github.com/user-attachments/assets/3a247dc2-f72b-4111-9b65-8d80deb48aac

## Status

- Built: one investigation, end to end, on one machine, for one person. Every action goes into an append-only ledger chained by hashes, so any finding can be traced to the bytes behind it, re-run and replayed (`bun run verify`).
- Built: plan gate and publish gate, loops, shared memory, an improve loop that scores changed loops against known answers, signed gates with seats, handoffs between cases, triggers, registers, and a synthetic company to practise on. Each has a page under docs/ (list at the end).
- Built, small: the first family connection. A Hunt tile and a Modules screen show what HUNT holds, read only.
- Not built: sign-in or more than one user, a way to end a query already started, acting on a real system. What is known to be missing is in [docs/known-limits.md](docs/known-limits.md).
- Depends on PATH (`homelab-next/PATH`, the catalogue, query guard and route search), pinned to the tag `v0.18.1` in `package.json`. There is no third-party runtime dependency.

## Run the sample

The sample is invented data with one planted story and a scripted model. It needs no model server and contacts nothing outside this machine.

```bash
bun install
bun run serve --sample-fixture
```

It prints `Workbench: http://127.0.0.1:4747/` (the port is the configured one) and keeps running; stop it with Ctrl-C. Open that address in a browser. The sample data is generated on the first run. `--sample-fixture` also starts a stand-in reputation service on `127.0.0.1:4801`. To reach the publish gate:

1. On Home, click "+ New investigation".
2. Give it a title, a question and a reason. Add the starting value `address` = `198.51.100.77`. Set the window from `2026-11-17T00:00:00.000Z` to `2026-11-24T00:00:00.000Z`, the objective `sample-objective` and the marking `TLP:GREEN`.
3. Click "Create and frame the run". The run stops at the plan gate, in the Steps lens.
4. Give the one costly step a budget of 1, then click "Accept: run N steps".
5. The run goes on and stops at the publish gate, in the Narrative lens. Read the draft. "Approve: publish draft N" is your choice. Nothing presses it for you.

[sample/README.md](sample/README.md) gives the story behind the data.

The same run works without a browser. Each command stops where a person must decide:

```bash
bun run investigate start --sample-fixture --title "Sample" --asked "Who is behind the traffic to 198.51.100.77?" --why "demo" \
  --start address=198.51.100.77 --from 2026-11-17T00:00:00.000Z --to 2026-11-24T00:00:00.000Z --objective sample-objective --marking TLP:GREEN
bun run investigate accept-plan CASE-1 --budget s3=1 --sample-fixture
bun run investigate approve CASE-1
bun run verify <data_dir>/cases/CASE-1
```

The first prints `CASE-1 waiting waiting=plan` and the plan's steps. The second prints `CASE-1 waiting waiting=publish ...`. The third prints `CASE-1 finished published=published/1`. The last prints `chain intact`, the entry count, and exits 0 when every check passes.

## Point it at your own data

```bash
bun run new-root ~/workbench/root --base-url http://127.0.0.1:1234/v1 --model example/model-a
```

It makes a root outside this repository and prints a configuration. Save it, define your value types and sources, run `bun run preflight --config <file>`, then `bun run serve --config <file>`. Keep the configuration, root and data outside this repository. The full walk-through, with the query guard, credentials and markings, is [docs/own-data.md](docs/own-data.md).

## The commands

| Command | What it does |
| --- | --- |
| `serve` | Opens the workbench page on loopback. |
| `investigate` | Starts a case, accepts a plan, approves a draft, from the command line. |
| `verify` | Recomputes a case's hash chain, blobs and checks, with no server. |
| `preflight` | Checks your files and model server before a run; contacts no data source. |
| `new-root` | Makes a module root of your own. |
| `cases` | Unloads, loads and lists cases in the case store. |
| `loops` | Lists, shows, exports, imports and trusts loops. |
| `memory` | Proposes, accepts, rejects and exports shared lessons. |
| `improve` | Sets known answers and runs the improve loop. |
| `synth` | Builds and works a synthetic company. |
| `roles` | Reads the NICE work-role index. |
| `context`, `personas` | Syncs persona, skill and rule copies from LOADOUT. |
| `family` | `family check` prints the Modules screen at a terminal. |
| `sample:data`, `sample:fixture` | Generates the sample data; starts the stand-in reputation service. |

## What it does not do

- It answers on `127.0.0.1` only and has no sign-in. See [docs/security-notes.md](docs/security-notes.md).
- It sends a query only through its own runner and guard, and records every one. Preflight sends one fixed test question to your model server and nothing else anywhere.
- It does not publish by itself, and it does not act on a real system: acting is refused outside a synthetic setup.
- A family module is read, never changed. Setting one up turns on code you chose, as trusting a root does.

## Where it sits in the family

CASE reads other modules of the family through the commands its configuration names; today that is the Hunt tile reading HUNT. It installs PATH at a pinned release. See HUB's [family page](https://github.com/homelab-next/HUB/blob/main/docs/family.md).

## Where to read more

- [docs/about.md](docs/about.md): what the workbench is, in full, and how it is named.
- [docs/own-data.md](docs/own-data.md): sources, guard, credentials, markings, playbooks, inventories, preflight, a local model.
- [docs/gui-guide.md](docs/gui-guide.md): the browser screens.
- [docs/the-person.md](docs/the-person.md): your statements, overrules, questions and the plan explorer.
- [docs/custody-and-cases.md](docs/custody-and-cases.md): custody, `verify`, and loading and unloading cases.
- [docs/loops.md](docs/loops.md), [docs/flow.md](docs/flow.md), [docs/cti-flow.md](docs/cti-flow.md): loops and their limits.
- [docs/video/case-in-the-hub.mp4](docs/video/case-in-the-hub.mp4) (video, 4 min 14 s): CASE in the hub, pulling in loops and phases.
- [docs/explorer/intel-cycle.html](docs/explorer/intel-cycle.html): Intel cycle explorer: an interactive map of where each repo sits in the intel cycle and the loops that spin off it. Download the file and open it in a browser; GitHub shows it as source.
- [docs/memory.md](docs/memory.md), [docs/improve.md](docs/improve.md), [docs/known-answers.md](docs/known-answers.md): memory and the improve loop.
- [docs/seats.md](docs/seats.md), [docs/handoffs.md](docs/handoffs.md), [docs/triggers.md](docs/triggers.md), [docs/registers.md](docs/registers.md), [docs/compartments.md](docs/compartments.md): seats, signed gates, handoffs, triggers, registers.
- [docs/synthetic-company.md](docs/synthetic-company.md), [docs/triage.md](docs/triage.md), [docs/org-data.md](docs/org-data.md), [docs/insider-legal.md](docs/insider-legal.md), [docs/evidence.md](docs/evidence.md), [docs/effects.md](docs/effects.md): the synthetic company and its layers.
- [docs/nice-roles.md](docs/nice-roles.md), [docs/family-modules.md](docs/family-modules.md), [docs/library-registries.md](docs/library-registries.md), [docs/security-notes.md](docs/security-notes.md), [docs/known-limits.md](docs/known-limits.md).
- [docs/releases.md](docs/releases.md): release notes, newest first.
- [docs/superpowers/specs/2026-11-23-investigation-slice-design.md](docs/superpowers/specs/2026-11-23-investigation-slice-design.md): the design of the first slice and what it leaves out.

Tests: `bun test` (the whole suite takes about 25 minutes; `bun test tests/repo` covers this README and the docs).

Before a push: `tools/check` (the privacy scan, the copies, the suite; `--fast` for the quick part).
Pre-push hook: `tools/install-prepush-hook.sh` (add `--fast` for the quick part).
