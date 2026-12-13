# Family connections: read-only tiles, then CASE joins the chain

Date: 2026-12-12. **Proposed design. Not approved and not built.** Design and screen mock-ups only; no product code is in this change.

The screens are proposals for the owner to mark up: `docs/superpowers/specs/mockups/family-tiles.html` (one static file, no network, no script).
Every example name, number and hash in both files is invented.

What was read for this design, at these commits (the pins the real-module tests of sections 6.8 and 7.9 start from):

| Module | Commit | Version its `describe --json` states | Has `phase` |
|---|---|---|---|
| HUB | a985757 | 0.1.0, part 17 revision 6 patch 2 | no (it is the spine) |
| Strat2Task | 1b4f332 | 0.2.2 | yes |
| GOALS | 99c446b | 0.3.1 | yes |
| PLANS | 83d1a6d | 0.2.3 | yes |
| EVAL | 03c683e | 0.4.3 | yes |
| LEARN | 8b680c7 | 0.2.3 | yes |
| ASQ | 44de407 | 0.1.0 | no |
| HUNT | 787fe74 | 0.1.0 | no |
| CLEAR | 434de06 | 0.1.0 | no |
| HARDEN | c9dfca6 | 0.1.0 | no |
| ASSESS | eedc6ff | 0.1.0 | no |
| DETECT | e6287bd | 0.1.0 | no |
| DISSECT | 9727c7b | 0.1.0 | no |
| LOADOUT | d8cc4ca | 0.1.0 | no |
| PUBLISH | e29d60e | 0.1.0 | no |
| VOUCH | 47375de | 0.1.0 (a `hub-verifier/1`, not a library) | no |
| PATH (package `pivot`) | 1e818cf | a pinned dependency of CASE already | no |

## 1. Intent

The owner's product is one GUI, in CASE, that pulls the family's information in and has one queue of things waiting on a person. Today CASE's
only real links to the family are PATH (a pinned dependency) and LOADOUT (text copies checked by hash). Thirteen tiles of the Home page are
placeholders. HUB's registry lists CASE with an empty command and no schemas. Strat2Task can write files for CASE that CASE cannot read, and waits
for two files CASE cannot write.

This design connects CASE in two steps, each useful without the next:

- **Step 1, read-only tiles.** A placeholder tile that has a module behind it shows that module's real data. CASE reads; it writes nothing, anywhere.
- **Step 2, CASE joins the chain.** CASE says what it is (`describe`, a catalogue), takes a tasking from Strat2Task as a case a person starts, and
  writes back what happened in the formats Strat2Task, EVAL and LEARN read.

The family rule holds throughout: a module prepares, a person or an agent decides, a check verifies form only. CASE adds no decision of its own to a
module's data, and no module's answer passes a gate in CASE.

## 2. Goals, non-goals, anti-goals

### Goals

1. One shared reader for every module's `library-describe/1`, `library-catalogue/1` and `library-answer/1`, used by every tile. No reader per tile.
2. One way to find a module, the same for all of them.
3. Seven tiles live and read-only; a decision for each of the other six (section 6.4).
4. A screen that says, for every module, whether CASE found it and why a tile is empty.
5. CASE answers `describe --json` and `catalogue --json` in the family's shared schemas, so that Strat2Task's `snapshot case` and `export case` can
   complete against a real file.
6. A person can accept a Strat2Task tasking as a new case, and hand back an `s2t-outcome/1` that Strat2Task's own check passes.
7. For work that came from a HUB brief, CASE writes the `phase-outcome/1` and `phase-issue/1` records EVAL and LEARN read.
8. Every hand-over is recorded in the ledgers with the hash of what was taken or written, and `verify` checks it with no module present.

### Non-goals

- No write into any module's data folder, into a strategy folder or into a HUB case. CASE writes files into its own outbox; a person moves them.
- No decision recorded for a module (no `phase-decision/1`, no accept or reject of a lesson, a question, a plan item). Sketched in section 9.
- No retiring of CASE's own objectives, lessons, questions, report checks, controls or authorities in favour of the modules that now own them. Sketched in section 9.
- No MCP client, no MCP server, no long-running child process.
- No sign-in, no access layer, no per-person view.
- No scoring. `eval-ledger/1` is a scorer's record and CASE does not fill it in these steps.

### Anti-goals (these make it a failure even if it runs)

- Text from a module reaching the page as markup, a link that is followed, or a model's pack as an instruction.
- A tile that shows a module's invented examples as if they were the owner's data.
- A case made, a run started or a gate passed because a file arrived.
- A value read from a module's output being placed into a command line, other than an ID the module itself listed.
- A run that reads a module at run time, so that a replay needs the module.
- A date blocking, hiding or changing anything.

## 3. Constraints

Owner decisions that bind. Each says where it limits this design.

- **Acting on real systems is allowed only in synthetic setups, through the simulator** (`docs/effects.md`, 2026-12-03). Limit: a tasking whose
  match has an `action_effect` other than `read-only` is shown with that word and is still only a case a person starts; nothing here adds an action
  path. CLEAR's response plans and HARDEN's measures are shown as text in step 1 and can never be run from a tile.
- **No unattended run through the plan gate** (`docs/triggers.md`). Limit: accepting a tasking makes a case and stops. HUB's executor
  (`hub exec launch`) can therefore never get more from CASE than "filed, waiting on a person" (section 9).
- **A run reads CASE's copy of LOADOUT text** (README). Limit: the Agent inventory tile shows LOADOUT live, for reading; it never feeds a run, and
  the screen says so. `bun run context sync` stays the only way a copy is renewed.
- **No sign-in; one person, one machine.** Limit, stated in 6.7 and 7.8: every `by` and every role in what CASE writes is a stated claim, and any
  private module data is visible to whoever can reach the loopback address.
- **No enforced deadlines.** Limit: CASE passes no "as of" date to a module in step 1, shows a date a module prints as text, and nothing changes
  state on one. A tasking records when it was filed; it never expires.
- **Build progressively.** Each step is cut into slices (6.9, 7.10); the first is small. Where scope grows it is said in the slice list.
- **Screens are designed with the owner first.** The mock-ups are proposals. No screen is built from this document before the owner has marked it up.

Carried from the repository:

- **Ledger rules:** replay at N equals live at N, `verify` passes, old ledgers fold unchanged. A `GET` never writes an entry (`docs/security-notes.md`).
- **Only a person writes a manifest** into a trusted root (`saveManifests`), recorded as `manifest.written` on the workbench chain.
- **Entry types are one union and the page folds the same code** (`docs/library-registries.md`): the new entry types of step 2 are built in, not
  registered by a library.
