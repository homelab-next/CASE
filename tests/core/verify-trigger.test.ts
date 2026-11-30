// Slice 20, Task 2: verify recomputes every trigger firing from the case's own ledger (and, when loaded, the previous case's). Each lie is a re-chained copy
// (every hash recomputed), so the chain is intact and only the trigger check can name it. What no ledger alone proves: a rewrite that changes the case, its
// declared calendar and its previous case together, with a consistent story, and a firing whose previous case is not here (that link is not a failure).
import { afterAll, beforeAll, expect, test } from "bun:test";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BlobStore } from "../../src/core/blobs";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import type { Draft, Entry, Product } from "../../src/core/types";
import { triggerLines, verifyLedger, verifyTriggers } from "../../src/core/verify";
import { Workbench } from "../../src/core/workbench";
import { fireTriggers } from "../../src/pipeline/triggers";
import type { TriggerRef } from "../../src/pipeline/triggers";
import { readEntries, rewrite } from "../helpers/signed-case";

const START = "2026-11-30T00:00:00.000Z";
const refs: TriggerRef[] = [{ loop: "posture", decl: { id: "weekly", schedule: { oncalendar: "weekly" }, question: "What changed?", window: { last: "7d" }, link: { baseline: "previous" }, overlap: "allow" } }];
const product: Product = { objective: "o", question: "q", marking: "TLP:GREEN", summary: "week 1", key_findings: [], gaps_and_limits: "", alternatives: "", assessment: "a", sources: [], assumptions: [], change: "" } as unknown as Product;
const PHASH = sha256Hex(canonical(product as unknown as Json));
let root: string;
let honest: string; // a cases folder holding CASE-1 (published) and CASE-2 (its follower)

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "verify-trigger-"));
  honest = join(root, "honest");
  let clock = START;
  const wb = Workbench.open(join(honest, "wb"), { synthetic: true, sim_clock: { start: START }, now: () => clock, onError: () => {} });
  try {
    clock = "2026-12-07T09:00:00.000Z";
    const one = fireTriggers(wb, refs, { now: clock, since: START, cap: 16, source: null, mode: "sim" }).made[0]!.case;
    const s = wb.session(one);
    const draft: Draft = { n: 1, hash: PHASH, author: { kind: "system", id: "engine" }, product, reason: "r" };
    s.commit(() => [
      { type: "draft.revised", actor: draft.author, payload: { draft }, run: "run-1", stage: "publish" },
      { type: "product.published", actor: { kind: "human", id: "alex" }, payload: { n: 1, draft_hash: PHASH, head_hash: "h", dir: "published/1", bundle: s.blobs.put("{}") }, run: "run-1", stage: "publish" },
    ]);
    clock = "2026-12-14T09:00:00.000Z";
    fireTriggers(wb, refs, { now: clock, since: START, cap: 16, source: null, mode: "sim" });
  } finally {
    wb.close();
  }
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

const cases = (d: string): string => join(d, "wb", "cases");
let n = 0;
const copy = (): string => { const d = join(root, `c${n++}`); cpSync(honest, d, { recursive: true }); return d; };
const check = (d: string, id = "CASE-2") => verifyTriggers(join(cases(d), id), cases(d), { synthetic: true, orgHashes: new Set() });
const broken = (d: string, id = "CASE-2"): string => { const r = check(d, id); expect(r.ok).toBe(false); return r.problems.join("\n"); };
const edit = (d: string, id: string, f: (xs: Entry[]) => void): void => rewrite(join(cases(d), id), (xs) => { f(xs); return xs; });
const fired = (xs: Entry[]): Entry => xs.find((e) => e.type === "trigger.fired")!;
const fp = (xs: Entry[]): Record<string, unknown> => fired(xs).payload as unknown as Record<string, unknown>;

test("an honest pair is clean: one line per link, both sides, and the chains verify", () => {
  for (const id of ["CASE-1", "CASE-2"]) expect(verifyLedger(join(cases(honest), id, "ledger.sqlite"), join(cases(honest), id, "blobs")).ok).toBe(true);
  const two = check(honest);
  expect(two).toMatchObject({ ok: true, checked: true, problems: [] });
  expect(triggerLines(two)).toEqual(["trigger posture/weekly/2026-12-14T00:00:00.000Z: CASE-1 matches"]);
  expect(triggerLines(check(honest, "CASE-1"))).toEqual(["trigger posture/weekly/2026-12-07T00:00:00.000Z: no previous case"]);
});

test("an unloaded previous case is not a failure", () => {
  const d = copy();
  rmSync(join(cases(d), "CASE-1"), { recursive: true });
  const r = check(d);
  expect(r.ok).toBe(true);
  expect(triggerLines(r)).toEqual(["trigger posture/weekly/2026-12-14T00:00:00.000Z: CASE-1 not available here, its ledger not checked"]);
});

