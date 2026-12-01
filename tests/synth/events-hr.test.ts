// Slice 22, Task 4 (step 4): the `hr.leave` event subject of a synthetic setup: a leave the HR table records, at the time it takes effect. It reads the lake's public hr_events rows
// (account, effective time) and nothing of any truth; it offers no verdict, only "this account's leave took effect". A real setup has no source. Synthetic rows only.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { EVENT_SUBJECTS } from "../../src/core/trigger";
import * as events from "../../src/synth/events";
import { scratchDir } from "../helpers/scratch";

let tmp: string;
beforeAll(() => {
  tmp = scratchDir("events-hr-");
  const db = new Database(join(tmp, "lake.sqlite"));
  db.exec("create table hr_events (id text, recorded_at text, effective_at text, account text, kind text, from_unit text, to_unit text, manager text, ticket text)");
  const row = db.prepare("insert into hr_events values (?, ?, ?, ?, ?, ?, ?, ?, ?)");
  row.run("hr-1", "2026-10-03T09:00:00.000Z", "2026-10-05T00:00:00.000Z", "a.one", "leave", "unit-a", null, "m.boss", "HR-1001");
  row.run("hr-1", "2026-10-03T09:00:00.000Z", "2026-10-05T00:00:00.000Z", "a.one", "leave", "unit-a", null, "m.boss", "HR-1001");
  row.run("hr-2", "2026-10-04T09:00:00.000Z", "2026-10-10T00:00:00.000Z", "b.two", "leave", "unit-b", null, "m.boss", "HR-1002");
  row.run("hr-3", "2026-10-02T09:00:00.000Z", "2026-10-02T00:00:00.000Z", "c.three", "notice", "unit-a", null, "m.boss", "HR-1003");
  row.run("hr-4", "2026-10-06T09:00:00.000Z", "2026-10-12T00:00:00.000Z", "d.four", "join", null, "unit-c", "m.boss", "HR-1004");
  db.close();
});
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

test("hr.leave is an event subject a loop may name", () => {
  expect([...EVENT_SUBJECTS]).toContain("hr.leave");
});

test("the source offers each leave once, at its effective time, with the account as the only starting value, and nothing else", () => {
  const make = (events as unknown as Record<string, unknown>).hrLeaveSource as ((dir: string) => { due(s: string, a: string, u: string): { key: string; at: string; title?: string; question?: string; observables: { type: string; value: string }[]; window: { from: string | null; to: string | null } }[] }) | undefined;
  expect(typeof make).toBe("function");
  const src = make!(tmp);
  const all = src.due("hr.leave", "2026-10-01T00:00:00.000Z", "2026-10-31T00:00:00.000Z");
  expect(all.map((d) => [d.key, d.at])).toEqual([["hr-1", "2026-10-05T00:00:00.000Z"], ["hr-2", "2026-10-10T00:00:00.000Z"]]);
  expect(all[0]!.observables).toEqual([{ type: "account", value: "a.one" }]);
  expect(all[0]!.window.to).toBe("2026-10-05T00:00:00.000Z");
  // exclusive after, inclusive until; other subjects and other kinds give nothing
  expect(src.due("hr.leave", "2026-10-05T00:00:00.000Z", "2026-10-10T00:00:00.000Z").map((d) => d.key)).toEqual(["hr-2"]);
  expect(src.due("alert.item", "2026-10-01T00:00:00.000Z", "2026-10-31T00:00:00.000Z")).toEqual([]);
  // no verdict word, no storyline word, no unit and no manager in anything it says
  for (const d of all) for (const text of [d.title ?? "", d.question ?? "", JSON.stringify(d.observables)]) expect(text).not.toMatch(/malicious|benign|hostile|planted|look-alike|unit-|m\.boss|HR-\d/i);
});

test("no lake, or a lake with no hr_events, gives no events; the module reads no truth", () => {
  const make = (events as unknown as Record<string, unknown>).hrLeaveSource as ((dir: string) => { due(s: string, a: string, u: string): unknown[] }) | undefined;
  expect(typeof make).toBe("function");
  expect(make!(join(tmp, "nowhere")).due("hr.leave", "2026-10-01T00:00:00.000Z", "2026-10-31T00:00:00.000Z")).toEqual([]);
  const text = readFileSync(join(import.meta.dir, "..", "..", "src", "synth", "events.ts"), "utf8");
  expect(text).not.toMatch(/synth\/truth|readOrgTruth|readGroundTruth|truth\//);
});