- **Public repo:** invented names only; no host, address or path of a machine in a document, a fixture or an output.
- **Stack:** Bun, TypeScript strict, `bun test`, happy-dom and headless Chromium. TDD with real RED.

## 4. Approaches considered

### 4.1 How CASE finds a module: a command, for all of them

| Way | For | Against |
|---|---|---|
| A configured folder that CASE reads itself (as `CASE_LOADOUT_DIR` is read today) | no process is started | CASE would parse each module's native store. That store is not the contract: the contract (`docs/contract.md`, part 1) is the JSON the command prints. Fourteen stores are fourteen readers, and each breaks when its module changes a file layout |
| **A command** (chosen) | each of the fourteen libraries beside HUB has `describe --json`, `catalogue --json` and `list --json`, and all of those but CLEAR have `gaps --json` (HUB has `describe` and its own verbs). It is the contract's first front end, it is what HUB's runner uses (its own table of commands, no shell), and what it prints is hashed and versioned | it starts a process, so setting a module up turns on code, as trusting a root does. The configuration is where that is said |
| MCP (stdio) | also in the contract (part 12) | HUB lists no tools and EVAL three; `catalogue` is not one of the shared MCP verbs (`describe`, `get`, `list`, `find`, `gaps`); it needs a client and a child that stays alive. It cannot be the one way for all |

So: the configuration names each module's command as a list of words, and its data folder. Nothing is found by searching.

```yaml
family:
  modules:
    hunt:    { command: [hunt] }
    s2t:     { command: [s2t], data: <the strategy folder> }
    loadout: { command: [python3, -m, loadoutlib], cwd: <a checkout>, data: <a records folder>, seen: "0.1.0" }
```

- `command`: one to eight words, run without a shell. `cwd`: optional, for a module run from a checkout. `data`: optional. `seen`: optional, the
  version the person last looked at; a different version is a note, never a refusal.
- The token is the registry's (`hunt`, `s2t`, `loadout`), never an alias. A token CASE's built-in table does not know is refused at load.
- `CASE_LOADOUT_DIR` stays exactly what it is (the folder the context sync reads). It is not reused for the tile, so that the run-time rule and the
  display are not tied together.
- **Where the data folder goes is not the same in every module** (finding F11): HUNT and Strat2Task take `--data DIR` before the verb, the others
  after it. CASE holds one small table for this, and the real-module test holds the table true.

### 4.2 One shared reader

Run against all the tile modules today, `list --json` answers with `data.items[]` whose rows always hold `id` and `title` and nearly always
`status`, `state` and `kind`; `gaps --json` answers the same way; `catalogue --json` is one schema for all. So one reader, and each tile is a few
lines of data: which module, which verb, which keys become columns. A tile that needs more than the reader gives is a sign the tile is doing too
much.

### 4.3 What "HUB can call CASE" can mean

HUB's code calls outward in exactly two ways: a module's `phase` (and `describe`) through its runner, and an adapter through its executor. CASE is
not a phase module: a phase module keeps nothing, reads no clock and takes no action (part 17.1), and CASE does all three. So CASE can be *listed*
like a library and *handed work* like a doer, and the only process call HUB could make to CASE is a launcher adapter. The documents do not agree on
the direction (finding F1). This design takes the two parts no document disputes: CASE describes itself, and work crosses as files a person carries.
The process call is sketched in section 9.

## 5. The shared reader

One module, proposed `src/family/`, with one function that starts a module command and one that reads what it printed. Used by the server only.

**Starting a command.** As `src/pipeline/checks.ts` starts a check and as HUB's runner starts a phase: the configured words plus CASE's fixed
arguments, no shell, standard input closed, its own process group, the environment cut to `PATH` and `LANG`, the working folder `cwd` or a new empty
folder. Limits: 20 seconds; 1 MiB for a describe or an answer (the contract's message cap is 1,000,000 bytes); 16 MiB for a catalogue (part 17.4:
the real ones are 7 KB to 400 KB). At a limit the whole group is killed. Standard error is discarded and never shown.

**What may be placed on a command line.** CASE's fixed verbs and options; the configured data folder; and an ID, a section name or a platform name
that (a) the module's own catalogue or describe listed in this session and (b) is a plain token (`[A-Za-z0-9][A-Za-z0-9._:@-]{0,99}`). Nothing else,
ever: no key CASE does not know is passed on (contract part 3).

**Reading what was printed.** In this order; the first failure stops:

1. Bytes within the limit, valid UTF-8, strict JSON, no key twice, at most 24 levels deep.
2. `schema` first. Only `library-describe/1`, `library-catalogue/1` and `library-answer/1`. Another number is refused, naming both numbers.
3. `library` equals the configured token. `contract` (from describe) equals 1.
4. A catalogue's `content_sha256` is recomputed by the rule the module's describe states (`hash.field`, `hash.without`). A wrong hash refuses the
   catalogue. A catalogue with no hash is read, with a note (part 17.4, H5).
5. Exit codes as the contract gives them: 0 whole; 3 served and not whole (shown, with an amber line); 1 or 2 with an `ok: false` answer is a
   refusal whose `error.code` CASE maps to its own sentence.
6. **Projection.** The page never receives the module's JSON. The reader copies known keys into CASE's own wire shape: `{module, version, read_at,
   private, cut, more, notes[], columns[], rows[]}`. Every cell is text: control and format characters removed, white space folded, cut at 400
   characters with a counted note. A row whose `id` is not a plain token is left out and counted. At most 2,000 rows a screen; `more` says how many
   were left.
7. **Words.** A status is coloured by the tier its describe gives it (`none`, `draft`, `checked`, `proven`) and shown with its meaning. A word the
   describe does not list is shown as written, tier `none`. An `action_effect` that is not `read-only` or `changes` is shown as `destructive`.

**On the page.** Every value is a text node (the page's `h()` helper; the source has no `innerHTML`). A module's text is never passed to the
Markdown renderer in step 1; a section's text is shown preformatted. A URL in a module's text is text, not a link.

**Holding.** Answers are held in the server's memory for five minutes per module, verb and arguments; "Ask again" drops them. Nothing a module
printed is written to disk in step 1. So a case store, a case file and a ledger are untouched by a tile.

**The canonical JSON.** The family's hash is over `sort_keys`, separators `,` and `:`, non-ASCII as it is, no floating-point number. CASE's
`src/core/canonical.ts` is the ledger's. Before anything is built, one test compares the two on a shared set of vectors (keys outside the basic
plane, escapes, integers at the limits). If they differ, `src/family/` carries its own writer and the ledger's is not touched.

## 6. Step 1: read-only tiles

### 6.1 What each live tile reads

