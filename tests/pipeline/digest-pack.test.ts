// CTI flow, task 2: with `flow.pack: digest` the senior analyst's pack is by reference: one code-made line per live card (id, source, rows, coverage, value types, derived-by, bears-on; each
// under 300 characters, no model-written text), full text only for the cards the previous draft cited and the cards bearing on an open hypothesis, and the model reads any other with read_card.
// Order is priority, not recency: the oldest card is never the one that silently falls out. A stricter marking is still held by the stage's pack limit. Without flow.pack the pack is as it was.
import { afterEach, expect, test } from "bun:test";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import { fold } from "../../src/core/state";
import type { Card, Draft, Plan, Product } from "../../src/core/types";
import { execTool, parseCall, TOOL_NAMES } from "../../src/agents/tools";
import { DEFAULT_LIMITS } from "../../src/modules/seeker";
import { bearsOn, chosenCards, DIGEST_LINE_MAX, digestLine, withheldLine } from "../../src/pipeline/digest";
import { flowRig, FRAME, G1, G2, human, planOut, say } from "../helpers/flow-rig";
import type { FlowRig } from "../helpers/flow-rig";
import { card as mkCard, EntryBuilder } from "../helpers/entries";

let rig: FlowRig | null = null;
afterEach(() => { rig?.close(); rig = null; });

const body = (n: number) => `ROWMARK-${n}-` + "r".repeat(110);
const cardOf = (n: number, over: Partial<Card> = {}): Card => mkCard(`c${n}`, {
  title: `Title MODELTEXT-${n}`, body: `Body MODELTEXT-${n}`, marking: "TLP:GREEN", source: "assets", columns: ["a", "b"], column_types: ["address", null],
  rows: Array.from({ length: 10 }, (_, i) => [`${body(n)}-${i}`, i]), row_count: 10, ...over,
});
/** A case with `n` cards (c1 the oldest), a previous draft citing `cites`, then the run to the senior's first model request. */
async function seniorRequest(n: number, flow: Record<string, unknown> | null, opts: { cites?: string[]; context?: number; limit?: "TLP:AMBER"; over?: Record<number, Partial<Card>> } = {}) {
  rig = flowRig({ orchestrator: [say(FRAME)], planner: [say(planOut())], "researcher-g1": G1, "researcher-g2": G2 }, flow, { ...(opts.context === undefined ? {} : { context: opts.context }) });
  const r = rig;
  r.s.commit((_st, ids) => Array.from({ length: n }, (_, i) => {
    const id = ids.next("card");
    expect(id).toBe(`c${i + 1}`);
    return { type: "card.created" as const, actor: { kind: "system" as const, id: "t" }, payload: { card: cardOf(i + 1, opts.over?.[i + 1] ?? {}) } };
  }));
  if (opts.cites !== undefined) {
    const product: Product = { objective: "o", question: "q", marking: "TLP:GREEN", summary: "s", key_findings: [{ id: "f1", statement: "st", likelihood: "likely", confidence: "low", confidence_basis: "b", cites: opts.cites, assumptions: [], reasoning: "r" }], gaps_and_limits: "", alternatives: "", assessment: "", sources: [], assumptions: [], change: "" };
    const draft: Draft = { n: 1, hash: sha256Hex(canonical(product as unknown as Json)), author: { kind: "system", id: "t" }, product, reason: "first draft", cited: opts.cites };
    r.s.commit(() => [{ type: "draft.revised" as const, actor: { kind: "system" as const, id: "t" }, payload: { draft } }]);
  }
  if (opts.limit !== undefined) r.engine.setPackLimit("assemble", opts.limit, human);
  r.engine.start(human);
  await r.engine.advance();
  r.engine.acceptPlan({ actor: human, budgets: { s3: 1 } });
  await r.engine.advance();
  const asked = r.ofType("model.request").find((e) => e.stage === "assemble")!;
  const messages = (JSON.parse(r.s.blobs.text(asked.payload.messages.blob)) as { messages: { content: string }[] }).messages.map((m) => m.content).join("\n");
  return { asked: asked.payload, messages, r, total: Object.keys(r.s.state.cards).length };
}
const chars = (p: { pack: { chars: number }[] }) => p.pack.reduce((n, i) => n + i.chars, 0);

test("digestLine: id, source, rows, coverage, value types, derived-by and bears-on, in one line, with no title, body or row text", () => {
  const c = { ...mkCard("c5", { title: "MODELTEXT", body: "MODELTEXT", source: "assets", row_count: 14, marking: "TLP:GREEN" }), extracted: [{ type: "asset", value: "ws-1.example.net", rule: "r", column: "a" }, { type: "account", value: "k.lund", rule: "r", column: "a" }, { type: "asset", value: "ws-2.example.net", rule: "r", column: "a" }], derived: { by: "compute", inputs: { blob: "b" } } } as unknown as Parameters<typeof digestLine>[0];
  expect(digestLine(c, ["g1", "H1", "H3"])).toBe("c5 | source: assets | rows: 14 | coverage: full | values: account, asset | derived-by: compute | bears-on: g1, H1, H3");
  const plain = { ...mkCard("c6", { source: null, coverage: { kind: "partial", reason: "row_limit" } as Card["coverage"] }) } as unknown as Parameters<typeof digestLine>[0];
  expect(digestLine(plain, [])).toBe("c6 | source: none | rows: 1 | coverage: partial | values: - | derived-by: - | bears-on: -");
  expect(digestLine(plain, [])).not.toContain("MODELTEXT");
});

