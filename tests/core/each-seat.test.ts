// Slice 24, C9: a gate rule with several seat kinds and a quorum counts SIGNERS, so two examiners could pass an examiner + custodian gate. The rule
// key `each_seat: true` makes the signatures come from DISTINCT listed seat kinds, one each; quorum must equal the number of kinds. Live (the engine) and in verify.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { cpSync, rmSync } from "node:fs";
import { join } from "node:path";
import { effectiveRule, eachSeatProblem, orgOf, signersProblem } from "../../src/core/org";
import type { EffectiveRule } from "../../src/core/org";
import type { Entry } from "../../src/core/types";
import { verifySeats } from "../../src/core/verify";
import { DESIGN, loaded, ORG, rewrite, readEntries, signing, tempDir } from "../helpers/signed-case";
import type { Actor } from "../../src/core/types";

const person = (id: string): Actor => ({ kind: "human", id });
const BODY = {
  ...ORG,
  id: "each-seat-test", synthetic: false, personas: [],
  persons: [
    { id: "analyst", holds: [{ seat: "soc-l2" }, { seat: "ao" }] },
    { id: "p-arch", holds: [{ seat: "architect" }] },
    { id: "p-arch2", holds: [{ seat: "architect2" }] },
    { id: "p-ea", holds: [{ seat: "ea" }, { seat: "architect2" }] },
  ],
  seats: [...(ORG.seats as Record<string, unknown>[]), { id: "architect2", team: "arch", title: "Second architect", work_roles: ["DD-WRL-001"], acts_as: ["security-architect"], views: ["analyst"] }],
};
const EACH = { signers: { seats: ["security-architect", "enterprise-architect"], quorum: 2, sod: ["not-author"] as "not-author"[], each_seat: true as const }, decision: DESIGN };

let tmp: string;
let good: string;
beforeAll(async () => {
  tmp = tempDir("each-seat-");
  const g = signing();
  const r = g.rig({ publish: EACH as never }, { org: loaded(BODY, false), product: (n) => g.record(n, DESIGN) });
  await g.toPublishGate(r);
  r.engine.approve({ actor: person("p-arch"), option: "approve" });
  // a second signer of the same kind (a second architect seat) is refused live
  expect(() => r.engine.approve({ actor: person("p-arch2"), option: "approve" })).toThrow(/each|distinct|another signer already/i);
  r.engine.approve({ actor: person("p-ea"), option: "approve", seat: "ea" });
  good = g.finish(tmp, "good");
}, 120_000);
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

let n = 0;
const copy = (from: string): string => { const to = join(tmp, `edit-${++n}`); cpSync(from, to, { recursive: true }); return to; };
const nth = (es: Entry[], type: string, i: number): Entry => es.filter((e) => e.type === type)[i]!;

test("the rule key: effectiveRule carries each_seat only when set, and refuses a rule where it cannot hold", () => {
  const o = orgOf({ ...BODY, kind: "org" } as never);
  const r = effectiveRule({ gate: "publish", signers: { seats: ["a", "b"], quorum: 2, each_seat: true } }, o, "l", "s") as EffectiveRule;
  expect(r.each_seat).toBe(true);
  const plain = effectiveRule({ gate: "publish", signers: { seats: ["a", "b"], quorum: 2 } }, o, "l", "s") as EffectiveRule;
  expect("each_seat" in plain).toBe(false);
  expect(effectiveRule({ gate: "publish", signers: { seats: ["a", "b"], quorum: 1, each_seat: true } }, o, "l", "s")).toHaveProperty("problem");
  expect(effectiveRule({ gate: "publish", signers: { seats: ["a", "b"], quorum: 3, each_seat: true } }, o, "l", "s")).toHaveProperty("problem");
  expect(effectiveRule({ gate: "publish", signers: { seats: ["a"], quorum: 1, each_seat: true } }, o, "l", "s")).toHaveProperty("problem");
  for (const bad of [false, "true", 1, null, "yes"]) expect(signersProblem("x", { seats: ["a", "b"], quorum: 2, each_seat: bad }, null)).not.toBeNull();
  expect(signersProblem("x", { seats: ["a", "b"], quorum: 2, each_seat: true }, null)).toBeNull();
});

test("eachSeatProblem: distinct kinds one each; a repeated kind, a seat acting as two kinds that is needed twice", () => {
  const o = orgOf({ ...BODY, kind: "org" } as never);
  const rule = effectiveRule({ gate: "publish", signers: { seats: ["security-architect", "enterprise-architect"], quorum: 2, each_seat: true } }, o, "l", "s") as EffectiveRule;
  expect(eachSeatProblem(o, rule, [{ signer: { person: "p-arch" }, seat: "architect" }, { signer: { person: "p-ea" }, seat: "ea" }])).toBeNull();
  expect(eachSeatProblem(o, rule, [{ signer: { person: "p-arch" }, seat: "architect" }])).toBeNull();
  expect(eachSeatProblem(o, rule, [{ signer: { person: "p-arch" }, seat: "architect" }, { signer: { person: "p-arch2" }, seat: "architect2" }])).toContain("security-architect");
  expect(eachSeatProblem(o, rule, [{ signer: { person: "p-arch" }, seat: "ghost" }])).not.toBeNull();
});

test("live: two signers of one seat kind never pass an each_seat gate; the two kinds do", () => {
  expect(verifySeats(good)).toMatchObject({ ok: true, checked: true, gates: 1, real: 2 });
});

test("verify: a sign-off whose seat repeats a kind (hashes recomputed, the seat qualifies) is BROKEN", () => {
  const dir = copy(good);
  rewrite(dir, (xs) => { (nth(xs, "gate.signed", 1).payload as { seat: string }).seat = "architect2"; return xs; });
  const r = verifySeats(dir);
  expect(r.ok).toBe(false);
  expect(r.problem!.reason).toMatch(/security-architect|each|distinct/i);
});

test("verify: a recorded each_seat that is not exactly true is a malformed gate.waiting", () => {
  for (const bad of [false, "true", 1]) {
    const dir = copy(good);
    rewrite(dir, (xs) => {
      for (const e of xs) if (e.type === "gate.waiting") { const s = (e.payload as { signers?: Record<string, unknown> }).signers; if (s !== undefined && s.each_seat !== undefined) s.each_seat = bad; }
      return xs;
    });
    expect(readEntries(dir).length).toBeGreaterThan(0);
    expect(verifySeats(dir).ok).toBe(false);
  }
});

test("every multi-seat gate of the slice 23 and 24 loops with a quorum names each_seat", () => {
  const { readdirSync, readFileSync } = require("node:fs") as typeof import("node:fs");
  let seen = 0;
  for (const layout of ["stack-insider", "stack-evidence"]) {
    const dir = join(import.meta.dir, "..", "..", "synth", "layouts", layout, "loops");
    for (const f of readdirSync(dir)) {
      const l = Bun.YAML.parse(readFileSync(join(dir, f), "utf8")) as { stages: { id: string; signers?: { seats: string[]; quorum?: number; each_seat?: boolean } }[] };
      for (const st of l.stages) {
        const sg = st.signers;
        if (sg === undefined || (sg.quorum ?? 1) < 2) continue;
        seen++;
        expect(sg.each_seat, `${f}/${st.id}`).toBe(true);
        expect(sg.quorum, `${f}/${st.id}`).toBe(sg.seats.length);
      }
    }
  }
  expect(seen).toBe(8);
});
