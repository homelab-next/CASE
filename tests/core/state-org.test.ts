// Slice 17, Task 2: the fold of the bound org, the sign-offs of the current wait and the decisions, and sodContextOf.
import { beforeAll, expect, setSystemTime, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fold } from "../../src/core/state";
import type { CaseState, OrgState } from "../../src/core/state";
import { sodContextOf } from "../../src/core/state/org";
import type { DecisionOption, EffectiveRule } from "../../src/core/org";
import type { Actor, Payloads, Product, StageDef } from "../../src/core/types";
import { currentSignOffs } from "../../src/pipeline/signoff";
import { card, EntryBuilder } from "../helpers/entries";
import { readEntries } from "../helpers/signed-case";
import { healthGolden, sampleGoldens } from "../helpers/golden-runs";
import type { Golden } from "../helpers/golden-runs";

/** Task 0's fixture port: the sample's source manifest reaches the ledger, so it is fixed. */
const FIXTURE_PORT = 47802;

/** The sha256 of a value as JSON with every object's keys sorted. */
function stateHash(x: unknown): string {
  const sorted = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sorted);
    if (v !== null && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted((v as Record<string, unknown>)[k])]));
    return v;
  };
  return createHash("sha256").update(JSON.stringify(sorted(x))).digest("hex");
}
const withoutOrg = (s: CaseState): unknown => { const { org: _org, ...rest } = s as CaseState & { org?: unknown }; return rest; };

let goldens: { investigation: Golden; improve: Golden; health: Golden };
beforeAll(async () => {
  const sample = await sampleGoldens(FIXTURE_PORT);
  goldens = { ...sample, health: await healthGolden() };
}, 600_000);

/**
 * Re-pinned once (slice 17 final review 5): each gated run's gate.waiting names its kept stage manifest, so the entries' hashes the fold
 * records (heads, drafts' and products' links) are new. The fold itself reads nothing new. Recorded on 80062f5, before the fold had an `org`,
 * these were: investigation 6f93c1ba..., improve 4c9283f1..., health 900d95a7...; a ledger from before folds as it did (FIXTURE_83E2B1F).
 * Re-pinned again (investigation b9ccb6e1..., improve e4280a5f... before): the planner's pack carries the route catalogue, so the recorded model.request
 * hash and every hash after it moved; the fold reads nothing new (health is unchanged).
 * Re-pinned for PATH 0.17.0: pivot hashes and the plan steps' pins are new, and the hashes after them; the fold reads nothing new.
 */
const PINNED: Record<"investigation" | "improve" | "health", string> = {
  investigation: "e70cf6ac4b02243042d83b9fd25344278ef3dd3f968fd5ed60f788f356ac9594",
  improve: "6b5ab4f0f35f0ad7dfb7afafb0be2ecfb6ca22897ddc651e5a0373b1d5911752",
  health: "0e688a5783474a349c72624e5ec1b2956cea3e00540503a91ebad892704b5997",
};

for (const name of ["investigation", "improve", "health"] as const) {
  test(`Task 0's ${name} ledger folds to its pinned state, nothing skipped`, () => {
    const g = goldens[name];
    expect(g.state.skipped).toEqual([]);
    expect(stateHash(withoutOrg(g.state))).toBe(PINNED[name]);
    expect(g.state.org).toEqual(EMPTY_ORG);
  });
}

/**
 * The fold of tests/fixtures/golden/investigation-83e2b1f.tar.gz, a case 83e2b1f's own code wrote (with the reputation fixture on port
 * 47801, so not 80062f5's investigation hash, which is of a run on 47802): recorded with 83e2b1f's fold, and the same with 510cb5d's.
 */
const FIXTURE_83E2B1F = "d297c08ce56caab5738305e5802a2df983fe66c708859323fd2eb61d8a3ae851";