`<data>` stands for the module's configured data option, placed where that module takes it. Every command has `--json`.

| Tile | Module | Commands | The screen shows | It never |
|---|---|---|---|---|
| **Hunt** | HUNT | `catalogue`; on opening a plan `get <id> --section <s> --platform <p>` | plans by technique ID, title, status per platform, `action_effect`; a plan's sections as text with its `trust.line` first | starts a hunt, makes a case, runs a query, writes a `hunt-outcome/1`, puts a plan into a model's pack |
| **Strategy** | Strat2Task and GOALS | `s2t <data> list`; `goals list <data>`; on opening an item `s2t <data> trace <id>` or `goals get <id> <data>` | two parts, each under its module's name: Strat2Task's strategies, objectives, effects and tasks with status and label; GOALS's documents, lines of effort, objectives and authorities with state. A flat list by kind first; the tree comes later (6.9) | confirms a chain, drafts with a model, exports a tasking, edits CASE's own `objective` manifests |
| **Requirements** | ASQ | `asq list <data>`; `asq get <id> <data>` | questions with kind (PIR, RFI and the rest as ASQ words them), priority, state, who can answer, due date as text | asks, assigns, answers, accepts or rejects; touches CASE's own questions |
| **Gaps** | every module set up whose describe lists `gaps` | `<command> gaps`, one call each, side by side | one part per module, its rows and its notes; a count per module | closes or assigns a gap; merges or ranks gaps across modules |
| **Priorities** (leader) | PLANS | `plans list <data>` | planned items with state, standing and flags, in PLANS's own order | ranks, approves, rejects, prints a plan |
| **Learn** | LEARN | `learn list <data>`; `learn get <id> <data>` | lessons, proposals, analyses and decisions with state, and the library and phase each concerns | takes in a file, accepts or rejects a proposal; touches CASE's Memory |
| **Agent inventory** | LOADOUT | `loadout catalogue <data>`; `loadout get <id> <data>` | records by kind (loop, role, persona, skill, knowledge, tool, group and the rest) with state and version; beside a persona, skill or procedure CASE also holds, the existing note where CASE's copy differs | feeds a run, syncs a copy, approves a record, builds a kit |

Each tile's count on Home is the `total` of its `list` answer (Gaps: the sum over the modules that answered; Hunt and Agent inventory: the number of
catalogue items). A count is two or three words, as the GUI guide's wording rules ask.

Every screen carries one line under its heading: the module and version, the content hash for a catalogue (first eight digits), when it was read,
`private` or `public content`, and the chip `read only`.

### 6.2 The Modules screen

New, opened from a line under the Home columns ("Modules: 8 of 10 answering"). One row per module the configuration names: version, contract,
whether a data folder is set, state, and which tiles it feeds. A module with no tile (CLEAR, HARDEN, ASSESS, DETECT, DISSECT, PUBLISH, EVAL) can be
opened from here as a plain list through the same reader. **This is one screen more than the brief asked for.** It is in because "missing, old or
malformed" needs somewhere to be explained once, and because the generic list costs nothing extra once the reader exists.

`bun run family check [token]` prints the same table at a terminal, with the standard-error text a failing command printed, which the page never shows.

### 6.3 When a module is missing, old or answers badly

| What happened | Word on the tile | On the tile's screen |
|---|---|---|
| The configuration does not name it | `not set up` | one sentence, and the configuration key to add |
| The command cannot be started, runs past the limit or prints too much | `not answering` | one sentence of CASE's own; the last good answer if memory holds one, marked with its time |
| `contract` is not 1, or a schema number CASE does not know | `too old` or `not known` | refused; both numbers named |
| Not JSON, a key twice, a wrong `library`, a wrong hash, a required key missing | `not readable` | refused whole; which check failed, in CASE's words |
| A row with a bad `id` or a cell that is not text | (count unchanged) | the row is left out; "3 rows left out" |
| Exit 3 | the count | shown, with "the module says this is not whole" |
| The version differs from `seen` | the count | shown, with "changed: was 0.0.9" |
| No data folder is set and the module answers from its shipped examples | `examples` | shown under a banner on every screen: "invented examples that ship with the module" |

The last row matters (finding F10): run with no data folder, every tile module answers with exit 0 from its packaged invented records, and most say
`private: false`. Nothing in the answer says "this is not your data", so CASE must, from its own configuration.

One module failing never empties a screen that reads several (Gaps, Strategy).

### 6.4 The tiles with no module behind them

| Tile | Behind it | Step 1 |
|---|---|---|
| Ask for help | ASQ's `ask` is the nearest, and it writes | stays dimmed. A write, and a requester CASE cannot tell from anyone else |
| My requests | nothing: ASQ's `asked-by` names a module, not a person | **go** (recommended), until there is a way to say who "my" is; else stays dimmed |
| Give feedback | PUBLISH's `publish-feedback/1`, a write | stays dimmed |
| Work tickets | nothing in the family is a ticket system | stays dimmed in step 1; in step 2 it becomes the place taskings wait (7.3), under a name the owner chooses |
| Actors | nothing yet (the threat-intelligence repository is its own, later) | stays dimmed |
| My folders | nothing; the case store already lists cases | **go** (recommended), or stays dimmed |

The requester and leader roles: the leader gains the reading of the four Resources tiles the Home table already gives that role (Strategy,
Requirements, Gaps, Priorities). The requester gains nothing in step 1. The table of tiles and roles moves to one place both the server and the page
read, so that the server's check and the page's tiles cannot differ.

### 6.5 "Waiting on you"

One line above the columns, and one list behind it. In step 1 it counts CASE's own waiting gates across the loaded cases (the count the Investigate
tile's "waiting for you" already implies). In step 2 it adds the taskings not yet accepted. It is the start of the one queue.

What it does not count in the first release: things waiting inside a module (a LEARN proposal nobody decided, an ASQ answer nobody accepted). The
shared reader cannot tell them generically: each module has its own state words, and "which words mean a person is waited for" is a table per module
(question 10). The mock-up shows the count as it would look, so that the owner can say whether it is wanted.

### 6.6 Server and page

- Routes, `GET` only, behind the existing request guard: `/api/family/modules`, `/api/family/<token>/list`, `/api/family/<token>/gaps`,
  `/api/family/<token>/item/<id>`. A new reading, `family`, in `src/server/roles.ts`, checked per tile against the shared table.
- No command and no `POST` in step 1. No entry type. Nothing on the workbench chain.
- The page: one list view and one item view from the reader's wire shape, used by every tile; the Gaps view repeats the list view per module.
- `live: true` for a tile means "has a screen", as now. Whether its module answers is the count's business.

