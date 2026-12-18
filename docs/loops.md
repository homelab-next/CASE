# Loops

A **loop** is the order of work a case follows: its stages, their gates, the context each stage is given, the checks that run on a draft, and which stage runs another loop. It is a manifest (`kind: loop`) in a module root's `loops/` folder, like any other. A case is made for one loop, and its run binds the loop's version when it starts: a `loop.bound` entry names the loop, its version and its pipeline hash, and the lock (every stage, persona, rules, skill, schema and check it resolved to, each with its hash) is a blob of the case. A loop edited while a case runs on it does not change that run; the case's next run binds the new version. A case made before loops existed goes on as it did, held to the hash it recorded.

The sample has five loops:

- **Investigation** (`sample/loops/investigation.yaml`): the nine stages, Frame to Feedback, with the plan gate and the publish gate. It is the default loop (`loops.default`), and every case made without `--loop` is one of it.
- **Unknown device** (`sample/loops/unknown-device.yaml`): the investigation's nine stages written inline, for cases of the type `unknown-device`, with memory: Plan, Research and Assemble are given the shared lessons a person accepted for the type, Research and Assemble the case's notebook, Research may write a note, and Feedback proposes lessons. See [Memory](memory.md).
- **Triage** (`sample/loops/triage.yaml`): Sort, which turns a report into one question, then Investigate, which runs the investigation loop as a **child case** and brings its findings back. Triage has no gate of its own: the child's plan and publish gates are the person's, passed in the child, and while the child waits the triage case is paused, "waiting on child CASE-2". When the child publishes, its findings come back to the triage case as note cards that say where they came from (the child, its loop, its run, its head), carry the marking of the child's product, and cite nothing of the triage case. The triage run then ends as `completed`. Replaying the triage case reads the child's head and the hash of what came back from its own ledger; it never opens or re-runs the child.
- **Device check** (`sample/loops/device-check.yaml`): six stages written inline, for cases of the type `device-check` ("Which device held this address?"), on its own script. It is the target of the sample's improve run.
- **Improve** (`sample/loops/improve.yaml`): the improve loop's seven stages, Select to Adopt. See [Improve a loop](improve.md).

The command line, with `--config <file>` on each and the server stopped:

```bash
bun run loops list
bun run loops show triage
bun run loops export triage --to <dir>
bun run loops import <dir>/triage.v1.<12 hex>.loop.tar.gz
bun run loops trust triage-<12 hex>
```

`list` prints each loop with its version, the first 12 hex of its pipeline hash and its stages, or why it is not usable. `show` prints each stage with its gate, its send-back edges and its three groups (context, middleware, orchestration), each item with its source and hash. `export` writes a **loop file** into `loops.store` (`<data_dir>/loops`) unless `--to` names a folder. `import` checks a loop file and writes what it holds into a new folder of `loops.imports` (`<data_dir>/imported`), a root that is **not trusted**; `trust` adds that folder to the configuration's `roots` as trusted, after printing what it will supply. Neither `import` nor `trust` needs a usable loop, so a first import into an empty root works. What a loop file holds and never holds is in [docs/security-notes.md](security-notes.md).

A case of another loop is started with `--loop`:

```bash
bun run investigate start --loop triage --sample-fixture --title "Triage" --asked "Who is behind the traffic to 198.51.100.77?" --why "demo" \
  --start address=198.51.100.77 --from 2026-11-17T00:00:00.000Z --to 2026-11-24T00:00:00.000Z --objective sample-objective --marking TLP:GREEN
```