test("a ledger 83e2b1f's own code wrote (the investigation) folds to the state 83e2b1f's fold gave it, nothing skipped", () => {
  const tmp = mkdtempSync(join(tmpdir(), "state-83e2b1f-"));
  try {
    const r = Bun.spawnSync(["tar", "-xzf", join(import.meta.dir, "..", "fixtures", "golden", "investigation-83e2b1f.tar.gz"), "-C", tmp]);
    expect(r.exitCode).toBe(0);
    // folded at the goldens' held time (tests/helpers/golden-runs.ts holds the system time at T0 while it folds)
    setSystemTime(new Date(Date.UTC(2026, 10, 25)));
    let s: CaseState;
    try { s = fold(readEntries(join(tmp, "CASE-1"))); } finally { setSystemTime(); }
    expect(s.skipped).toEqual([]);
    expect(stateHash(withoutOrg(s))).toBe(FIXTURE_83E2B1F);
    expect(s.org).toEqual(EMPTY_ORG);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

// ---------- hand-made ledgers ----------
const EMPTY_ORG: OrgState = { bound: null, wait: null, decisions: [], requested_by: null };
const PERSON: Actor = { kind: "human", id: "synth-person" };
const BOARD_A: Actor = { kind: "persona", id: "persona-architect", seat: "architect" };
const BOARD_B: Actor = { kind: "persona", id: "persona-ea", seat: "enterprise-architect" };
const AGENT: Actor = { kind: "agent", id: "analyst", stage: "assemble", profile: "p", model: "m", effort: null, where: "machine" };
const BLOB = { blob: "a".repeat(64), bytes: 10 };

const OPTIONS: DecisionOption[] = [
  { id: "approve", title: "Approve", conditions: "none", expiry: "none" },
  { id: "approve-with-conditions", title: "Approve with conditions", conditions: "required", expiry: "none" },
  { id: "reject", title: "Reject", conditions: "none", expiry: "none" },
];
const RULE: EffectiveRule = {
  gate: "publish", stage: "decide", seats: ["security-architect", "enterprise-architect"], quorum: 2, sod: ["not-author"], options: OPTIONS,
  from: { stage: true, org: ["board"] },
};
const PLAN_RULE: EffectiveRule = { gate: "plan", stage: "plan", seats: ["soc-analyst"], quorum: 1, sod: [], options: null, from: { stage: true, org: [] } };
const STAGES: StageDef[] = [
  { id: "plan", title: "Plan", phase: "direct", runs: "agent", gate: "plan", reviews: false, model: null },
  { id: "decide", title: "Decide", phase: "produce", runs: "human", gate: "publish", reviews: false, model: null },
];

const created = (extra: Partial<Payloads["case.created"]> = {}): Payloads["case.created"] => ({
  id: "case-1", title: "T", asked: "A", why: "W", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:GREEN", ...extra,
});
const product = (summary: string): Product => ({
  objective: "o", question: "q", marking: "TLP:GREEN", summary, key_findings: [], gaps_and_limits: "", alternatives: "", assessment: "",
  sources: [], assumptions: [], change: "",
});
const signed = (over: Partial<Payloads["gate.signed"]> = {}): Payloads["gate.signed"] => ({
  gate: "publish", stage: "decide", seat: "architect", draft_hash: "d1", plan: null, ...over,
});

function waiting(): EntryBuilder {
  const b = new EntryBuilder();
  b.add("case.created", created(), { actor: PERSON });
  b.add("org.bound", { org: "acme", version: 3, hash: "h".repeat(64), blob: BLOB, synthetic: true }, { actor: { kind: "system", id: "workbench" } });
  b.add("run.started", { run: "run-1", pipeline: "design-review", pipeline_hash: "p", stages: STAGES });
  b.add("gate.waiting", { gate: "publish", signers: RULE }, { run: "run-1" });
  return b;
}

test("a case's requester, the bound org and a wait with a rule fold into org", () => {
  const b = new EntryBuilder();
  b.add("case.created", created({ requested_by: { persona: "persona-sysowner" } }), { actor: PERSON });
  b.add("org.bound", { org: "acme", version: 3, hash: "h".repeat(64), blob: BLOB, synthetic: true });
  b.add("run.started", { run: "run-1", pipeline: "design-review", pipeline_hash: "p", stages: STAGES });
  b.add("gate.waiting", { gate: "publish", signers: RULE });
  const s = fold(b.entries);
  expect(s.skipped).toEqual([]);
  expect(s.meta).toEqual(created());
  expect(s.org.requested_by).toEqual({ persona: "persona-sysowner" });
  expect(s.org.bound).toEqual({ org: "acme", version: 3, hash: "h".repeat(64), blob: BLOB, synthetic: true, seq: 2 });
  expect(s.org.wait).toEqual({ gate: "publish", stage: "decide", rule: RULE, seq: 4, signoffs: [] });
  expect(s.run.waiting).toBe("publish");
});

test("a real org binds as not synthetic, and a gate.waiting with no rule opens no wait", () => {
  const b = new EntryBuilder();
  b.add("case.created", created(), { actor: PERSON });
  b.add("org.bound", { org: "acme", version: 1, hash: "h", blob: BLOB });
  b.add("run.started", { run: "run-1", pipeline: "p", pipeline_hash: "p", stages: STAGES });
  b.add("gate.waiting", { gate: "publish" });
  const s = fold(b.entries);
  expect(s.skipped).toEqual([]);
  expect(s.org.bound?.synthetic).toBe(false);
  expect(s.org.wait).toBeNull();
  expect(s.org.requested_by).toBeNull();
});

test("sign-offs fold to the latest of each signer, in the order they were last given", () => {
  const b = waiting();
  b.add("gate.signed", signed({ option: "approve" }), { actor: BOARD_A });
  b.add("gate.signed", signed({ seat: "me", option: "reject", note: "no", by_policy: ["not-author"] }), { actor: PERSON });
  b.add("gate.signed", signed({ option: "approve-with-conditions", conditions: ["c1"], simulated: true, played_by: "synth-person" }), { actor: BOARD_A });
  const s = fold(b.entries);
  expect(s.skipped).toEqual([]);
  expect(s.org.wait?.signoffs).toEqual([
    { seq: 6, ts: b.entries[5]!.ts, gate: "publish", stage: "decide", signer: { person: "synth-person" }, seat: "me", draft_hash: "d1", plan: null, option: "reject", note: "no", by_policy: ["not-author"] },
    { seq: 7, ts: b.entries[6]!.ts, gate: "publish", stage: "decide", signer: { persona: "persona-architect" }, seat: "architect", draft_hash: "d1", plan: null, option: "approve-with-conditions", conditions: ["c1"], simulated: true, played_by: "synth-person" },
  ]);
});

test("a new draft at the publish gate keeps the wait, and the count starts again: no sign-off is on the new draft (final review 2)", () => {
  const b = waiting();
  b.add("gate.signed", signed({ option: "approve" }), { actor: BOARD_A });
  b.add("draft.revised", { draft: { n: 1, hash: "d2", author: PERSON, product: product("new"), reason: "edit" } }, { actor: PERSON, run: "run-1" });
  const s = fold(b.entries);
  expect(s.skipped).toEqual([]);
  expect(s.org.wait).not.toBeNull();
  expect(currentSignOffs(s)).toEqual([]);
});

for (const [name, end] of [
  ["gate.passed", (b: EntryBuilder) => b.add("gate.passed", { gate: "publish" }, { actor: BOARD_B })],
  ["run.finished", (b: EntryBuilder) => b.add("run.finished", { outcome: "stopped" }, { actor: PERSON })],
  ["a new gate.waiting", (b: EntryBuilder) => b.add("gate.waiting", { gate: "publish", signers: RULE })],
  ["a stage started (the run leaves the gate)", (b: EntryBuilder) => b.add("stage.started", { stage: "checks", attempt: 2 }, { run: "run-1", stage: "checks" })],
] as const) {
  test(`${name} clears the wait`, () => {
    const b = waiting();
    b.add("gate.signed", signed({ option: "approve" }), { actor: BOARD_A });
    end(b);
    const s = fold(b.entries);
    expect(s.skipped).toEqual([]);
    expect(s.org.wait === null || s.org.wait.signoffs.length === 0).toBe(true);
  });
}

test("a decision folds into decisions, simulated when any of its signers was", () => {
  const b = waiting();
  const signedBy = [{ seq: 5, seat: "architect", signer: { persona: "persona-architect" }, simulated: true as const }, { seq: 6, seat: "enterprise-architect", signer: { persona: "persona-ea" }, simulated: true as const }];
  b.add("decision.recorded", { stage: "decide", draft_hash: "d1", option: "approve", conditions: [], expiry: null, authority: ["security-architect"], signed_by: signedBy }, { actor: BOARD_B });
  b.add("decision.recorded", { stage: "decide", draft_hash: "d2", option: "reject", conditions: [], expiry: null, authority: ["security-architect"], signed_by: [{ seq: 7, seat: "me", signer: { person: "synth-person" } }] }, { actor: PERSON });
  const s = fold(b.entries);
  expect(s.skipped).toEqual([]);
  expect(s.org.decisions).toEqual([
    { seq: 5, stage: "decide", draft_hash: "d1", option: "approve", simulated: true },
    { seq: 6, stage: "decide", draft_hash: "d2", option: "reject", simulated: false },
  ]);
});

test("a product.published marked simulated folds as before", () => {
  const b = waiting();
  b.add("product.published", { n: 1, draft_hash: "d1", head_hash: "h", dir: "products/1", bundle: BLOB, simulated: true }, { actor: BOARD_B });
  const s = fold(b.entries);
  expect(s.skipped).toEqual([]);
  expect(s.published.map((p) => p.n)).toEqual([1]);
});

test("a sign-off by an agent or the workbench is skipped: a stage never signs", () => {
  for (const actor of [AGENT, { kind: "system", id: "workbench" } as Actor]) {
    const b = waiting();
    b.add("gate.signed", signed({ option: "approve" }), { actor });
    const s = fold(b.entries);
    expect(s.skipped.map((x) => x.seq)).toEqual([5]);
    expect(s.org.wait?.signoffs).toEqual([]);
  }
});

// each malformed form of a new entry or field is skipped whole, and leaves the state as it was
const BAD: [string, (b: EntryBuilder) => void][] = [
  ["org.bound with no blob", (b) => b.add("org.bound", { org: "acme", version: 1, hash: "h" } as never)],
  ["org.bound with a version that is not a number", (b) => b.add("org.bound", { org: "acme", version: "1", hash: "h", blob: BLOB } as never)],
  ["org.bound with synthetic false", (b) => b.add("org.bound", { org: "acme", version: 1, hash: "h", blob: BLOB, synthetic: false } as never)],
  ["gate.waiting whose rule is not one", (b) => b.add("gate.waiting", { gate: "publish", signers: { seats: "x" } } as never)],
  ["gate.waiting whose rule is another gate's", (b) => b.add("gate.waiting", { gate: "plan", signers: RULE })],
  ["gate.waiting whose rule has quorum 0", (b) => b.add("gate.waiting", { gate: "publish", signers: { ...RULE, quorum: 0 } })],
  ["gate.waiting whose rule names an unknown clause", (b) => b.add("gate.waiting", { gate: "publish", signers: { ...RULE, sod: ["not-system-owner"] } } as never)],
  ["gate.signed with no seat", (b) => b.add("gate.signed", { gate: "publish", stage: "decide", draft_hash: "d1", plan: null } as never, { actor: PERSON })],
  ["gate.signed at the adopt gate", (b) => b.add("gate.signed", signed({ gate: "adopt" as never }), { actor: PERSON })],
  ["gate.signed with simulated false", (b) => b.add("gate.signed", signed({ simulated: false as never }), { actor: PERSON })],
  ["gate.signed with conditions that are not strings", (b) => b.add("gate.signed", signed({ conditions: [1] as never }), { actor: PERSON })],
  ["gate.signed with an unknown clause by policy", (b) => b.add("gate.signed", signed({ by_policy: ["not-boss"] as never }), { actor: PERSON })],
  ["decision.recorded with no signers list", (b) => b.add("decision.recorded", { stage: "decide", draft_hash: "d1", option: "approve", conditions: [], expiry: null, authority: [] } as never)],
  ["decision.recorded with a signer that is not one", (b) => b.add("decision.recorded", { stage: "decide", draft_hash: "d1", option: "approve", conditions: [], expiry: null, authority: [], signed_by: [{ seq: 1, seat: "a", signer: { person: "p", persona: "q" } }] } as never)],
  ["product.published with simulated false", (b) => b.add("product.published", { n: 1, draft_hash: "d1", head_hash: "h", dir: "d", bundle: BLOB, simulated: false } as never)],
  ["case.created with a requester that is not a signer", (b) => b.add("case.created", created({ requested_by: { team: "soc" } as never }), { actor: PERSON })],
];
for (const [name, add] of BAD) {
  test(`${name} is skipped as malformed`, () => {
    const b = waiting();
    const before = fold(b.entries);
    add(b);
    const s = fold(b.entries);
    expect(s.skipped).toEqual([{ seq: 5, type: b.entries[4]!.type, reason: `malformed ${b.entries[4]!.type}` }]);
    expect({ ...s, skipped: [], seq: 0, head_ts: null }).toEqual({ ...before, skipped: [], seq: 0, head_ts: null });
  });
}

// ---------- sodContextOf ----------
test("sodContextOf names the requester and every person who authored, and no agent", () => {
  const b = new EntryBuilder();
  b.add("case.created", created(), { actor: PERSON });                                                                          // 1
  b.add("plan.accepted", { plan: "plan-1", steps: ["s1"], budgets: {} }, { actor: { kind: "human", id: "lead" } });           // 2
  b.add("card.created", { card: card("c1", { made_by: "human", kind: "note" }) }, { actor: { kind: "human", id: "witness" } }); // 3
  b.add("card.created", { card: card("c2") }, { actor: AGENT });                                                              // 4
  b.add("draft.revised", { draft: { n: 1, hash: "d1", author: AGENT, product: product("a"), reason: "r" } }, { actor: AGENT }); // 5
  b.add("review.ruled", { conflict: "k1", follow: null, note: "n" }, { actor: { kind: "human", id: "judge" } });               // 6
  b.add("gate.signed", signed({ gate: "plan", stage: "plan", draft_hash: null, plan: "plan-1", seat: "soc-l1" }), { actor: { kind: "persona", id: "persona-l1", seat: "soc-l1" } }); // 7
  b.add("gate.signed", signed({ option: "approve" }), { actor: BOARD_A });                                                     // 8: a publish sign-off makes no author
  b.add("draft.revised", { draft: { n: 2, hash: "d2", author: PERSON, product: product("b"), reason: "edit" } }, { actor: { kind: "human", id: "editor" } }); // 9
  const ts = (seq: number) => b.entries[seq - 1]!.ts;
  const ctx = sodContextOf(b.entries, 9);
  expect(ctx.requester).toEqual({ person: "synth-person" });
  expect(ctx.requested_at).toBe(ts(1));
  expect(ctx.authors).toEqual([
    { signer: { person: "lead" }, at: ts(2) },
    { signer: { person: "witness" }, at: ts(3) },
    { signer: { person: "judge" }, at: ts(6) },
    { signer: { persona: "persona-l1" }, at: ts(7) },
  ]);
  // the entry at the given seq is not before itself; the one after it counts once it is
  expect(sodContextOf(b.entries, 10).authors.map((a) => a.signer)).toContainEqual({ person: "editor" });
  void PLAN_RULE;
});

test("sodContextOf takes the requester from requested_by when the case names one", () => {
  const b = new EntryBuilder();
  b.add("case.created", created({ requested_by: { persona: "persona-sysowner" } }), { actor: PERSON });
  b.add("question.answered", { question: "ask-1", card: "c1" }, { actor: PERSON });
  b.add("challenge.answered", { challenge: "x1", answer: "a", action: "rebutted" }, { actor: PERSON });
  b.add("finding.overruled", { finding: "f1", draft_hash: "d1", likelihood: null, confidence: null, stays: true, note: "n" }, { actor: PERSON });
  const ctx = sodContextOf(b.entries, 5);
  expect(ctx.requester).toEqual({ persona: "persona-sysowner" });
  expect(ctx.authors.map((a) => a.signer)).toEqual([{ person: "synth-person" }, { person: "synth-person" }, { person: "synth-person" }]);
});

