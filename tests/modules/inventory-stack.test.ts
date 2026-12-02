// Slice 25, task 5: the public inventory of a stack lake is its CMDB (itsm_cmdb_ci: hosts by name, accounts by owned_by); a lake that has the hand-made fixture's tables (assets, group_members) is read as before; a lake
// with neither has an empty inventory. Exact spellings only.
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { inventory } from "../../src/modules/response/refuse";

let tmp: string;
beforeAll(() => { tmp = mkdtempSync(join(tmpdir(), "inventory-")); });
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const lake = (name: string, sql: string[]): string => { const f = join(tmp, name); const db = new Database(f, { create: true, readwrite: true }); for (const s of sql) db.run(s); db.close(); return f; };

test("a stack lake's inventory is its CMDB: hosts by name, accounts by owner", () => {
  const f = lake("stack.sqlite", ["CREATE TABLE itsm_cmdb_ci (name TEXT, owned_by TEXT)", "INSERT INTO itsm_cmdb_ci VALUES ('srv-01.example', 'svc.deploy'), ('ws-01.example', 'a.user')"]);
  const inv = inventory(f);
  expect([...inv.hosts].sort()).toEqual(["srv-01.example", "ws-01.example"]);
  expect([...inv.accounts].sort()).toEqual(["a.user", "svc.deploy"]);
  expect(inv.hosts.has("SRV-01.example")).toBe(false);
});

test("the hand-made fixture's tables are read as before, and both sets are the union when a lake has both; a lake with neither has none", () => {
  const f = lake("both.sqlite", ["CREATE TABLE assets (host TEXT, owner TEXT)", "CREATE TABLE group_members (user TEXT)", "CREATE TABLE itsm_cmdb_ci (name TEXT, owned_by TEXT)",
    "INSERT INTO assets VALUES ('h1.example', 'o1')", "INSERT INTO group_members VALUES ('u1')", "INSERT INTO itsm_cmdb_ci VALUES ('h2.example', 'o2')"]);
  const inv = inventory(f);
  expect([...inv.hosts].sort()).toEqual(["h1.example", "h2.example"]);
  expect([...inv.accounts].sort()).toEqual(["o1", "o2", "u1"]);
  const none = inventory(lake("none.sqlite", ["CREATE TABLE other (x TEXT)"]));
  expect(none.hosts.size + none.accounts.size).toBe(0);
});
