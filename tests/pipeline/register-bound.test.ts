// Slice 21, Task 2: a run that reads registers is bound to one version of them at its start (register.bound, in the start commit with run.started): the snapshot of the
// active entries at the case's now, a blob of the case, its hash the version. A case reads a register only through it, so a register that changes later changes nothing
// the case read (replay == live). More than 200 active entries, or 256 KiB, refuse the start. verify recomputes the bind against the store when the store is loaded.
import { afterEach, expect, test } from "bun:test";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { keyOf, versionOf } from "../../src/core/register";
import type { RequestedPayload } from "../../src/core/register";
import type { RegisterHost } from "../../src/pipeline/registers";
import { RunRefused } from "../../src/pipeline/engine";
import { verifyRegisterRequests } from "../../src/core/verify-register";
import { human, signing } from "../helpers/signed-case";
import type { Signing } from "../helpers/signed-case";
import { rewrite } from "../helpers/signed-case";
import type { Entry } from "../../src/core/types";

let sg: Signing | null = null;
const tmps: string[] = [];
afterEach(() => { sg?.close(); sg = null; for (const d of tmps.splice(0)) rmSync(d, { recursive: true, force: true }); });

let n = 0;
/** Enters one active exception of the store, as a request from a case that is not loaded. */
function enter(wb: Signing["wb"], control: string, entity: string, expiry = "2027-06-01T00:00:00.000Z", at = "2026-11-20T09:00:00.000Z"): string {
  const subject = { control, entities: [entity] };
  const body = { subject, owner: ["ao"], reason: "later", expiry, conditions: [], at };
  const req: RequestedPayload = { id: `run-1/waive/0`, decl: "waive", register: "exceptions", op: "grant", option: "authorize", key: keyOf(subject), body };
  return wb.registers.enter({ case: "CASE-9", seq: ++n, hash: String(n).padStart(64, "a") }, req).entry.id;
}
const host = (s: Signing): RegisterHost => ({ version: (at, regs) => s.wb.registerVersion(at, regs) });

test("a run of a loop that reads a register binds its snapshot in the start commit, and keeps it as a blob of the case", () => {
  sg = signing();
  const id = enter(sg.wb, "c-a", "host-a.example");
  const r = sg.rig({ register_reads: ["exceptions"] }, { registers: host(sg) });
  const from = sg.s.state.seq;
  r.engine.start(human);
  const written = sg.s.entries(from);
  expect(written.map((e) => e.type)).toEqual(["register.bound", "run.started"]);
  expect(new Set(written.map((e) => e.ts)).size).toBe(1);
  const b = written[0]!;
  const p = b.payload as { version: string; head: { seq: number; hash: string }; blob: { blob: string }; at: string; entries: string[] };
  expect(p.entries).toEqual([id]);
  const text = sg.s.blobs.text(p.blob.blob);
  expect(p.version).toBe(p.blob.blob);
  expect(versionOf(JSON.parse(text))).toBe(p.version);
  expect(JSON.parse(text).entries.map((e: { id: string }) => e.id)).toEqual([id]);
  expect(p.head).toEqual(sg.wb.registers.head());
  expect(p.at).toMatch(/^2026-11-20T10:00:\d\d\.\d{3}Z$/);
  expect(sg.s.state.registers!.bound).toMatchObject({ version: p.version, entries: [id] });
});

test("a loop that reads no register binds none: its start commit is as it was", () => {
  sg = signing();
  const r = sg.rig({});
  const from = sg.s.state.seq;
  r.engine.start(human);
  expect(sg.s.entries(from).map((e) => e.type)).toEqual(["run.started"]);
  expect(sg.s.state.registers).toBeUndefined();
});

test("two runs over the same register head bind the same version; a register change after the bind changes nothing the case read", () => {
  sg = signing();
  enter(sg.wb, "c-a", "host-a.example");
  const r = sg.rig({ register_reads: ["exceptions"] }, { registers: host(sg) });
  r.engine.start(human);
  const bound = sg.s.state.registers!.bound!;
  const again = sg.wb.registerVersion(bound.at, ["exceptions"]);
  expect(again.version).toBe(bound.version);
  // the register changes after the bind: the store has a new entry, the case's bound snapshot is what it was
  enter(sg.wb, "c-b", "host-b.example");
  expect(sg.wb.registerVersion(bound.at, ["exceptions"]).version).not.toBe(bound.version);
  expect(sg.s.state.registers!.bound!.version).toBe(bound.version);
  expect(JSON.parse(sg.s.blobs.text(bound.blob.blob)).entries).toHaveLength(1);
});

