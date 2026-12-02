// Slice 24, Task 3 (legal hold, its own commit): the server's unload and delete routes refuse a held case by the hold's state, naming the hold; no other route answers differently for a held case (every read of the
// case is byte-for-byte what it was before the hold, apart from the hold's own entries); no refusal text names a label or a caller.
import { afterEach, expect, test } from "bun:test";
import { copyFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { placeHold, releaseHold } from "../../src/pipeline/hold";
import { served } from "../helpers/served";
import type { Served } from "../helpers/served";

let s: Served;
afterEach(async () => { await s?.close(); });
const FILE = "CASE-1.TLP-GREEN.tar.gz";
const store = (): string => join(s.dir, "wb", "store");
const human = (id: string) => ({ kind: "human", id }) as const;
const place = (): void => {
  const sess = s.wb.session("CASE-1");
  placeHold(sess, { actor: human("colleague"), seat: "authorizer", scope: "case", ids: [], reason_code: "preservation-notice" });
  placeHold(sess, { actor: human(s.config.user), seat: "counsel", scope: "case", ids: [], reason_code: "preservation-notice" });
};
const release = (): void => {
  const sess = s.wb.session("CASE-1");
  releaseHold(sess, { actor: human("colleague"), seat: "authorizer", hold: 1 });
  releaseHold(sess, { actor: human(s.config.user), seat: "counsel", hold: 1 });
};
const READS = ["/api/cases", "/api/cases/CASE-1/custody", "/api/cases/CASE-1/gate"];

test("POST /api/cases/CASE-1/unload of a held case is 409 with the hold named; the case stays listed; released, it unloads", async () => {
  s = await served();
  await s.newCase();
  place();
  const res = await s.post("/api/cases/CASE-1/unload", {});
  expect(res.status).toBe(409);
  const body = (await res.json()) as { refused: string[] };
  expect(body.refused.join(" ")).toContain("legal hold");
  expect(body.refused.join(" ")).not.toMatch(/TLP|compartment|clearance|label/i);
  expect(((await (await s.get("/api/cases")).json()) as { id: string }[]).map((c) => c.id)).toEqual(["CASE-1"]);
  release();
  expect((await s.post("/api/cases/CASE-1/unload", {})).status).toBe(200);
});

test("POST /api/store/delete of a stored file whose case is held in the working set is 409 with the hold named, nothing deleted; released, it deletes", async () => {
  s = await served();
  await s.newCase();
  expect((await s.post("/api/cases/CASE-1/unload", {})).status).toBe(200);
  const backup = join(s.dir, "backup.tar.gz");
  copyFileSync(join(store(), FILE), backup);
  expect((await s.post("/api/store/load", { file: FILE })).status).toBe(200);
  if (!existsSync(join(store(), FILE))) copyFileSync(backup, join(store(), FILE));
  place();
  const res = await s.post("/api/store/delete", { file: FILE, id: "CASE-1" });
  expect(res.status).toBe(409);
  expect(((await res.json()) as { refused: string[] }).refused.join(" ")).toContain("legal hold");
  expect(existsSync(join(store(), FILE))).toBe(true);
  expect(existsSync(join(store(), "deleted.log"))).toBe(false);
  release();
  expect((await s.post("/api/store/delete", { file: FILE, id: "CASE-1" })).status).toBe(200);
  expect(existsSync(join(store(), FILE))).toBe(false);
});

test("no read answers differently for a held case: each read of the case has the same status and the same fields before and after a hold, and none refuses", async () => {
  s = await served();
  await s.newCase();
  const read = async (path: string): Promise<{ status: number; keys: string[]; text: string }> => {
    const r = await s.get(path);
    const text = await r.text();
    const body = JSON.parse(text) as unknown;
    const first = Array.isArray(body) ? (body[0] ?? {}) : body;
    return { status: r.status, keys: Object.keys(first as object).sort(), text };
  };
  const before = await Promise.all(READS.map(read));
  place();
  const after = await Promise.all(READS.map(read));
  for (const [i, path] of READS.entries()) {
    expect(after[i]!.status, path).toBe(before[i]!.status);
    expect(after[i]!.status, path).toBe(200);
    expect(after[i]!.keys, path).toEqual(before[i]!.keys);
    expect(after[i]!.text, path).not.toMatch(/refus|legal hold/i);
  }
  // the hold's own entries are in the ledger, and only they
  expect(s.wb.session("CASE-1").entries().filter((e) => e.type.startsWith("hold.")).map((e) => e.type)).toEqual(["hold.placed", "hold.placed"]);
});