### 6.7 What stays weak

- **No sign-in.** A module's private data (a strategy, the questions, the lessons) is on the screen for whoever can open the loopback address, as a
  case is today. The role that hides the leader's tiles is the configuration's, not a person's.
- **A configured command is code the person chose to run.** CASE checks what it prints, not what it does. A module that writes, calls out or reads
  elsewhere is not stopped by CASE; the family's own "takes no action" tests are what hold that.
- **`private` is the module's word.** CASE shows it and keeps the data away from models; it cannot check it.
- **A tile is not custody.** Nothing a tile showed is recorded. A screen says when it was read and from which version; that is all.

### 6.8 Tests

- **The reader, on fixtures:** a good answer of each schema; exit 3; an unknown schema number; a wrong `library`; a key twice; 25 levels deep; a
  wrong `content_sha256`; one byte over each size limit; a stub that never ends (killed at the limit, its children too); output that is not JSON; a
  title holding `<img onerror=...>`, a control character, a right-to-left mark, 5,000 characters; an `id` with a space; a status word describe does
  not list; an `action_effect` nobody knows.
- **The page (happy-dom and headless Chromium):** hostile text is shown as text and makes no element; nothing in a module's text is a link; a failed
  module leaves the others on screen; keyboard reach and accessible names of the new screens.
- **Fences:** only one file of `src/family/` may start a family command; no caller can pass it a word that is not CASE's own, the configured folder
  or a listed plain token (a planted bypass test); nothing in `src/pipeline/`, `src/agents/` or a stage imports `src/family/` (a module's answer
  cannot reach a run or a pack); no `GET /api/family/...` writes an entry.
- **A real run against the real modules at the pinned commits.** `tests/family/pins.json` holds, for each module, the commit of the table at the
  top of this document. With `CASE_FAMILY_DIR` naming a folder of checkouts, `bun run family:real` checks each checkout is at its pin (a different
  commit fails; it is not skipped), then for each tile module runs `describe`, `catalogue`, `list` and `gaps` through the reader against the
  module's shipped examples and checks: the contract number, the recomputed hash, the row counts the module itself reports, the data-option table of
  4.1, and that every status word shown is in the module's describe. Without the variable the test prints that it did not run and why.
  `bun run family:real` is a line of the release checklist: a release that adds a tile is not tagged without it.
- **The mock-up:** a test holds that the HTML file names no host, address or home path and loads nothing.

### 6.9 Slices, existing stores, and what is out

| Slice | Holds | Useful by itself because |
|---|---|---|
| **1a (first)** | the reader; `bun run family check`; the Modules screen; the **Hunt** tile | HUNT is public, ships its own data and has the largest catalogue (706 plans, about 400 KB), so it proves the caps and the screen with no private folder at all |
| 1b | Agent inventory, Learn, Requirements, Priorities | each is one row of tile data on the same two views |
| 1c | Gaps; Strategy as two flat lists | the first screens that read several modules |
| 1d | "Waiting on you" for CASE's own gates; the Strategy tree (`s2t trace`) | scope grows here: the tree is the first view the generic reader does not give |

**An existing case store:** nothing changes. No entry type, no file in the data folder, no change to a case file or its format number. The
configuration gains one optional key, `family`; without it every family tile says `not set up` and the workbench is otherwise as it was.

**Out of step 1:** every write; any decision; a module's `phase` verb; `find` and search across modules; passing a date to a module; showing one
module's item beside a case; module text in a model's pack; the six tiles of 6.4.

## 7. Step 2: CASE joins the chain

### 7.1 Which way each hand-over runs

Read from HUB's and Strat2Task's documents. "Carried by" is who moves the file; no program in the family moves one to another module by itself.

| # | What | From, to | Format | Carried by | Says so |
|---|---|---|---|---|---|
| 1 | what CASE can do | CASE to Strat2Task | `library-catalogue/1` | a person: `s2t snapshot case --from FILE --date D` | Strat2Task design, section 4 |
| 2 | a tasking | Strat2Task to CASE | `s2t-tasking/2`; or the two files of `s2t export case` | a person | Strat2Task design 5.1; `docs/executor.md` there |
| 3 | the objective | Strat2Task to a CASE trusted root | a `kind: objective` manifest | a person ("the person copies the objective into a CASE root they trust") | Strat2Task design 5.1 |
| 4 | what the run measured | CASE to Strat2Task | `s2t-outcome/1` | a person, into the strategy folder's `records/outcomes/` | Strat2Task `docs/executor.md` |
| 5 | a brief for a step | HUB to a doer | a brief folder with `hub-brief/1` and forms | "whoever holds the brief" | HUB `docs/doers.md` |
| 6 | what was done | the doer to the HUB case | `phase-outcome/1`, `phase-issue/1`, in a folder | a person: `hub doer back CASE DIR` | HUB `docs/doers.md`, part 17.9 |
| 7 | outcomes to scoring | the HUB case to EVAL | the same records | HUB's runner (`records:outcomes` in the loop) | HUB `examples/loops/main-loop.toml` |
| 8 | a scored ledger | a scorer to the HUB case, then LEARN | `eval-ledger/1` | a person or an agent; not CASE in this step | EVAL README |
| 9 | a lesson from the work | whoever did the work to LEARN | `improvement/1` | a person: `learn intake FILE --date D --data DIR` | LEARN README |
| 10 | what CASE is | CASE to HUB | `library-describe/1`; a registry entry | `case describe --json`; the entry is HUB's file | part 17.7, contract part 14 |

Rows 2 to 4 and rows 5 to 7 are two doors for the same work (finding F2). CASE builds door one first, because it needs no change outside CASE.

### 7.2 CASE says what it is: `describe` and `catalogue`

A headless command, proposed `bun run family <verb>` with the installed name `case` (the name the registry would hold).

**`case describe --json`** prints `library-describe/1`, contract 1, `library: "case"`, `version` from `package.json`. It reads no configuration and
no data folder, and is public (contract part 14). It lists: the schemas CASE emits (`library-describe/1`, `library-catalogue/1`,
`library-answer/1`) and the ones it writes for others, each marked private (`s2t-outcome/1`, `phase-outcome/1`, `phase-issue/1`,
`improvement/1`); the commands of this section; `tools: []` (no MCP); `vocab.status` with tiers (`planned`: none; `weak-fit`: draft; `built`:
checked); `vocab.kinds: ["loop"]`; `private_inputs: ["--config"]`; the family's exit codes. `phase` is null: CASE is not a phase module, and says
so in one line of its title.

**`case catalogue --json [--config FILE] [--date D]`** prints `library-catalogue/1`:

