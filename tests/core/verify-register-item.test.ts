// Slice 21, Task 4 (C7): verify holds a register request's subject to the item its case was handed by a fan-out per controls. The forgeries recompute the chain: the request
// and its key are rewritten together to another subject, so only the handed item says it is a lie. Synthetic values only.
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { keyOf } from "../../src/core/register";
import type { Entry } from "../../src/core/types";
import { verifyRegisterRequests } from "../../src/core/verify-register";
import { AO_GATE, AUTHORIZE, EXPIRY, human, loaded, ORG, readEntries, rewrite, signing } from "../helpers/signed-case";

const ITEM = { control: "c-patched", entities: ["host-a.example", "host-b.example"] };
const DECL = { id: "waive", register: "exceptions" as const, op: "grant" as const, on_option: "authorize", subject: "inputs" as const };
const tmps: string[] = [];
afterEach(() => { for (const d of tmps.splice(0)) rmSync(d, { recursive: true, force: true }); });

async function scenario(): Promise<string> {
  const sg = signing({ item: ITEM, synthetic: true });
  const r = sg.rig({ publish: AO_GATE, registers: [DECL] }, { org: loaded(ORG), synthetic: true, product: (n) => sg.record(n, AUTHORIZE) });
  await sg.toPublishGate(r);
  r.engine.approve({ actor: human, option: "authorize", expiry: EXPIRY, note: "the vendor patch lands in January" });
  const into = mkdtempSync(join(tmpdir(), "verify-register-item-"));
  tmps.push(into);
  return sg.finish(into, "CASE-1");
}
const reqRow = (es: Entry[]): Entry => es.find((e) => e.type === "register.requested")!;

test("a request about the item the case was handed verifies, and the gate wrote it from that item", async () => {
  const dir = await scenario();
  const row = reqRow(readEntries(dir));
  expect((row.payload as unknown as { body: { subject: unknown } }).body.subject).toEqual(ITEM);
  expect(verifyRegisterRequests(dir, null).problems).toEqual([]);
});

test("forgery, hashes recomputed: the request and its key rewritten to a subject other than the item the case was handed", async () => {
  const dir = await scenario();
  const lie = { control: "c-patched", entities: ["host-z.example"] };
  rewrite(dir, (es) => { const p = reqRow(es).payload as unknown as { key: string; body: { subject: unknown } }; p.body.subject = lie; p.key = keyOf(lie); return es; });
  const r = verifyRegisterRequests(dir, null);
  expect(r.ok).toBe(false);
  expect(r.problems.some((p) => /not the item its case was handed/.test(p))).toBe(true);
});

test("forgery, hashes recomputed: another control, the same entities", async () => {
  const dir = await scenario();
  const lie = { control: "c-other", entities: ITEM.entities };
  rewrite(dir, (es) => { const p = reqRow(es).payload as unknown as { key: string; body: { subject: unknown } }; p.body.subject = lie; p.key = keyOf(lie); return es; });
  expect(verifyRegisterRequests(dir, null).problems.some((p) => /not the item its case was handed/.test(p))).toBe(true);
});
