// Slice 21, Task 4: verify's check of a bound snapshot agrees with the rule C6 set: a POA&M item past its due instant is `overdue` and stays in the snapshot (an open obligation),
// and an item whose latest version is a refused closure (`reject`) stays in it too, as the reject. Both bind and verify clean, with the store loaded and without it; a snapshot entry
// that is not an open obligation (a close, an exception past its expiry) is still flagged, in a snapshot whose hashes are recomputed. Synthetic values only.
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { keyOf, versionOf } from "../../src/core/register";
import type { RequestedPayload } from "../../src/core/register";
import { verifyRegisterRequests } from "../../src/core/verify-register";
import type { Entry } from "../../src/core/types";
import type { RegisterHost } from "../../src/pipeline/registers";
import { human, readEntries, rewrite, signing } from "../helpers/signed-case";
import type { Signing } from "../helpers/signed-case";

let sg: Signing | null = null;
const tmps: string[] = [];
afterEach(() => { sg?.close(); sg = null; for (const d of tmps.splice(0)) rmSync(d, { recursive: true, force: true }); });

const NOW = "2026-12-30T00:00:00.000Z";
const OPEN = { subject: { control: "c-patched", entities: ["host-a.example"] }, owner: ["security-manager"], reason: "patch it", expiry: "2026-12-01T00:00:00.000Z", conditions: ["patch"], at: "2026-11-01T00:00:00.000Z" };
const REFUSED = { subject: { control: "c-patched", entities: ["host-b.example"] }, owner: ["security-manager"], reason: "patch it", expiry: "2027-02-01T00:00:00.000Z", conditions: ["patch"], at: "2026-11-02T00:00:00.000Z" };
let n = 0;
function put(wb: Signing["wb"], op: "open" | "reject" | "close", body: Record<string, unknown>): void {
  const subject = body.subject as { control: string; entities: string[] };
  const req = { id: `run-1/d/${++n}`, decl: "d", register: "poam", op, option: "o", key: keyOf(subject), body } as unknown as RequestedPayload;
  wb.registers.enter({ case: "CASE-9", seq: n, hash: String(n).padStart(64, "c") }, req);
}
const host = (s: Signing): RegisterHost => ({ version: (at, regs) => s.wb.registerVersion(at, regs) });

const clock = { override: "2026-11-20T00:00:00.000Z" as string | null };
async function bound(forged?: (snap: { format: number; entries: Record<string, any>[] }) => void): Promise<{ dir: string; store: string }> {
  clock.override = "2026-11-20T00:00:00.000Z";
  sg = signing({ clock });
  put(sg.wb, "open", OPEN);
  put(sg.wb, "open", REFUSED);
  put(sg.wb, "reject", { ...REFUSED, expiry: null, conditions: [], reason: "the scan still holds it", at: "2026-11-10T00:00:00.000Z", basis: "measured", cites: ["c1"] });
  clock.override = NOW;
  const r = sg.rig({ register_reads: ["poam"] }, { registers: host(sg) });
  r.engine.start(human);
  if (forged !== undefined) {
    // the snapshot blob, its version and its entries list rewritten together: the chain is recomputed, the content lies
    const row = sg.s.entries().find((e) => e.type === "register.bound")!;
    const p = row.payload as unknown as { blob: { blob: string } };
    const snap = JSON.parse(sg.s.blobs.text(p.blob.blob)) as { format: number; entries: Record<string, any>[] };
    forged(snap);
    const text = canonical(snap as unknown as Json);
    const ref = sg.s.blobs.put(text);
    rewrite(sg.s.dir, (es: Entry[]) => { const b = es.find((e) => e.type === "register.bound")!; Object.assign(b.payload as object, { version: ref.blob, blob: ref, entries: snap.entries.map((x) => x.id) }); return es; });
  }
  const into = mkdtempSync(join(tmpdir(), "verify-bound-poam-"));
  tmps.push(into);
  const dir = sg.finish(into, "CASE-1");
  return { dir, store: join(into, "_registers") };
}

test("a run bound after an item's due instant, and with an item whose latest version is a refused closure, binds both and verifies clean, with the store and without it", async () => {
  const { dir, store } = await bound();
  const bind = readEntries(dir).find((e) => e.type === "register.bound")!.payload as unknown as { entries: string[] };
  expect(bind.entries).toEqual([`poam/${keyOf(OPEN.subject)}/1`, `poam/${keyOf(REFUSED.subject)}/2`].sort());
  expect(verifyRegisterRequests(dir, store, { strict: true }).problems).toEqual([]);
  expect(verifyRegisterRequests(dir, null).problems).toEqual([]);
});

const NOT_OPEN = /is not an open obligation at the bind's instant/;
type Snap = { entries: Record<string, any>[] };
const open = (snap: Snap) => snap.entries.find((e) => e.op === "open")!;
const refused = (snap: Snap) => snap.entries.find((e) => e.op === "reject")!;
const FORGERIES: [string, (snap: Snap) => void, RegExp][] = [
  ["a close entered in the snapshot", (snap) => { open(snap).op = "close"; }, NOT_OPEN],
  ["a grant in the poam register", (snap) => { open(snap).op = "grant"; }, NOT_OPEN],
  ["an exception past its expiry", (snap) => { Object.assign(open(snap), { register: "exceptions", op: "grant", id: `exceptions/${open(snap).key}/1` }); }, /is not active at the bind's instant/],
  ["a reject carrying a due date", (snap) => { refused(snap).body.expiry = "2027-02-01T00:00:00.000Z"; }, NOT_OPEN],
  ["an open with no due date", (snap) => { open(snap).body.expiry = null; }, NOT_OPEN],
];
for (const [name, edit, why] of FORGERIES) {
  test(`snapshot forgery, hashes recomputed: ${name}`, async () => {
    const { dir } = await bound(edit);
    const r = verifyRegisterRequests(dir, null);
    expect(r.ok).toBe(false);
    expect({ why: String(why), problems: r.problems }).toEqual({ why: String(why), problems: expect.arrayContaining([expect.stringMatching(why)]) });
  });
}