test("a case with no trigger.fired is not checked and prints nothing", () => {
  const d = copy();
  rewrite(join(cases(d), "CASE-2"), (xs) => xs.filter((e) => e.type !== "trigger.fired"));
  expect(check(d)).toMatchObject({ ok: true, checked: false });
  expect(triggerLines(check(d))).toEqual([]);
});

test("FORGERY 1: trigger.fired written by a person", () => {
  const d = copy();
  edit(d, "CASE-2", (xs) => { fired(xs).actor = { kind: "human", id: "alex" }; });
  expect(broken(d)).toContain("trigger.fired (entry 3) was not written by the workbench");
});

test("FORGERY 2: trigger.fired in a later commit (after an entry no case is made with)", () => {
  const d = copy();
  edit(d, "CASE-2", (xs) => { const i = xs.findIndex((e) => e.type === "trigger.fired"); const [f] = xs.splice(i, 1); xs.push({ ...structuredClone(xs[0]!), type: "setting.changed", payload: { key: "k", value: 1 } } as Entry, f!); });
  expect(broken(d)).toContain("is not in the case's first commit");
});

test("FORGERY 2b: the same firing twice in one case", () => {
  const d = copy();
  edit(d, "CASE-2", (xs) => { xs.splice(3, 0, structuredClone(fired(xs))); });
  expect(broken(d)).toContain("the case records its firing twice");
});

test("FORGERY 3: an occurrence off the declared calendar", () => {
  const d = copy();
  edit(d, "CASE-2", (xs) => { fp(xs).occurrence = "2026-12-14T05:00:00.000Z"; fp(xs).id = "posture/weekly/2026-12-14T05:00:00.000Z"; });
  expect(broken(d)).toContain("occurrence 2026-12-14T05:00:00.000Z is not on the declared calendar (weekly)");
});

test("FORGERY 3b: the id is not the loop, trigger and occurrence it names", () => {
  const d = copy();
  edit(d, "CASE-2", (xs) => { fp(xs).id = "posture/weekly/2026-12-07T00:00:00.000Z"; });
  expect(broken(d)).toContain("its id is not posture/weekly/2026-12-14T00:00:00.000Z");
});

test("FORGERY 4: at is not the entry's ts, or is before the occurrence", () => {
  const d = copy();
  edit(d, "CASE-2", (xs) => { fp(xs).at = "2026-12-14T10:00:00.000Z"; });
  expect(broken(d)).toContain("its time 2026-12-14T10:00:00.000Z is not the entry's own time");
  const e = copy();
  edit(e, "CASE-2", (xs) => { for (const x of xs) x.ts = "2026-12-13T00:00:00.000Z"; fp(xs).at = "2026-12-13T00:00:00.000Z"; });
  expect(broken(e)).toContain("is before the occurrence 2026-12-14T00:00:00.000Z");
});

test("FORGERY 4c: the mode is not the case's (a wall mark in a sim case)", () => {
  const d = copy();
  edit(d, "CASE-2", (xs) => { fp(xs).mode = "wall"; });
  expect(broken(d)).toContain("says it ran on wall time, and the case is bound to a simulated clock");
});

test("FORGERY 5: the baseline blob is another product (the previous case loaded)", () => {
  const d = copy();
  const dir = join(cases(d), "CASE-2");
  const other = { ...product, summary: "a rosier week" };
  const ref = new BlobStore(join(dir, "blobs")).put(canonical(other as unknown as Json));
  edit(d, "CASE-2", (xs) => { fp(xs).baseline = ref; });
  expect(broken(d)).toContain("the baseline is not the product its previous case published");
});

test("FORGERY 5b: the baseline blob's bytes are not the hash it names", async () => {
  const d = copy();
  const dir = join(cases(d), "CASE-2");
  const e = readEntries(dir).find((x) => x.type === "trigger.fired")!;
  const blob = (e.payload as unknown as { baseline: { blob: string } }).baseline.blob;
  const found = Bun.spawnSync(["find", join(dir, "blobs"), "-name", blob]).stdout.toString().trim();
  expect(found).not.toBe("");
  await Bun.write(found, "tampered");
  expect(broken(d)).toContain("does not hash to the blob it names");
});

test("FORGERY 6: previous names a product the previous case never published", () => {
  const d = copy();
  edit(d, "CASE-2", (xs) => { (fp(xs).previous as { product_hash: string }).product_hash = "f".repeat(64); });
  expect(broken(d)).toContain("CASE-1 published no product with hash ffffffff");
});