- `items`: one for each loop of the loaded roots: `id` (the loop's id), `kind: "loop"`, `title`, `sections: []`, `status` (`built`, `planned` or
  `weak-fit`, from the roles index, the words Strat2Task's design already expects), `sha256` (the loop's pipeline hash, the same number
  `loop.bound` records in a case, so a tasking's `item_sha256` can be joined to the case that ran it).
- `vocab.measures`: the measure IDs CASE records: the seven of `src/core/mops.ts`, the flow measures, and the measures of effectiveness the loaded
  objectives list.
- `content_sha256` over everything but itself and `taken`; `taken` only from `--date`. No clock, no path, no host: the same roots give the same bytes.
- Made from the shipped sample root alone it is public. Made with `--config` it describes the owner's own loops and is private; describe says so
  for the schema, and the command prints a first line on standard error saying which it made.

This is what unblocks Strat2Task: `s2t snapshot case` and `s2t export case` need exactly this file and have only an invented one today
(`version: "0.0.0-invented"` in its example data).

**The registry.** For HUB to hold more than CASE's name, its entry needs `command = "case"`, `[module.kinds] loop = "<the loop id shape>"` and
`[module.acts] loop = false` (a loop is described; the work an outcome is written against is the task or the plan step). `schemas` stays empty: CASE
owns no schema of its own in this step, as PATH owns none. **This is a change to HUB, not to CASE, and it is not free** (finding F6): `command` is a
plain value that changes, which HUB's own rule (`docs/adopting.md`, section 10) makes a new patch that every library's vendored registry copy must
take. Nothing in step 2 needs it: Strat2Task reads the catalogue file, not the registry. Recommendation: do it with HUB's next patch (question 8).

**The contract test.** HUB's `tests/test_contract.py` (one file, standard library only) is copied into CASE's tests with its `RUN` line set to
CASE's command, and run by a `bun test` wrapper where `python3` is present. What it holds for a library with no MCP server is checked first, in the
plan.

### 7.3 Taking a tasking

**What CASE takes.** The tasking itself: `s2t-tasking/2`, JSON. Not the two export files alone. The start file (`start-<id>.json`) has no `schema`,
no hash and does not name its tasking, and the outcome CASE must write back needs the tasking's ID and two hashes the start file does not hold
(finding F3). The tasking holds everything the two files hold, under `for.case` (`objective`: the manifest's text; `start`: `{loop, objective,
title, asked, why, start_types, skills}`), plus `header.tasking_sha256`, `header.task_sha256` and `header.s2t_version`. The two export files are
accepted only beside their tasking and only if they equal its `for.case`.

**How it arrives.** A person names the file: `bun run family take FILE`, or the same from the screen with a file the person chooses. No folder is
watched, no trigger fires (`inbox` stays refused as a trigger kind). CASE copies the bytes into its own inbox, `<data_dir>/family/inbox/`, named by
their SHA-256, and records `tasking.filed` on the workbench chain.

**What is checked before it is shown** (Strat2Task's own list for an executor, `docs/executor.md` there):

1. Size (200,000 bytes, the family's limit for a record), strict JSON, `schema` exactly `s2t-tasking/2`, `library: "s2t"`.
2. `header.tasking_sha256` recomputed: the SHA-256 of the canonical JSON of the tasking without that key.
3. `gate` is `none`. Any other word, or one CASE does not know, is refused: "a person has not confirmed this task as it is now". CASE never confirms.
4. `for.case` is not null (else `for.case_reason` is shown and the tasking can only be declined).
5. The loop `for.case.start.loop` names is loaded and usable. Whether its hash is the `item_sha256` the tasking matched is shown; a difference is a
   note ("the loop changed since the tasking was written"), never a refusal (contract part 16).
6. The objective's text is checked as a save into a root is checked (on a copy of the root, by the real loader). It may hold `kind: objective`
   and nothing else.

**What the person sees and gives** (mock-up, screen 5). Every text of the tasking as one line with its label: the task, the trace, the labels that
say a model wrote something nobody accepted, `conflicts`, each match's status and `action_effect`. Then what a tasking never holds and only the
person can give: the question (prefilled from `asked` when the tasking has one), the starting values, the window, the marking. Then **Accept: make a
case** or **Decline**.

**Where a person decides.** Three places, each a person's entry: accepting or declining the tasking; writing the objective into the trusted root
(part of accept, shown before it happens); and, later, every gate of the run, unchanged. Accepting makes the case and stops. It does not start the
run.

**The ledger entries.**

| Entry | Where | By | Holds |
|---|---|---|---|
| `tasking.filed` | workbench chain | the system, when a person names a file | `{sha256, schema, tasking, tasking_sha256, task_sha256, bytes}`: the file's hash, the tasking's ID and its two own hashes, its size |
| `tasking.declined` | workbench chain | a person | `{sha256, reason}` |
| `manifest.written` (exists) | workbench chain | a person | the objective, `why: "import"`, its hash; written by `saveManifests` |
| `case.created`, `case.loop_set` (exist) | the new case, first commit | a person | as today; `objective` is the manifest's id (`s2t-<task id>`) |
| `tasking.received` | the new case, the same commit | a person | `{library: "s2t", schema, tasking, tasking_sha256, task_sha256, s2t_version, file: <blob of the tasking's bytes>, objective: {id, hash}, loop: {id, hash, matched: <item_sha256 or null>}, case_snapshot: <content_sha256 of the CASE catalogue the tasking was matched against, or null>, brief: null}` |

`tasking.received` is to a tasking what `handoff.received` is to a handoff: what the case was handed, as a blob, in its first commit.

**What is hashed.** The tasking's bytes (the blob's hash and the inbox name); the tasking's own hash (recomputed, not copied); the task's hash (as
the tasking states it; CASE cannot recompute it without the strategy folder and says so); the objective manifest as loaded from the root; the loop,
as `loop.bound` already does at the run's start.

**What custody requires, and how this meets it.**

- *A run reads only what the ledger names.* The run reads the objective from the trusted root and nothing from Strat2Task. The tasking's blob is in
  the case. A replay needs no module.
- *Only a person writes into a trusted root.* The objective goes through `saveManifests`, as the person, checked on a copy first. One open point
  for the plan: `case.created` holds the objective's id, and whether any entry of the run fixes the objective manifest's *hash* was not confirmed in
  the reading for this design. `tasking.received.objective.hash` fixes it for a tasked case either way.
- *Module text is data.* No text of the tasking enters a model's pack except through the fields a person confirmed on the accept screen (the
  question, and `why`, which the person may edit), exactly as a case typed by hand.
