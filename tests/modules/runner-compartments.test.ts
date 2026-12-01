// Slice 23, Task 3 (step 3): a card made from a source's result carries the source's compartment labels (PATH's manifest field), sorted; a source with none makes the card it always made.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Workbench } from "../../src/core/workbench";
import type { CaseSession } from "../../src/core/session";
import type { Actor } from "../../src/core/types";
import { Observables } from "../../src/modules/observables";
import { ConnectorPool } from "../../src/modules/connectors";
import { loadRegistry } from "../../src/modules/registry-record";
import { runQuery } from "../../src/modules/runner";
import { Secrets } from "../../src/modules/secrets";

const human: Actor = { kind: "human", id: "analyst" };
const win = { from: "2026-01-01T00:00:00.000Z", to: "2026-02-01T00:00:00.000Z" };
const observables = new Observables([{ id: "address", title: "Address", pattern: "^(?:\\d{1,3}\\.){3}\\d{1,3}$" }]);
let dir: string;
let wb: Workbench;
let s: CaseSession;
let pool: ConnectorPool;

const source = (id: string, extra: string): string => `kind: source\nid: ${id}\ntitle: ${id}\nconnector: files\nlocation: data\nmarking: "TLP:AMBER"\nwhere: machine\n${extra}tables:\n  - { name: t, file: t.csv, format: csv, time_column: null, columns: [{ name: who, type: null }] }\n`;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "runner-compartments-"));
  const root = join(dir, "root");
  mkdirSync(join(root, "sources", "data"), { recursive: true });
  writeFileSync(join(root, "sources", "data", "t.csv"), "who\nperson-a\nperson-b\n");
  writeFileSync(join(root, "sources", "labelled.yaml"), source("labelled", "compartment: [privileged-legal, insider]\n".replace("privileged-legal, insider", "insider, privileged-legal")));
  writeFileSync(join(root, "sources", "plain.yaml"), source("plain", ""));
  const registry = loadRegistry([{ path: root, trusted: true, credentials: [] }]);
  expect(registry.problems.map((p) => p.error)).toEqual([]);
  pool = new ConnectorPool({ secrets: new Secrets({}, null), observables });
  wb = Workbench.open(join(dir, "data"), { onError: () => {} });
  s = wb.createCase({ title: "t", asked: "a", why: "w", starting: [], window: win, objective: null, marking: "TLP:AMBER" }, human);
  deps = { registry, pool, observables };
});
let deps: Parameters<typeof runQuery>[1];
afterEach(() => { pool.closeAll(); try { wb.close(); } catch { /* closed */ } rmSync(dir, { recursive: true, force: true }); });

const ask = (id: string) => runQuery(s, deps, { source: id, text: "select who from t", bound: { value: "x" }, window: win, why: "look", actor: human });

test("a result card carries its source's labels, sorted; a source with none makes a card with no key", async () => {
  const a = await ask("labelled");
  if (a.status !== "done") throw new Error(JSON.stringify(a));
  expect(s.state.cards[a.card!]!.compartments).toEqual(["insider", "privileged-legal"]);
  const b = await ask("plain");
  if (b.status !== "done") throw new Error(JSON.stringify(b));
  expect(Object.keys(s.state.cards[b.card!]!)).not.toContain("compartments");
  expect(s.state.skipped).toEqual([]);
});