It prints that CASE-1 waits on child CASE-2, and the command that passes the child's gate. The child's `accept-plan` and `approve` carry the triage case on by themselves; [sample/README.md](../sample/README.md) walks through it. In the interface, the Loops tile on Home lists the loops, opens a plain outline of each, copies and edits one in forms (a save is the loop's next version), exports, imports and trusts loop files, and starts a new case from a loop; see [docs/gui-guide.md](gui-guide.md).

The configuration's `loops` block, with its defaults:

```yaml
loops:
  default: investigation          # the loop of a case made without --loop
  improve: improve                # the loop an improve request runs
  max_depth: 2                    # the most levels of child cases below a case no case started
  max_children: 8                 # the most child cases one case may start
  store: <data_dir>/loops         # where export writes and the Loops page lists loop files
  imports: <data_dir>/imported    # where an import lands; each folder is a root that is not trusted
```

`builder.profile` (default `loop-builder`) names the profile the loop builder works under. A loop may say `queue: true`, so its cases are the rows of the triage queue, and `plan_runs_first: <pivot id>`, so a model's plan without a step on that pivot is refused; a stage of role `intake` may say `intake: { register: <pivot id>, rows: <pivot id> }`. A loop file written before these says none, and is read as it was held: `intake-triage` is the queue's and it and `intake-triage-flow` run `alert_to_details` first; an intake stage reads `host_to_exhibits` and `exhibit_rows`.

A loop may declare a `flow` block that bounds the work it may send backwards: `caps` (each a whole number, held to the person's ceiling in `loops.flow_ceiling`; `replans`, `senior_data_requests`, `adversarial_routebacks` and `loose_ends_passes` are groups, and `total_backedges` binds them all), `routes_back` by challenge class, a `token_budget` set on each run when it starts, `pack: digest` (a code-made line per card, full text only where cited or bearing on an open hypothesis), `personas` and `skills` allow-lists, and `optional` stages. A second send-back on an edge with no new card and no new draft pauses the run. A plan may state up to six hypotheses and the skills and personas it needs, and an analyst may log issues that send a blocked sub-goal back to plan. `loops.flow_allow` limits what the improve loop may add to a flow, and a model manifest's `max_concurrent` limits the requests in flight to its provider. The rules and their refusals are in [docs/flow.md](flow.md). The CTI rollup's stages, caps, validate stage and the lite and triage variants are in [docs/cti-flow.md](cti-flow.md).

## Build a loop with help

The Loops page, and each loop's page, has a panel **Build with help**: a conversation with a **builder**, an agent that helps you wire a loop and what it needs (a source for a database or a service, its pivots, its field notes, a playbook, a skill, a stage). It does three things, and only three:

- **It reads** the catalogue: the loops and their stages, the sources with their fields and pivots, the connector kinds and what each needs, the roots and whether each is trusted, and whether a file it drafted would pass a save's check. What it reads has every source's location and user, every path and every secret value taken out; roots are named by their folder's name, and credentials only by their names.
- **It proposes** whole files under the root a save writes into. Each proposal is checked exactly as a save is checked, on a copy of the root with the files laid over it; one that does not pass is the builder's error, with the reasons, and you never see it. One that passes is shown to you file by file, as a diff against the file on disk. You **Accept** or **Reject** each file. Only an accepted file is written, in your name, and it is checked again against the root as it is then, so a file that needs another accepted first is refused with the reason. A file that changed on disk after it was proposed is *stale* and cannot be accepted: ask the builder to propose it again.
- **It asks for a probe**: one loaded pivot on one value, or one read-only query on one loaded source (for example the statement that lists a SQLite file's tables). Nothing runs until you **Approve** it; then it runs through the same runner and query guard as a case's queries, in your name and with your budget when it is costly, and its answer is a card of the conversation. One probe waits at a time. To probe a source or pivot it proposed, accept its file first.

The builder never decides, never writes a file and never sees a secret. A credential is named in a source by reference (`credential: <name>`), granted to its root in the configuration (`roots[].credentials`), and its value is set outside the workbench, in the secrets file or the environment. A file that holds a secret value or a key such as `password` is refused, and a value of a secret the workbench holds that is pasted into the conversation, or written by the model, is recorded as `[redacted secret]`. Each conversation is a ledger of its own, `<data_dir>/builders/BUILD-N/`, recorded like a case: what you asked, what the builder read, what it proposed, what you accepted or rejected, the probes and their answers. Its marking starts at the one you pick and rises to the strictest card a probe brought back, and that marking governs which models it may be sent to. Every file you accept is also recorded on the workbench chain as `manifest.written`, with `why: builder` and the conversation's id.

The sample has a scripted builder conversation, `sample/scripts/sample-builder.yaml`, over the sample's partner blocklist (`data/blocklist.sqlite`, generated with the rest of the sample data and named by no source): asked for the blocklist as a source with a pivot from an address, and for a loop that rechecks an address with the investigation, the builder reads the catalogue, has a deliberately bad pivot (a query that deletes) refused by the guard, and proposes the source with its field notes and the pivot `address_to_blocklist`, then the stage `recheck` and the loop **Triage recheck**. Once the four files are accepted it asks to list the blocklist's tables, then to run the new pivot on `198.51.100.77`. The two tests drive it end to end on the scripted model, the second in a real browser:

```bash
bun test tests/sample/builder-acceptance.test.ts
bun test tests/web/browser-builder.test.ts
```

## Lane sets

A loop may name a lane set with `laneset: <id>` beside `case_type`. The set is a `kind: laneset` file (1 to 9 lanes, each with an `id`, a short `title` and a one-sentence `goal`) and a component of the loop: it is in the loop's lock and hash, so a change to the set's file changes the version of every loop that names it. Cases already started keep the version they began with. A loop without `laneset` is as it always was.

The set is where a plan starts, not a fixed list. The Plan stage is given the set and proposes one sub-goal per set lane that applies (each marked `from_set: <lane id>`), adds sub-goals the case needs beyond it, and lists every set lane it leaves out in `left_out` with one line why. A plan may leave every set lane out. At the plan gate the page shows which sub-goals came from the set, which the agent added and which set lanes were left out. Accepting writes the same `lane.created` entries as before; no entry type is new. A set lane with no card and no hypothesis is a small dimmed slot in Orbit, and a left-out set lane stays a dimmed slot for the life of the case (`LEFT_OUT_STAYS` in `src/core/laneset.ts`). Only the loop applies a set (`SET_APPLIED_BY` in the same file).

The sample ships four sets in `sample/context/lanesets/`: `phishing`, `unknown-device` (named by the `unknown-device` loop), `insider` and `forensic-exam`.