- *`verify` needs no module.* It checks: `tasking.received` is in the first commit, by a person; the blob's hash; the tasking hash recomputed from
  the blob; that the case's objective id is the one the entry names; and, with the workbench chain at hand, that a `tasking.filed` of that hash and
  a `manifest.written` of that objective hash precede it.

### 7.4 Writing the outcome back: `s2t-outcome/1`

**The format, exactly** (Strat2Task `strat2task/outcome.py`; JSON; these ten keys and no other):

| Key | CASE writes |
|---|---|
| `schema` | `s2t-outcome/1` |
| `library` | `s2t` (the check requires it, though CASE is the writer: finding F5) |
| `version` | the tasking's `header.s2t_version` |
| `tasking`, `tasking_sha256`, `task_sha256` | from `tasking.received` |
| `executor` | `case <CASE's version>` |
| `run` | `<case id>/<run number>` |
| `date` | the UTC date of the run's `product.published`, `YYYY-MM-DD` |
| `measures` | `[{id, value}]`: for each measure the tasking's objective lists and the run recorded, the value of its `feedback.recorded`. A number, `true` or `false`, or one line |

**When.** After the run's product is published and its feedback is recorded, the case shows "Outcome to hand back" with the exact bytes (mock-up,
screen 5) and the result of `s2t outcome check FILE --json` on them, run through the shared reader. One run, one file.

**Where a person decides.** The person presses **Write the outcome file**. Nothing writes it for them, and no gate's passing does. Then the person
carries it: CASE writes to `<data_dir>/family/outbox/<case id>/` and never into the strategy folder.

**The entry.** `outcome.written`, in the case, by a person: `{schema, sha256, file: <blob of the bytes>, about: {library: "s2t", tasking,
tasking_sha256, task_sha256}, measures: [ids], from: {seq, hash}, checked_by: {library, version, ok} | null}`. `from` is the head of the ledger the
values were computed from. `checked_by` is what the module's check said, recorded as stated; `verify` does not trust it.

**What `verify` checks, with no module:** the blob's hash; the ten keys and their types; that the three tasking fields equal `tasking.received`;
that each value equals the measure recomputed from the entries up to `from` (as `src/core/mops.ts` already recomputes before a recording is
trusted) or, for a measure a person stated, the `feedback.recorded` it names; that `from` is after the run's `product.published`.

**What cannot work as hoped** (finding F4). Strat2Task counts a run as `exercised` only when the outcome reports *every* measure of performance of
the task. CASE records seven measures of its own (seconds, queries, cost, tokens, blocked steps, send-backs, failed checks). A task's measures are
the strategy's ("hunts run", "creator explained"). Unless a task's measure names one of CASE's, `s2t export case` leaves it out of the objective
("CASE records no such measure"), CASE has nothing to report for it, and the run is kept and not counted. The screen says so before the person
accepts. Closing this is the owner's choice (question 7).

**What leaves the case.** A number or a word per measure, and three hashes. No host, account, address, window or marking: the format has no place
for them. The case's marking is shown beside the bytes so that the person sees both before writing; the file itself carries no marking, which is a
limit of the format.

### 7.5 What EVAL and LEARN read

EVAL reads `phase-outcome/1` and `phase-issue/1` (and scores nothing: a scorer fills `eval-ledger/1`). LEARN reads the filled ledger, the issues,
the outcomes, the phase documents and `improvement/1`. CASE writes three of these.

**`phase-outcome/1`** (part 17.9; exactly its keys). Possible only when CASE knows the item the work was for *and that item's own hash in its phase
document* (revision 5, E3). A tasking does not hold that hash; a HUB brief does. So this record is written for a case taken from a brief:

- `bun run family take <brief folder>` reads `brief.json` (`hub-brief/1`), checks every file of the folder against the hashes `files` gives, and
  files it as a tasking is filed. The person picks the owed item the case is for. `tasking.received` then has `library: "hub"`, the brief's `id`,
  `case` (HUB's case id, kept as a text and never taken for a CASE case id: finding F8), `step`, and `item: {library, id, sha256}` from the
  brief's `owed` row. Scope, window and marking are the person's, as for a tasking.
- After publication the case offers the outcome: `item` from the entry; `document` from the brief; `result` chosen by the person from the five
  words; `what` typed by the person (required for two of the words); `values` from the recorded measures the item's `measure` names, each with
  `how: "computed by CASE from the case ledger"`; `evidence`: the case's head hash and the published product's hash, and a locator
  `case:<case id>@<seq>`; `by: "person:<the configured user>"`; `made_at`: the time of writing. The `id` is the one the brief's form already carries.
- It is written as JSON into the outbox, in a folder shaped for `hub doer back`. `hub record check FILE` is run on the bytes first and its result
  shown. `outcome.written` records it, with `schema: "phase-outcome/1"` and `about: {library, id, sha256}`.

**`phase-issue/1`.** A person may write one from a case at any time: `item` (or null), `phase`, `kind` (one of the six words), `what` (one line),
`by`, `made_at`. CASE offers a draft for each plan step that ended blocked or failed, and the person keeps, edits or drops it. Entry:
`issue.written`, the same shape as `outcome.written`.

**`improvement/1`** for LEARN's `intake`. From a shared lesson the person **accepted** in CASE's Memory, and only on the person's press: `id`,
`author` (the configured user), `library` and `phase` the person picks from the registry's tokens, `kind`, `subject` (the lesson's title), `lessons`
(its text), `lacked`, `evidence` (hashes only), and `[[proposal]]` rows the person writes. A dry run of `learn intake FILE --date D` (no `--data`:
it writes nothing) is run on the bytes and its gap notes shown. Entry: `improvement.written` on the memory store's ledger. The lesson's marking is
shown beside the bytes; a lesson marked above what the person has set as the most that may leave is refused. The schema's owner is unsettled
(finding F7), so this is the last slice of the step.

**Not written by CASE:** `eval-ledger/1`. A score is a judgement and a scorer's record. A scoring screen is a later step.

### 7.6 Where a person decides, in one list

Naming a file to take; accept or decline; the scope, window and marking; the objective into the root; every gate of the run (unchanged); the result
word and the `what` of an outcome; writing each file; carrying each file to its module. An agent does none of these. A model may draft the `what` of
an issue as a proposal the person edits, and nothing else.

### 7.7 Server, page, commands

- `bun run family describe|catalogue|check|take|outbox` at a terminal; `case` as the installed name.
- New commands behind the request guard, a person's only (as load, unload and delete are): take, accept, decline, write outcome, write issue,
  write improvement. No agent tool reaches any of them, and a test holds it.
