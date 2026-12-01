// Shared by the closure gate and verify tests (slice 21, Task 3): a closure case at its publish gate, two claimed items, K1 measured `conform` and K2 `deviate`, with the
// criterion card the engine wrote for them (hand-made here: the stage itself is tested over the fixture lake in tests/pipeline/stages/criterion-closure.test.ts).
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import type { ClaimInput } from "../../src/core/criterion";
import { keyOf } from "../../src/core/register";
import type { RegisterDecl, RequestedPayload } from "../../src/core/register";
import type { RegisterHost } from "../../src/pipeline/registers";
import { card } from "./entries";
import { loaded, ORG, signing } from "./signed-case";
import type { Signing } from "./signed-case";

export const FIXED = { control: "c-critical", entities: ["host-a.example"] };
export const STILL = { control: "c-critical", entities: ["host-b.example"] };
export const K1 = keyOf(FIXED);
export const K2 = keyOf(STILL);
export const GATE = {
  variant: "authorization" as const,
  options: [
    { id: "accept-verification", title: "Accept the verification", conditions: "none" as const, expiry: "none" as const },
    { id: "defer", title: "Defer", conditions: "none" as const, expiry: "none" as const },
    { id: "close-by-attestation", title: "Close by attestation", conditions: "required" as const, expiry: "none" as const },
  ],
};
export const CLOSURE_GATE = { signers: { seats: ["authorizing-official"], quorum: 1, sod: [] }, decision: GATE };
export const DECLS: RegisterDecl[] = [
  { id: "close-it", register: "poam", op: "close", on_option: "accept-verification", subject: "claims", basis: "measured" },
  { id: "reject-it", register: "poam", op: "reject", on_option: "accept-verification", subject: "claims", basis: "measured" },
  { id: "attest-it", register: "poam", op: "close", on_option: "close-by-attestation", subject: "claims", basis: "attested" },
];
export const NOTE = "the March scan no longer lists it";
export const OPEN_AT = "2026-11-01T00:00:00.000Z";
export const DUE = "2026-12-20T00:00:00.000Z";

export const open = (wb: Signing["wb"], subject: { control: string; entities: string[] }, n: number): string => {
  const body = { subject, owner: ["security-manager"], reason: "scan finding", expiry: DUE, conditions: [], at: OPEN_AT };
  const req: RequestedPayload = { id: `run-0/track/${n}`, decl: "track", register: "poam", op: "open", option: "mitigate", key: keyOf(subject), body };
  return wb.registers.enter({ case: "CASE-9", seq: n, hash: String(n).padStart(64, "d") }, req).entry.id;
};
export const host = (s: Signing): RegisterHost => ({ version: (at, regs) => s.wb.registerVersion(at, regs) });
export const claim = (s: { control: string; entities: string[] }): ClaimInput => { const key = keyOf(s); return { key, entry: `poam/${key}/1`, control: s.control, entities: s.entities }; };

/** A closure case at its publish gate: two claimed items (K1 measured `conform`, K2 `deviate`), and the criterion card the engine wrote for them. */
export async function atGate(opts: { synthetic?: boolean; card?: boolean; verdicts?: [string, string]; decls?: RegisterDecl[] } = {}) {
  const sg = signing({ ...(opts.synthetic === true ? { synthetic: true } : {}) });
  open(sg.wb, FIXED, 1);
  open(sg.wb, STILL, 2);
  const r = sg.rig({ publish: CLOSURE_GATE, registers: opts.decls ?? DECLS, register_reads: ["poam"] }, { org: loaded(ORG), synthetic: opts.synthetic === true, product: (n) => sg.record(n, GATE), registers: host(sg) });
  await sg.toPublishGate(r);
  if (opts.card !== false) closureCard(sg, opts.verdicts ?? ["conform", "deviate"]);
  return { r, s: sg.s, wb: sg.wb, sg };
}
export function closureCard(g: Signing, verdicts: [string, string]): void {
  const claims = [claim(FIXED), claim(STILL)];
  const inputs = { format: 1, controls: { id: "stack-controls", hash: "a".repeat(64), controls: [] }, baseline: null, register: null, window: { from: "2026-11-13T00:00:00.000Z", to: "2026-11-20T00:00:00.000Z" }, results: [], claims };
  const ref = g.s.blobs.put(canonical(inputs as unknown as Json));
  const rows = claims.map((c, i) => [`poam/${c.key}`, "other", `closure of ${c.control}`, "no deviation", `${verdicts[i]}`, verdicts[i]!, "measured", null, null, null, null, verdicts[i] === "conform" ? "c1" : "c-scan"]);
  g.s.commit((_st, ids) => [{ type: "card.created", actor: { kind: "system", id: "engine" }, run: g.s.state.run.id, stage: "criterion", payload: { card: card(ids.next("card"), {
    title: "Controls tested in code", made_by: "system", columns: ["entity", "cause", "check", "expected", "observed", "verdict", "basis", "from", "to", "amount", "unit", "cites"], column_types: Array.from({ length: 12 }, () => null),
    rows: rows as never, row_count: rows.length, coverage: null, derived: { by: "criterion", inputs: ref, from: [] },
  }) } }]);
}