test("FORGERY 6b: previous names a product that is not its LAST published one", () => {
  const d = copy();
  edit(d, "CASE-1", (xs) => {
    const p2 = { ...product, summary: "later" };
    const h2 = sha256Hex(canonical(p2 as unknown as Json));
    const pub = xs.findLast((e) => e.type === "product.published")!;
    const rev = xs.findLast((e) => e.type === "draft.revised")!;
    xs.push({ ...structuredClone(rev), payload: { draft: { n: 2, hash: h2, author: { kind: "system", id: "engine" }, product: p2, reason: "r" } } } as Entry,
      { ...structuredClone(pub), payload: { ...(pub.payload as object), n: 2, draft_hash: h2 } } as Entry);
  });
  expect(broken(d)).toContain("is not the last product CASE-1 published");
});

test("FORGERY 7: the same firing id in two loaded cases", () => {
  const d = copy();
  cpSync(join(cases(d), "CASE-2"), join(cases(d), "CASE-3"), { recursive: true });
  expect(broken(d)).toContain("posture/weekly/2026-12-14T00:00:00.000Z is fired in CASE-3 too");
});

test("FORGERY 8: the previous case does not record that this case followed it", () => {
  const d = copy();
  edit(d, "CASE-1", (xs) => { const i = xs.findIndex((e) => e.type === "trigger.followed"); xs.splice(i, 1); });
  expect(broken(d)).toContain("CASE-1 does not record that it was followed by this case");
});

test("FORGERY 9: a calendar the bound loop version does not declare, in a case whose run began (a consistent story but the lock)", () => {
  const d = copy();
  const dir = join(cases(d), "CASE-2");
  const lock = new BlobStore(join(dir, "blobs")).put(canonical({ format: 1, loop: "posture", triggers: [{ id: "weekly", schedule: { oncalendar: "weekly" } }] } as unknown as Json));
  edit(d, "CASE-2", (xs) => {
    fp(xs).oncalendar = "Mon *-*-* 05:00"; fp(xs).occurrence = "2026-12-14T05:00:00.000Z"; fp(xs).id = "posture/weekly/2026-12-14T05:00:00.000Z";
    xs.push({ ...structuredClone(xs.at(-1)!), type: "loop.bound", payload: { loop: "posture", version: 1, hash: "h".repeat(64), lock } } as Entry);
  });
  expect(broken(d)).toContain("the loop version the case bound declares the calendar weekly, not Mon *-*-* 05:00");
});

test("a setup that is not synthetic cannot hold a sim-mode firing", () => {
  const r = verifyTriggers(join(cases(honest), "CASE-2"), cases(honest), { synthetic: false, orgHashes: new Set() });
  expect(r.ok).toBe(false);
  expect(r.problems.join("\n")).toContain("a simulated clock exists only in a synthetic setup");
});

test("FORGERY 10: a firing with a bogus kind and mode (id and time consistent) is named, not passed", () => {
  const d = copy();
  edit(d, "CASE-2", (xs) => { fp(xs).kind = "bogus"; fp(xs).mode = "bogus"; });
  const text = broken(d);
  expect(text).toContain("trigger.fired (entry 3) is malformed");
  expect(text).toContain("unknown kind");
  expect(text).toContain("unknown mode");
});

test("FORGERY 10b: a firing with a missing field, a wrong type, or an extra kind is malformed; a first-commit forgery cannot skip the schedule checks", () => {
  for (const f of [(p: Record<string, unknown>) => { delete p.coalesced; }, (p: Record<string, unknown>) => { p.oncalendar = 5; }, (p: Record<string, unknown>) => { p.kind = "inbox"; }]) {
    const d = copy();
    edit(d, "CASE-2", (xs) => { f(fp(xs)); });
    expect(broken(d)).toContain("is malformed");
  }
  // a manual kind on a schedule's occurrence off the calendar: manual needs an instant occurrence at or before its time
  const e = copy();
  edit(e, "CASE-2", (xs) => { fp(xs).kind = "manual"; fp(xs).oncalendar = null; fp(xs).occurrence = "not an instant"; fp(xs).id = "posture/weekly/not an instant"; });
  expect(broken(e)).toContain("is not an instant");
});

test("FORGERY 11: trigger.followed and trigger.skipped with a bogus shape are named", () => {
  const d = copy();
  edit(d, "CASE-1", (xs) => { const f = xs.find((x) => x.type === "trigger.followed")!; (f.payload as unknown as Record<string, unknown>) = { id: 7, next: "" }; });
  expect(broken(d, "CASE-1")).toContain("trigger.followed");
  const e = copy();
  edit(e, "CASE-1", (xs) => { const f = xs.find((x) => x.type === "trigger.followed")!; xs.splice(xs.indexOf(f) + 1, 0, { ...structuredClone(f), type: "trigger.skipped", payload: { id: "x", occurrence: "o", reason: "bogus" } } as unknown as Entry); });
  expect(broken(e, "CASE-1")).toContain("trigger.skipped");
});