- New entry types, built in, each with its reducer in the page's bundle and its check in `verify`: `tasking.filed`, `tasking.declined`,
  `tasking.received`, `outcome.written`, `issue.written`, `improvement.written`. Each names the actors the fold reads it from (a person, except
  `tasking.filed`).
- Screens: the tasking list (the Work tickets tile), a tasking, and one panel in a case ("Hand back").

### 7.8 What stays weak

- **Who decided.** `by: person:<name>` and the actor of every entry are the configured user: a stated claim. HUB's proof that a person decided
  (part 19) needs a key held by a second account; CASE produces no proof, and a record it writes counts in HUB as any typed record does.
- **The task's hash** is taken from the tasking. A tasking forged with a matching `tasking_sha256` is not detected by CASE: the hash shows a file
  was not changed by accident, not who made it (Strat2Task says the same of its snapshots).
- **A person carries every file.** That is the family's design, and it means a file can be lost, carried twice or carried to the wrong folder.
  `s2t` and `hub doer back` each refuse a second copy; CASE's outbox shows what was written and when, and cannot know what arrived.
- **A module's check is run on the person's machine by a configured command.** Its word is shown and recorded as stated, never relied on by `verify`.

### 7.9 Tests

- **Unit:** each check of 7.3 with a tasking broken in that one way; a tasking with hostile text in every field; the objective check refusing a
  manifest of another kind; an outcome's bytes for a fixed case, byte for byte; `verify` failing when a blob, a value, a tasking field or the order
  of entries is changed; old ledgers fold unchanged; replay at N equals live at N across the new entries.
- **Fences:** no entry of the new types is accepted from an agent or the system where a person is named; nothing writes outside
  `<data_dir>/family/`; no code path starts a run from accept; no stage or tool can call take, accept or write.
- **Contract:** HUB's `test_contract.py` against `case describe` and `case catalogue`; same bytes under another time zone, locale and home folder.
- **A real run against the real modules at the pinned commits** (`bun run family:real`, as in 6.8), in a folder made for the test and removed after:
  1. `case catalogue --json --date D` on the sample root; `s2t snapshot case --from <it> --date D` into a copy of Strat2Task's example strategy
     folder: exit 0. This is the invented catalogue replaced by a real one.
  2. In that copy, a task matched to CASE's `investigation` loop and confirmed; `s2t tasking <task>` and `s2t export case <task> --out DIR`: exit 0,
     and the export's two files equal the tasking's `for.case`.
  3. CASE takes the tasking, accepts it with the sample's starting values, and runs the sample's scripted investigation to publication.
  4. CASE writes the outcome; `s2t outcome check FILE`: exit 0. The file is put in the copy's `records/outcomes/`; Strat2Task's status for the task
     is read and compared with what CASE's screen said it would be (`exercised`, or kept and not counted, with the reason).
  5. With HUB: a case of HUB's example loop is opened in a test folder; `hub doer brief`; CASE takes the brief; after the sample run CASE writes a
     `phase-outcome/1`; `hub record check`: exit 0; `hub doer back`: the file is `filed`; `eval phase` handed the records lists the outcome beside
     its row.
  6. An `improvement/1` from a sample lesson; `learn intake FILE --date D` as a dry run: exit 0 and the lesson it would store named.
- `verify --strict` passes on every case these make.

### 7.10 Slices, existing stores, and what is out

| Slice | Holds | Useful by itself because |
|---|---|---|
| **2a (first)** | `case describe`, `case catalogue`, the contract test | Strat2Task's `snapshot case` and `export case` complete against a real file. No entry type, no screen |
| 2b | take, accept and decline a tasking; `tasking.*` entries; the objective import; the tasking screens | a task from the strategy becomes a case with its reasons and hashes attached |
| 2c | `s2t-outcome/1`, `outcome.written`, the "Hand back" panel | the loop with Strat2Task closes: it stops waiting for a hand-written file |
| 2d | take a HUB brief; `phase-outcome/1` and `phase-issue/1` | scope grows: a second door and two more formats. EVAL and LEARN read CASE's work |
| 2e | `improvement/1` | a lesson learned in CASE reaches LEARN |

**An existing case store.**

- Old cases hold none of the new entries and fold, verify and replay exactly as before. No migration.
- A case that holds `tasking.received` or `outcome.written` must not be opened by an older workbench: an older fold skips types it does not know,
  so the case would open and its hand-over would be invisible. The release notes say so, as the notes for 0.40.0 do for theirs; the case file's
  format number is raised if the owner wants an older build to refuse instead (question 12).
- The data folder gains `family/inbox/` and `family/outbox/`. Neither is part of a case file; the bytes that matter are blobs of the case.
- A trusted root gains one objective manifest per accepted tasking (`s2t-<task id>`). A tasking for a task already imported with the same bytes
  writes nothing; with other bytes it is a new version through `saveManifests`, shown as a difference before accept.

**Out of step 2:** HUB calling CASE as a process; CASE running a HUB loop; any decision recorded for a module; filling `eval-ledger/1`; reading a
LEARN document addressed to `case`; PUBLISH's check in place of CASE's report checks; removing anything CASE has of its own; MCP; a watched folder;
sending a file anywhere.

## 8. Findings: where the documents disagree, or the hoped-for thing cannot work

Listed, not smoothed over. Each says what this design does about it.

- **F1. Who calls whom between HUB and CASE.** Part 17.1 says a hub runs loops and names the workbench as one kind of hub. HUB's outline (sections 2
  and 6) says CASE "sits on" HUB and is the owner's usual way to run loops: CASE would call HUB. The brief for this design asks that HUB be able to
  call CASE. HUB's code can call a module's `phase` or an adapter, and CASE fits only the second. *Here:* neither calls the other in step 2; files
  cross by hand.
- **F2. Two doors for the same work.** Strat2Task's design hands a task to an executor as a tasking and wants `s2t-outcome/1` back. HUB's main loop
  hands a PLANS step to a doer as a brief and wants `phase-outcome/1` back, and scores rows from `plans` only. A task and the plan step that plans it
  are one piece of work (part 17.9, H6 warns of counting twice). *Here:* both are built, the tasking first; a case records which door it came through.
- **F3. The start file cannot be answered.** `start-<id>.json` has no `schema`, no hash and no tasking ID, and `s2t-outcome/1` requires the
  tasking's ID and two hashes. *Here:* CASE takes the tasking. *For Strat2Task:* give the start file a schema and the three values, or stop writing it.
- **F4. Measures do not meet.** See 7.4. Most runs will be kept and not counted as `exercised`.
- **F5. `s2t-outcome/1` says `library: "s2t"` and carries Strat2Task's version, though an executor writes it.** The contract's part 2 says `library`
  and `version` are the emitter's. *Here:* CASE writes what the check requires and names itself in `executor`.