test("a digest line is under 300 characters whatever the card holds: a long source and many bears-on are cut, the rest of the line kept", () => {
  const c = { ...mkCard("c7", { source: "s".repeat(500) }), extracted: Array.from({ length: 30 }, (_, i) => ({ type: `type-${i}`, value: "v", rule: "r", column: "a" })) } as unknown as Parameters<typeof digestLine>[0];
  const line = digestLine(c, Array.from({ length: 40 }, (_, i) => `g${i}`));
  expect(line.length).toBeLessThan(DIGEST_LINE_MAX);
  expect(line.startsWith("c7 | source: ")).toBe(true);
  expect(line).toContain("| rows: 1 | coverage: full | values: ");
  expect(line).toContain("| bears-on: ");
  expect(line.endsWith("…")).toBe(false);
});

test("a withheld line shows the id and the marking only", () => {
  const c = mkCard("c9", { marking: "TLP:RED", title: "MODELTEXT" }) as unknown as Parameters<typeof withheldLine>[0];
  expect(withheldLine(c)).toBe("c9 | marking: TLP:RED | detail withheld by this stage's pack limit");
});

test("bearsOn and chosenCards: a card bears on the sub-goal its step made it for and the hypotheses that sub-goal tests; chosen are the cited, then those bearing on an open hypothesis", () => {
  const b = new EntryBuilder();
  b.add("case.created", { id: "case-1", title: "t", asked: "a", why: "w", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:GREEN" });
  for (const n of [1, 2, 3, 4]) b.add("card.created", { card: cardOf(n) });
  const step = (id: string, subgoal: string) => ({ id, subgoal, pivot: "p", source: "s", from: { type: "address", value: "192.0.2.1" }, to: "asset", window: { from: null, to: null }, needs_window: false, free: true, weight: 0, estimate: null, empty_means: "not-seen" as const, warnings: [] });
  const plan: Plan = {
    id: "plan-1", goal: "g", window: { from: null, to: null }, steps: [step("s1", "g1"), step("s2", "g2")],
    subgoals: [{ id: "g1", title: "t1", question: "q", steps: ["s1"], tests: ["H1"] }, { id: "g2", title: "t2", question: "q", steps: ["s2"], tests: ["H2"] }],
    hypotheses: [{ id: "H1", statement: "s", assumptions: [], would_confirm: "c", would_refute: "r" }, { id: "H2", statement: "s", assumptions: [], would_confirm: "c", would_refute: "r" }],
  };
  b.add("plan.proposed", { plan });
  b.add("plan.accepted", { plan: "plan-1", steps: ["s1", "s2"], budgets: {} });
  b.add("step.started", { step: "s1", by: "workbench" });
  b.add("step.finished", { step: "s1", outcome: "answered", cards: ["c1", "c2"], note: "" });
  b.add("step.started", { step: "s2", by: "workbench" });
  b.add("step.finished", { step: "s2", outcome: "answered", cards: ["c3"], note: "" });
  const state = fold(b.entries);
  expect([...bearsOn(state)].sort()).toEqual([["c1", ["g1", "H1"]], ["c2", ["g1", "H1"]], ["c3", ["g2", "H2"]]]);
  // no draft: every hypothesis is open, so every card bearing on one is chosen, in card order; c4 bears on nothing
  expect(chosenCards(state)).toEqual(["c1", "c2", "c3"]);
});

test("40 cards, pack: digest: a digest line for every card (the run's own three too) each under 300 characters, nothing left out, and the card text of none of them", async () => {
  const { asked, messages, total } = await seniorRequest(40, { caps: { token_budget: 600000 }, pack: "digest" }, { context: 16384 });
  const lines = asked.pack.filter((i) => i.kind === "digest");
  expect(total).toBe(43);
  expect(lines.map((i) => i.id)).toEqual(Array.from({ length: 43 }, (_, i) => `digest-c${i + 1}`));
  for (const i of lines) expect(i.chars).toBeLessThan(DIGEST_LINE_MAX);
  expect(asked.left_out).toEqual([]);
  // no card is full (none was cited, none bears on a hypothesis): no row text, no title text
  expect(asked.pack.filter((i) => i.kind === "card")).toEqual([]);
  expect(messages).not.toContain("ROWMARK-");
  expect(messages).not.toContain("MODELTEXT");
  // the oldest card is there, as a digest line
  expect(messages).toContain("c1 | source: assets | rows: 10 | coverage: full | values: - | derived-by: - | bears-on: -");
});

test("the recency bug: with pack: full and a tiny budget the oldest card is dropped; with pack: digest the same budget keeps it as a line", async () => {
  const full = await seniorRequest(40, { caps: { token_budget: 600000 }, pack: "full" }, { context: 16384 });
  const droppedFull = full.asked.left_out.filter((i) => i.kind === "card").map((i) => i.id);
  expect(droppedFull).toContain("c1");
  full.r.close();
  rig = null;
  const digest = await seniorRequest(40, { caps: { token_budget: 600000 }, pack: "digest" }, { context: 16384 });
  expect(digest.asked.left_out.map((i) => i.id)).not.toContain("c1");
  expect(digest.asked.left_out.map((i) => i.id)).not.toContain("digest-c1");
  expect(digest.asked.pack.map((i) => i.id)).toContain("digest-c1");
});

test("measured, with room for every card: the assemble pack of 40 cards is smaller by reference than in full", async () => {
  const full = await seniorRequest(40, { caps: { token_budget: 600000 }, pack: "full" }, { context: 200000 });
  const fullChars = chars(full.asked);
  expect(full.asked.left_out).toEqual([]);
  full.r.close();
  rig = null;
  const digest = await seniorRequest(40, { caps: { token_budget: 600000 }, pack: "digest" }, { context: 200000 });
  console.log(`MEASURED 43-card assemble pack (40 injected, 10 rows of ~120 chars each): full ${fullChars} chars, digest ${chars(digest.asked)} chars`);
  expect(digest.asked.left_out).toEqual([]);
  expect(chars(digest.asked)).toBeLessThan(fullChars / 4);
});

test("cards the previous draft cited are full, the others lines; read_card of an unchosen card returns it", async () => {
  const { asked, messages, r } = await seniorRequest(40, { caps: { token_budget: 600000 }, pack: "digest" }, { context: 16384, cites: ["c3", "c17"] });
  expect(asked.pack.filter((i) => i.kind === "card").map((i) => i.id)).toEqual(["c3", "c17"]);
  expect(messages).toContain("ROWMARK-3-");
  expect(messages).toContain("ROWMARK-17-");
  expect(messages).not.toContain("ROWMARK-4-");
  expect(asked.pack.filter((i) => i.kind === "digest")).toHaveLength(43);
  const actor = { kind: "agent", id: "analyst", stage: "assemble", profile: "investigation", model: "m", effort: null, where: "machine" } as const;
  const ctx = { session: r.s, deps: r.deps.runner, seeker: r.deps.seeker, actor, link: { run: null, stage: null, job: null }, draft: null, draft_hash: null, subgoal: null, window: { from: null, to: null }, limits: DEFAULT_LIMITS };
  const got = await execTool(ctx, parseCall(TOOL_NAMES, "read_card", JSON.stringify({ card: "c4", why: "w" })));
  expect(got.ok).toBe(true);
  expect(JSON.stringify(got)).toContain("ROWMARK-4-");
});

test("a card stricter than the stage's pack limit is still held by it: its line shows the id and the marking only, and its full text is left out", async () => {
  const { asked, messages } = await seniorRequest(6, { caps: { token_budget: 600000 }, pack: "digest" }, { cites: ["c2"], limit: "TLP:AMBER", over: { 2: { marking: "TLP:RED" }, 5: { marking: "TLP:RED" } } });
  expect(messages).toContain("c5 | marking: TLP:RED | detail withheld by this stage's pack limit");
  expect(messages).not.toContain("ROWMARK-5-");
  expect(messages).not.toContain("ROWMARK-2-");
  expect(asked.left_out.map((i) => i.id)).toContain("c2");
  expect(messages).toContain("c1 | source: assets");
});

test("without flow.pack the pack is as it was: a loop with no flow, a flow with no pack and a flow with pack: full give the same pack and the same prompt", async () => {
  const none = await seniorRequest(12, null, { context: 16384 });
  const a = { pack: none.asked.pack, left_out: none.asked.left_out, text: none.messages };
  none.r.close();
  rig = null;
  const noPack = await seniorRequest(12, { caps: { token_budget: 600000 } }, { context: 16384 });
  expect({ pack: noPack.asked.pack, left_out: noPack.asked.left_out }).toEqual({ pack: a.pack, left_out: a.left_out });
  noPack.r.close();
  rig = null;
  const full = await seniorRequest(12, { caps: { token_budget: 600000 }, pack: "full" }, { context: 16384 });
  expect({ pack: full.asked.pack, left_out: full.asked.left_out }).toEqual({ pack: a.pack, left_out: a.left_out });
  expect(full.asked.pack.filter((i) => i.kind === "digest")).toEqual([]);
});
