// The world lake (slice 25, R1). The pristine lake PATH built stays at <setup>/truth/lake-base.sqlite; the lake the analyst's connector reads, <setup>/lake.sqlite, is a copy of it (a plain file copy, never
// vacuumed, so every rowid is the base's) from which the rows of every `response` beat start absent. Applying the action store then (1) deletes, by rowid, the rows the effect rule masks, (2) copies back
// from the base, by rowid, the response rows the rule reveals, and (3) rewrites the `response_actions` table from the store, all in one transaction, so a stop in the middle changes nothing. The result is
// a pure function of (base lake, effect table, the store's actions in order): applying twice, or from scratch, gives the same world (`worldProblem` holds a world to a rebuild). Rows are changed by rowid
// only, and only tagged rows are touched, so no per-day numbering is broken. Only this module and the Judge read the effect table.
import { Database } from "bun:sqlite";
import { copyFileSync, existsSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { readLakeCatalog } from "pivot/synth/format";
import { actionIdOf } from "../core/actguards";
import { executionSourceProblem } from "../core/action-proof";
import { actionRefs, ActionRefused } from "../core/actstore";
import type { ActionEntry, ActionRequest, ActionStore, SourceCheck } from "../core/actstore";
import { ACTION_LIMITS, effectState, rowEffects, rowsOfAction } from "../core/effects";
import type { EffectTable, RowRef } from "../core/effects";
import { loadEffectTable } from "./effect-table";
import { worldPaths, BASE_LAKE, WORLD_LAKE } from "./world-paths";

export { BASE_LAKE, WORLD_LAKE, worldPaths };
const BUSY_MS = 10_000;
const quote = (name: string): string => `"${name.replace(/"/g, '""')}"`;
export type WorldHook = (step: "deleted" | "restored" | "recorded") => void;

interface Shape { cols: string[]; alias: boolean }
function shapeOf(db: Database, schema: "main" | "base", table: string): Shape {
  const info = db.query(`PRAGMA ${schema}.table_info(${quote(table)})`).all() as { name: string; type: string; pk: number }[];
  if (info.length === 0) throw new Error(`the effect table names the table ${table}, which the ${schema === "main" ? "world" : "pristine"} lake does not have`);
  const pks = info.filter((c) => c.pk > 0);
  return { cols: info.map((c) => c.name), alias: pks.length === 1 && pks[0]!.type.toUpperCase() === "INTEGER" };
}

/** Opens the effect table of the setup and holds it to the pristine lake: the table's lake_digest is the base's catalog digest. */
function tableOf(dir: string): EffectTable {
  const table = loadEffectTable(dir);
  if (typeof table === "string") throw new ActionRefused(table);
  const db = new Database(worldPaths(dir).base, { readonly: true });
  try {
    const digest = readLakeCatalog(db)?.digest;
    if (digest !== table.lake_digest) throw new ActionRefused("the effect table is for another lake than the setup's pristine lake (its lake_digest is not the lake's digest)");
  } finally { db.close(); }
  return table;
}

function group(rows: readonly RowRef[]): Map<string, number[]> {
  const m = new Map<string, number[]>();
  for (const r of rows) m.set(r.table, [...(m.get(r.table) ?? []), r.rowid]);
  return m;
}

/** Applies `actions` (the store's, in order) to the lake at `world`, taking restored rows from `base`: one transaction, deterministic and idempotent. */
function applyTo(world: string, base: string, table: EffectTable, actions: readonly ActionEntry[], hook?: WorldHook): void {
  const effects = rowEffects(table, effectState(table, actions));
  const restore = new Set(effects.restore.map((r) => `${r.table}#${r.rowid}`));
  const remove = [...effects.hidden.filter((r) => !restore.has(`${r.table}#${r.rowid}`)), ...effects.delete];
  // every tagged row the rule leaves present is put back if it is missing (a revealed response row; and a world that drifted is mended): INSERT OR IGNORE changes nothing that is there
  const gone = new Set(remove.map((r) => `${r.table}#${r.rowid}`));
  const present = table.beats.flatMap((b) => b.rows.map((r) => ({ table: r.table, rowid: r.rowid }))).filter((r) => !gone.has(`${r.table}#${r.rowid}`));
  const db = new Database(world, { readwrite: true });
  try {
    db.run(`PRAGMA busy_timeout = ${BUSY_MS}`);
    db.run("ATTACH DATABASE ? AS base", [base]);
    db.run("BEGIN IMMEDIATE");
    try {
      for (const [t, ids] of group(remove)) {
        shapeOf(db, "main", t);
        const stmt = db.prepare(`DELETE FROM main.${quote(t)} WHERE rowid = ?`);
        for (const id of ids) stmt.run(id);
      }
      hook?.("deleted");
      for (const [t, ids] of group(present)) {
        const { cols, alias } = shapeOf(db, "main", t);
        shapeOf(db, "base", t);
        const list = cols.map(quote).join(", ");
        const stmt = db.prepare(`INSERT OR IGNORE INTO main.${quote(t)} (${alias ? "" : "rowid, "}${list}) SELECT ${alias ? "" : "rowid, "}${list} FROM base.${quote(t)} WHERE rowid = ?`);
        for (const id of ids) stmt.run(id);
      }
      hook?.("restored");
      shapeOf(db, "main", "response_actions");
      db.run("DELETE FROM main.response_actions");
      const insert = db.prepare("INSERT INTO main.response_actions (ts, action, target, actor, ticket, result) VALUES (?, ?, ?, ?, ?, ?)");
      for (const a of actions) insert.run(a.at, a.kind, a.target, a.actor, a.id, "accepted");
      hook?.("recorded");
      db.run("COMMIT");
    } catch (err) {
      try { db.run("ROLLBACK"); } catch { /* nothing to roll back */ }
      throw err;
    }
  } finally {
    db.close();
  }
}

/**
 * Makes the world lake from the pristine one: moves a lake that PATH just built to truth/lake-base.sqlite when there is no base yet, copies the base to the world lake (replacing it, so
 * every action is forgotten: call `rebuildWorld` after), and hides the response rows. Not for a lake an analyst is reading.
 */
export function materialiseWorld(dir: string): void {
  const { base, world } = worldPaths(dir);
  if (!existsSync(base)) {
    if (!existsSync(world)) throw new Error(`${dir} has no lake to make a world from`);
    renameSync(world, base);
  }
  const table = tableOf(dir);
  const tmp = `${world}.tmp-${process.pid}`;
  try {
    copyFileSync(base, tmp);
    renameSync(tmp, world);
  } finally {
    rmSync(tmp, { force: true });
  }
  applyTo(world, base, table, []);
}

/** Applies `actions` to the world lake at <dir>/lake.sqlite: idempotent, one transaction. `hook` (a test's) is called after each step and may throw to stop there. */
function applyWorld(dir: string, actions: readonly ActionEntry[], hook?: WorldHook): void {
  const { base, world } = worldPaths(dir);
  applyTo(world, base, tableOf(dir), actions, hook);
}

/**
 * The ONE way another module re-makes the world from the store, and it makes the proof itself: `caseDirOf` is only the READER of the cases (a case id to the folder of its ledger, or null for a case that is not loaded), never the
 * verdict. For each store entry this runs the shared source proof (executionSourceProblem: the case's own ledger read now, its fold, the request, every approval, the quorum, the hashes) on the case it names; an entry whose case
 * is not read or whose proof fails is kept out of the world and `say` is told why. So a stop between entering an action and applying it is completed once, and a drifted world is mended, from entries whose source stands, and
 * no caller can pass a verdict of its own (a callback that finds no case applies nothing). `hook` is a test's crash point. The unfiltered appliers are private to this module.
 */
export function rebuildWorld(dir: string, store: ActionStore, caseDirOf: (caseId: string) => string | null, say: (sentence: string) => void = () => undefined, hook?: WorldHook): void {
  const stands = store.state.entries.filter((e) => {
    let why: string | null;
    try {
      const caseDir = caseDirOf(e.source.case);
      why = caseDir === null ? `its source case ${e.source.case} is not loaded` : executionSourceProblem(caseDir, e.source, { kind: e.kind, target: e.target, at: e.at, actor: e.actor });
    } catch { why = `its source case ${e.source.case} cannot be read`; }
    if (why !== null) say(`the action store's ${e.id} (${e.kind} on ${e.target}, from ${e.source.case}) is not applied to the world: ${why}`);
    return why === null;
  });
  applyWorld(dir, stands, hook);
}

/** What `rows` hold in `file`, for the tagged rowids of the effect table and the response_actions table: one string per table, so two worlds can be compared. */
function digestOf(file: string, table: EffectTable): Map<string, string> {
  const want = new Map<string, Set<number>>();
  for (const b of table.beats) for (const r of b.rows) want.set(r.table, (want.get(r.table) ?? new Set()).add(r.rowid));
  const db = new Database(file, { readonly: true });
  const out = new Map<string, string>();
  try {
    for (const [t, ids] of [...want].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
      const list = [...ids].sort((a, b) => a - b);
      const parts: string[] = [];
      for (let i = 0; i < list.length; i += 500) {
        const chunk = list.slice(i, i + 500);
        parts.push(JSON.stringify(db.query(`SELECT rowid AS _rowid, * FROM ${quote(t)} WHERE rowid IN (${chunk.map(() => "?").join(",")}) ORDER BY rowid`).all(...chunk)));
      }
      out.set(t, parts.join("\n"));
    }
    out.set("response_actions", JSON.stringify(db.query("SELECT rowid AS _rowid, * FROM response_actions ORDER BY rowid").all()));
  } finally { db.close(); }
  return out;
}

/**
 * Holds the world lake to a rebuild from scratch: the pristine lake copied into a folder of its own inside the setup, the store's actions applied, and the rows the effect table names (and the
 * response_actions table) compared with the world's. A sentence naming the first table that differs, or null. The folder it makes is removed by its exact path.
 */
export function worldProblem(dir: string, actions: readonly ActionEntry[]): string | null {
  const table = tableOf(dir);
  const { base, world } = worldPaths(dir);
  const scratch = mkdtempSync(join(dir, ".world-check-"));
  try {
    const file = join(scratch, "lake.sqlite");
    copyFileSync(base, file);
    applyTo(file, base, table, []);
    applyTo(file, base, table, actions);
    const want = digestOf(file, table), have = digestOf(world, table);
    for (const [t, d] of want) if (have.get(t) !== d) return `the world lake's table ${t} is not what a rebuild from the pristine lake and the action store gives`;
    return null;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/**
 * Enters an executed action in the store and applies it to the world: refused (writing nothing) when the effect table cannot be read or the action would change more than `limit` rows of the world
 * (5000 by default), then the store's entry, then the world, so a stop between the two is completed by `rebuildWorld`. Idempotent by the source. The store runs `check` (the source's proof) inside its own transaction, and the whole of it, entry and apply, is one step on the store.
 */
export function enterAction(dir: string, store: ActionStore, source: { case: string; seq: number; hash: string }, req: ActionRequest, check: SourceCheck, opts: { limit?: number } = {}): { entry: ActionEntry; fresh: boolean } {
  const limit = opts.limit ?? ACTION_LIMITS.world_rows_per_action;
  const table = tableOf(dir);
  return store.atomic(() => {
    const before = actionRefs(store.state);
    const rows = rowsOfAction(table, before, { id: actionIdOf(before.length + 1), kind: req.kind, target: req.target, at: req.at, seq: 0 });
    if (rows > limit) throw new ActionRefused(`the action would change ${rows} rows of the world, more than the limit of ${limit}`);
    const done = store.enter(source, req, check);
    applyWorld(dir, store.state.entries);
    return done;
  });
}
