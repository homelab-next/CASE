// A hand-made synthetic setup folder for the effect layer: a small pristine lake (the catalog of a synthetic lake, tables dns, flows, winsec, assets, group_members and an empty response_actions), its effect
// table, and nothing else. Hours are counted from 2026-10-01T00:00:00Z. Invented names only (`*.example`).
import { Database } from "bun:sqlite";
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { writeLakeCatalog } from "pivot/synth/format";
import { writeEffectTable } from "pivot/synth/effects/table";
import type { EffectBeat, EffectTable } from "../../src/core/effects";

export const hourly = (i: number): string => new Date(Date.parse("2026-10-01T00:00:00.000Z") + i * 3_600_000).toISOString();
const rows = (table: string, from: number, n: number, at: (i: number) => string): EffectBeat["rows"] => Array.from({ length: n }, (_, i) => ({ table, rowid: from + i, ts: at(i) }));
export const UNTIL = "2026-10-02T23:00:00.000Z";
const stop = (action: "isolate_host" | "disable_account", value: string): EffectBeat["stops"][number] => ({ action, target: { type: action === "isolate_host" ? "host" : "account", value }, until: UNTIL });

export const HOSTS = ["srv-01.example", "relay-01.example", "ws-01.example"];
export const ACCOUNTS = ["alice", "bob"];

export function effectTable(): EffectTable {
  const b = (id: string, role: EffectBeat["role"], stops: EffectBeat["stops"], revealed_by: string | null, r: EffectBeat["rows"]): EffectBeat => ({ id, storyline: "contain-takes", role, stops, revealed_by, rows: r });
  return { format: 1, lake_digest: "1".repeat(64), beats: [
    b("b1", "harm", [stop("isolate_host", "srv-01.example")], null, rows("dns", 1, 48, hourly)),
    b("b2", "response", [], "b1", rows("flows", 100, 5, (i) => hourly(30 + i))),
    b("b3", "collateral", [stop("isolate_host", "srv-01.example")], null, rows("flows", 1, 24, hourly)),
    b("b4", "harm", [stop("disable_account", "alice")], null, rows("winsec", 1, 10, hourly)),
  ] };
}

/** Writes <dir>/truth/effects.json and <dir>/truth/lake-base.sqlite (nothing at <dir>/lake.sqlite: the code under test makes the world). `rowsOver` adds that many more rows to the b3 beat (for the cap). */
export function makeEffectSetup(dir: string, table: EffectTable = effectTable()): void {
  mkdirSync(join(dir, "truth"), { recursive: true });
  writeFileSync(join(dir, "truth", "effects.json"), writeEffectTable(table));
  const db = new Database(join(dir, "truth", "lake-base.sqlite"), { create: true, readwrite: true });
  try {
    db.run("CREATE TABLE dns (ts TEXT, client_ip TEXT, query TEXT)");
    db.run("CREATE TABLE flows (ts TEXT, src_ip TEXT, dst_ip TEXT)");
    db.run("CREATE TABLE winsec (ts TEXT, target_user TEXT, host TEXT)");
    db.run("CREATE TABLE assets (host TEXT, ip TEXT, owner TEXT)");
    db.run("CREATE TABLE group_members (group_name TEXT, user TEXT, added_ts TEXT)");
    db.run("CREATE TABLE response_actions (ts TEXT, action TEXT, target TEXT, actor TEXT, ticket TEXT, result TEXT)");
    const need = new Map<string, Set<number>>();
    for (const b of table.beats) for (const r of b.rows) need.set(r.table, (need.get(r.table) ?? new Set()).add(r.rowid));
    for (const [t, ids] of need) {
      for (const id of [...ids].sort((x, y) => x - y)) {
        const ts = table.beats.flatMap((b) => b.rows).find((r) => r.table === t && r.rowid === id)!.ts;
        db.run(`INSERT INTO ${t} (rowid, ts) VALUES (?, ?)`, [id, ts]);
      }
    }
    // background rows that no beat owns: rowids 500+ in each table
    for (const t of ["dns", "flows", "winsec"]) for (let i = 0; i < 20; i++) db.run(`INSERT INTO ${t} (rowid, ts) VALUES (?, ?)`, [500 + i, hourly(i * 3)]);
    HOSTS.forEach((h, i) => db.run("INSERT INTO assets (host, ip, owner) VALUES (?, ?, ?)", [h, `192.0.2.${10 + i}`, ACCOUNTS[i % 2]!]));
    ACCOUNTS.forEach((u) => db.run("INSERT INTO group_members (group_name, user, added_ts) VALUES (?, ?, ?)", ["staff", u, hourly(0)]));
    writeLakeCatalog(db, { params: { seed: 1 }, digest: table.lake_digest, tables: [], partitions: [] });
  } finally { db.close(); }
}

/** A hand-made folder that satisfies a setup's own checks for the connector: synth.json (a stack effects setup), config.yaml, the world lake (a plain copy of the pristine one), the data folder. Nothing is built by PATH. */
export function makeConnectorSetup(dir: string, over: { params?: Record<string, unknown> } = {}): string {
  makeEffectSetup(dir);
  copyFileSync(join(dir, "truth", "lake-base.sqlite"), join(dir, "lake.sqlite"));
  mkdirSync(join(dir, "data"), { recursive: true });
  const config = join(dir, "config.yaml");
  writeFileSync(config, ["data_dir: ./data", "roots: []", "user: synth-person", "actions: { store: ./data/actions }", ""].join("\n"));
  const params = { seed: 1, start: "2026-10-01", days: 4, users: 10, hosts: 12, sites: 2, volume: 0.02, scale: 50000, layout: "stack", effects: true, ...(over.params ?? {}) };
  writeFileSync(join(dir, "synth.json"), JSON.stringify({ format: 1, params, pivot: "0.14.0", workbench: "0.35.0", digest: "1".repeat(64), storylines: [], left_out: [], model: "scripted" }));
  return config;
}