test("the instant the case reads is its own now: an entry that has expired by then is not in the snapshot", () => {
  sg = signing();
  // the clock of this workbench starts at 2026-11-20T10:00:00 and ticks a second a read
  const live = enter(sg.wb, "c-a", "host-a.example", "2026-12-20T00:00:00.000Z");
  enter(sg.wb, "c-b", "host-b.example", "2026-11-20T10:00:01.000Z", "2026-11-10T00:00:00.000Z");
  const r = sg.rig({ register_reads: ["exceptions"] }, { registers: host(sg) });
  r.engine.start(human);
  expect(sg.s.state.registers!.bound!.entries).toEqual([live]);
});

test("more than 200 active entries refuse the start with a sentence and write nothing; 200 is bound", () => {
  sg = signing();
  for (let i = 0; i < 200; i++) enter(sg.wb, "c-a", `h${i}.example`);
  const r = sg.rig({ register_reads: ["exceptions"] }, { registers: host(sg) });
  r.engine.start(human);
  expect(sg.s.state.registers!.bound!.entries).toHaveLength(200);
  r.engine.stop(human, "again");
  enter(sg.wb, "c-a", "h200.example");
  const before = sg.s.state.seq;
  let err: unknown = null;
  try { r.engine.start(human); } catch (e) { err = e; }
  expect(err).toBeInstanceOf(RunRefused);
  expect((err as Error).message).toMatch(/201 active entries; a run is bound to at most 200/);
  expect(sg.s.state.seq).toBe(before);
});

const bound = (es: Entry[]): Entry => es.find((e) => e.type === "register.bound")!;
const set = (e: Entry, f: (p: Record<string, any>) => void): void => f(e.payload as unknown as Record<string, any>);

test("verify: a clean bind matches the store; a store not loaded is not a failure", () => {
  sg = signing({ synthetic: false });
  const id = enter(sg.wb, "c-a", "host-a.example");
  const r = sg.rig({ register_reads: ["exceptions"] }, { registers: host(sg) });
  r.engine.start(human);
  const into = mkdtempSync(join(tmpdir(), "register-bound-"));
  tmps.push(into);
  const caseDir = sg.finish(into, "CASE-1");
  sg = null;
  const storeDir = join(into, "_registers");
  const ok = verifyRegisterRequests(caseDir, storeDir);
  expect(ok.problems).toEqual([]);
  expect(ok.lines.some((l) => /register\.bound .* matches/.test(l))).toBe(true);
  expect(verifyRegisterRequests(caseDir, null).problems).toEqual([]);
  void id;
  const forged: [string, (es: Entry[]) => void, RegExp][] = [
    ["a version that is not the blob's hash", (es) => set(bound(es), (p) => { p.version = "1".repeat(64); }), /version is not the hash of the snapshot/],
    ["an entries list that disagrees with the blob", (es) => set(bound(es), (p) => { p.entries = []; }), /entries are not the snapshot's/],
    ["a head the store does not hold", (es) => set(bound(es), (p) => { p.head = { seq: 99, hash: "9".repeat(64) }; }), /not_in_store|does not hold the head/],
    ["a shape forgery: an extra key", (es) => set(bound(es), (p) => { p.extra = 1; }), /not the shape a register\.bound has/],
    ["a shape forgery: a version of the wrong type", (es) => set(bound(es), (p) => { p.version = 4; }), /not the shape a register\.bound has/],
    ["not in a start commit", (es) => { bound(es).ts = "2026-11-19T00:00:00.000Z"; }, /not in a run's start commit/],
  ];
  for (const [, edit, why] of forged) {
    const copy = mkdtempSync(join(tmpdir(), "register-bound-copy-"));
    tmps.push(copy);
    cpSync(caseDir, join(copy, "CASE-1"), { recursive: true });
    rewrite(join(copy, "CASE-1"), (es) => { edit(es); return es; });
    const r2 = verifyRegisterRequests(join(copy, "CASE-1"), storeDir);
    expect(r2.ok).toBe(false);
    expect(r2.problems.some((p) => why.test(p))).toBe(true);
  }
});
