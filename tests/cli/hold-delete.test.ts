// Slice 24, Task 3 (legal hold, its own commit): `store delete` refuses a case whose working copy is under a legal hold, naming the hold, deletes nothing and logs nothing; once the hold is released it deletes.
// `unload` refuses the held case too. A case with no hold is as it was.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cases } from "../../src/cli/cases";
import { Workbench } from "../../src/core/workbench";
import type { NewCase } from "../../src/core/workbench";
import { placeHold, releaseHold } from "../../src/pipeline/hold";
import type { Actor } from "../../src/core/types";

const person: Actor = { kind: "human", id: "analyst" };
const other: Actor = { kind: "human", id: "colleague" };
const sample: NewCase = { title: "Sample", asked: "Who?", why: "test", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:AMBER" };
let dir: string, data: string, store: string, config: string;
let out: string[], err: string[], typed: string[];
const io = { log: (l: string) => void out.push(l), error: (l: string) => void err.push(l), readLine: async () => typed.shift() ?? "" };
const run = (...argv: string[]): Promise<number> => cases([...argv, "--config", config], io);
const withCase = <T>(fn: (wb: Workbench) => T): T => { const wb = Workbench.open(data, { store, onError: () => {} }); try { return fn(wb); } finally { wb.close(); } };
const hold = (act: "place" | "release", a: Actor, seat: string): void => withCase((wb) => {
  const s = wb.session("CASE-1");
  if (act === "place") placeHold(s, { actor: a, seat, scope: "case", ids: [], reason_code: "preservation-notice" });
  else releaseHold(s, { actor: a, seat, hold: 1 });
});
const file = (): string => join(store, "CASE-1.TLP-AMBER.tar.gz");

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "cli-hold-"));
  data = join(dir, "data");
  store = join(dir, "store");
  config = join(dir, "config.yaml");
  writeFileSync(config, [`data_dir: ${data}`, "user: analyst", "cases:", `  store: ${store}`, ""].join("\n"));
  out = []; err = []; typed = [];
  withCase((wb) => wb.createCase(sample, person));
  expect(await run("unload", "CASE-1")).toBe(0);
  expect(await run("load", "CASE-1")).toBe(0);
  out = []; err = [];
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

test("store delete of a case under a hold is refused, names the hold, deletes nothing and logs nothing; released, it deletes", async () => {
  hold("place", other, "authorizer");
  hold("place", person, "counsel");
  typed = ["CASE-1"];
  expect(await run("store", "delete", "CASE-1")).toBe(1);
  expect(err.join("\n")).toContain("legal hold");
  expect(err.join("\n")).toContain("hold 1");
  expect(err.join("\n")).not.toMatch(/TLP|compartment|clearance|label/i);
  expect(existsSync(file())).toBe(true);
  expect(existsSync(join(store, "deleted.log"))).toBe(false);
  hold("release", other, "authorizer");
  hold("release", person, "counsel");
  err = []; typed = ["CASE-1"];
  expect(await run("store", "delete", "CASE-1")).toBe(0);
  expect(readdirSync(store).filter((n) => n.endsWith(".tar.gz"))).toEqual([]);
});

test("one signature is not a hold: store delete goes through", async () => {
  hold("place", other, "authorizer");
  typed = ["CASE-1"];
  expect(await run("store", "delete", "CASE-1")).toBe(0);
});

test("unload of a held case is refused with the hold named, and the case stays", async () => {
  hold("place", other, "authorizer");
  hold("place", person, "counsel");
  expect(await run("unload", "CASE-1")).toBe(1);
  expect(err.join("\n")).toContain("legal hold");
  expect(existsSync(join(data, "cases", "CASE-1"))).toBe(true);
});