- **F6. Filling CASE's registry entry costs a family-wide patch** (7.2), by HUB's own pinning rule. And the entry says `package =
  "research-workbench"` while the owner means to rename the repository.
- **F7. `improvement/1` has no owner.** HUB's registry lists it under LEARN's schemas; LEARN's own describe does not list it among its schemas (only
  as an input of `phase`); its README calls it "the record CLEAR writes"; its name has no owner token, which the contract's part 2 requires.
- **F8. "Case" means two things.** A HUB case is a folder of documents with an ID every module is given as `--case`. A CASE case is a ledger. One
  HUB case may give rise to several CASE cases. *Here:* HUB's ID is kept as a labelled text in `tasking.received` and never used as a CASE id.
- **F9. "Learn" means two things.** The GUI guide's Learn tile is a research search. The family's LEARN is lessons learned, and CASE's Memory tile
  already shows CASE's own lessons. *Here:* the tile shows LEARN (question 3).
- **F10. A module with no data folder answers from invented examples**, exit 0, mostly `private: false`. *Here:* 6.3, the banner.
- **F11. The data option is not in the same place in every module** (4.1). *Here:* one table, held true by the real-module test. *For the family:* one rule.
- **F12. The contract's MCP verbs do not include `catalogue`,** and HUB serves no tools. So MCP could not be the one way to reach every module.
- **F13. A lesson addressed to CASE has no reader.** Part 17.4 delivers a lesson to the module it is `for` through that module's `phase`. The
  registry has the token `case`, so LEARN may address one to it; CASE has no `phase` and reads no phase document. Nothing is lost (LEARN lists it),
  and nothing arrives.
- **F14. A real launcher needs a proof CASE cannot give.** HUB treats an adapter as real unless marked a stand-in, and a person's go on a real one
  needs part 19's proof. See section 9.

## 9. What comes after (sketch only)

- **Step 3, decisions from the one queue.** "Waiting on you" lists what a module waits for, and CASE writes the person's `phase-decision/1` (and the
  modules' own accept and reject records) into the outbox. Needs the per-module table of waiting words, and an answer to what a typed `by` is worth
  without a proof.
- **Step 4, CASE shows and drives a HUB case.** The GUI reads `hub case status --json` and `hub loop next`, shows each phase document, and runs
  `hub loop step` when the person asks. This is "CASE sits on HUB" (F1), and the first time CASE starts a command that writes.
- **Step 5, one owner for each thing.** One at a time, each with its own migration and its own ruling: objectives and measures to Strat2Task; lessons
  and improve proposals to LEARN; questions and the planned register to ASQ; report checks to `publish check` (CASE keeps the release gate, as
  PUBLISH's design says the host does); controls and tests to ASSESS; authorities to GOALS. Until then CASE's copy is the one a run uses.
- **Step 6, HUB starts CASE.** CASE as a launcher adapter (`hub-adapter/1`: `describe`, `start`, `status`, `stop`). By the owner's rule on the plan
  gate, `start` can only file the brief and answer `started` with a handle; the person does the rest. By HUB's rule it is a real adapter, so the
  go needs part 19's proof, a verifier and a key register (F14). It buys one saved hand movement; it is last for that reason.
- **Later still:** the requester's tiles (Ask for help through ASQ's `ask`, Give feedback through PUBLISH), which need to know who is asking; a
  scoring screen for `eval-ledger/1`; module text beside a case (a hunt plan as a reference card), which is the first time a module's text would
  reach a model and needs its own design.

## 10. Questions only the owner can answer

**Answered by the owner on 2026-12-12 (slice 1a is built on these):** question 3, the Learn tile is LEARN's lessons; question 4, My requests and My folders are removed, and Ask for help, Give feedback and Actors stay dimmed; question 5, the Modules screen is kept; question 6, yes, under a banner. One thing found in building: HUNT's shipped plans are its public library and not invented examples, so the banner says which of the two a module ships, from an entry in CASE's own table of modules. The other questions are open.

Each with a recommendation. Any ruling here may be overruled later.

1. **Which door first: Strat2Task's tasking, or HUB's brief?** Recommended: the tasking (2b, 2c), then the brief (2d). The tasking needs no change
   outside CASE and Strat2Task's design already waits on it.
2. **Does Work tickets become the place taskings wait, and under what name?** Recommended: yes, renamed "Taskings". A ticket system is not in the family.
3. **Is the Learn tile LEARN's lessons, or the research search of the GUI guide?** Recommended: LEARN's lessons. The research panel leaves the screen
   map until it is asked for again. Memory stays as it is until step 5.
4. **The tiles with nothing behind them.** Recommended: remove My requests and My folders; keep Ask for help, Give feedback and Actors dimmed, because
   each has a known home coming.
5. **One screen more than asked: Modules.** Recommended: keep it. It is where a failing module is explained, and it reaches the seven modules with no tile.
6. **May a tile show a module's shipped invented examples when no data folder is set?** Recommended: yes, under the banner; it makes the first set-up
   visible. The other choice is to show nothing until a folder is set.
7. **Measures that do not meet (F4).** Three ways: (a) tasks name CASE's seven measures where they fit, and the rest stay uncounted; (b) at feedback a
   person may state a value for a task measure CASE cannot compute, recorded as stated; (c) Strat2Task stops asking for every measure. Recommended:
   (a) now, (b) in slice 2c if real use shows most runs uncounted. (c) is Strat2Task's to decide.
8. **CASE's registry entry in HUB (F6): now, or with HUB's next patch?** Recommended: with the next patch. And the command name: `case`.
9. **Is the catalogue CASE makes from the owner's roots private?** Recommended: yes by default; public only when made from the shipped sample root.
10. **Should "Waiting on you" count what waits inside a module?** Recommended: not in the first release. It needs a table of state words per module,
    and it is where a count could be wrong without anyone noticing.
11. **Private module data on a screen with no sign-in, and the leader reading four tiles.** Recommended: accept both, and say so in
    `docs/security-notes.md`. It is the same exposure a case has today.
12. **Should an older workbench refuse a case that holds the new entries?** Recommended: yes, by raising the case file's format number in slice 2b,
    so that a hand-over cannot be silently invisible.
13. **`improvement/1` from CASE: from an accepted lesson only, on the person's press?** Recommended: yes, and only after F7 is settled with LEARN.
14. **A date for the modules.** ASQ, GOALS and LOADOUT flag what has lapsed only when given an "as of" date. Recommended: give none in step 1 and
    show the module's own note that it did not check. Showing a flag blocks nothing, so this can change without a ruling on deadlines.
