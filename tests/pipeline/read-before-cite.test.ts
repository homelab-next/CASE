// CTI flow, task 4: the senior's draft cites only cards it read: in its pack in full, or with read_card, in this stage's pass. A digest line is not a reading.
import { afterEach, expect, test } from "bun:test";
import { unreadCited } from "../../src/core/senior";
import { verifyCase, verifyReview } from "../../src/core/verify";
import { call, calls, flowRig, FRAME, G1, G2, human, planOut, say } from "../helpers/flow-rig";
import type { FlowRig } from "../helpers/flow-rig";
import type { Entry } from "../../src/core/types";

const analyst = { kind: "agent", id: "analyst", stage: "assemble", profile: "p", model: "m", effort: null, where: "machine" } as const;
const person = { kind: "human", id: "analyst" } as const;
type Item = { type: string; payload: unknown; actor?: unknown; stage?: string };
const make = (items: Item[]): Entry[] => items.map((i, n) => ({ seq: n + 1, actor: analyst, stage: "assemble", ...i }) as unknown as Entry);
const started = (stage = "assemble"): Item => ({ type: "stage.started", payload: { stage, attempt: 1 }, stage, actor: { kind: "system", id: "engine" } });
const packed = (...items: [string, string][]): Item => ({ type: "model.request", payload: { pack: items.map(([kind, id]) => ({ kind, id })) } });
const read = (card: string, ok = true, call = `k-${card}`): Item[] => [{ type: "tool.called", payload: { call, tool: "read_card", args: { card, why: "w" } } }, { type: "tool.returned", payload: { call, ok } }];
const drafted = (hash: string, cites: string[], actor: unknown = analyst): Item => ({ type: "draft.revised", actor, payload: { draft: { hash, author: actor, cited: cites, product: { key_findings: [{ id: "f1", cites }] } } } });
const SAY = (id: string) => `cited but not read: ${id} was in neither the pack in full nor read with read_card in this pass`;

test("a card in the pack in full, or read with read_card, may be cited", () => {
  const e = make([started(), packed(["card", "c1"], ["digest", "digest-c2"]), ...read("c2"), drafted("h", ["c1", "c2"])]);
  expect(unreadCited(e, "h")).toEqual([]);
});

test("a digest line alone does not count; neither does a refused read, another card's pack item, or a card left out", () => {
  const e = make([started(), packed(["card", "c1"], ["digest", "digest-c2"], ["digest", "digest-c3"]), ...read("c3", false), drafted("h", ["c1", "c2", "c3"])]);
  expect(unreadCited(e, "h")).toEqual([SAY("c2"), SAY("c3")]);
});

test("only this stage's pass counts: a reading in an earlier pass or in another stage is not one", () => {
  const e = make([started(), packed(["card", "c1"]), ...read("c2"), drafted("g", ["c1"]), started(), packed(["card", "c3"]),
    { ...packed(["card", "c1"]), stage: "challenge", actor: { ...analyst, id: "adversary", stage: "challenge" } }, drafted("h", ["c1", "c2", "c3"])]);
  expect(unreadCited(e, "h")).toEqual([SAY("c1"), SAY("c2")]);
});

test("a revision code wrote answers from the analyst's pass behind it; a person's own draft is not held to it", () => {
  const checks = { kind: "system", id: "checks" };
  const e = make([started(), packed(["card", "c1"]), drafted("a", ["c1", "c2"]), drafted("b", ["c1", "c2"], checks)]);
  expect(unreadCited(e, "b")).toEqual([SAY("c2")]);
  expect(unreadCited(make([...[started(), packed()], drafted("p", ["c9"], person)]), "p")).toEqual([]);
});

test("a finding the person has overruled keeps its cards without the analyst having read them", () => {
  const e = make([started(), packed(), { type: "finding.overruled", actor: person, payload: { finding: "f1", likelihood: "unlikely", confidence: null, stays: null, note: "n", draft_hash: "g" } }, drafted("h", ["c1"])]);
  expect(unreadCited(e, "h")).toEqual([]);
});

let rig: FlowRig | null = null;
afterEach(() => { rig?.close(); rig = null; });

async function assembled(reads: string[]) {
  const finding = call("propose_assessment", { claim: "it is internal", likelihood: "likely", confidence: "high", confidence_basis: "the record", cites: ["c1"], assumptions: [], reasoning: "matches" });
  const section = (x: string) => call("propose_narrative", { section: x, text: "stated", cites: [] });
  const analyst = [
    ...(reads.length === 0 ? [] : [calls(...reads.map((card) => call("read_card", { card })))]),
    calls(finding, ...["summary", "gaps_and_limits", "alternatives", "assessment"].map(section)),
    say({ done: true, change_kind: "first judgment", change_detail: "first", assumptions: ["current"], note: "n" }),
  ];
  rig = flowRig({ orchestrator: [say(FRAME)], planner: [say(planOut())], "researcher-g1": G1, "researcher-g2": G2, analyst }, { caps: { token_budget: 600000 }, pack: "digest", checks: ["read-before-cite"] });
  rig.engine.start(human);
  await rig.engine.advance();
  rig.engine.acceptPlan({ actor: human, budgets: { s3: 1 } });
  await rig.engine.advance();
  return rig.ofType("check.run").find((e) => e.payload.check === "read-before-cite")!.payload;
}

test("on the engine, in digest mode: a card cited from its digest line fails the check; the same card read with read_card passes", async () => {
  const unread = await assembled([]);
  expect(unread.pass).toBe(false);
  // the analyst is told so before it drafts
  const asked = rig!.ofType("model.request").find((e) => e.stage === "assemble")!;
  expect(rig!.s.blobs.text(asked.payload.messages.blob)).toContain("Read with read_card each card you will cite that is not in your context in full: a digest line is not a reading.");
  expect(unread.findings).toEqual([{ check: "read-before-cite", where: "cites", message: SAY("c1") }]);
  expect(verifyCase(rig!.s.dir).ok).toBe(true);
  expect(verifyReview(rig!.s.dir).problems).toEqual([]);
  rig!.close();
  rig = null;
  const read = await assembled(["c1"]);
  expect([read.pass, read.findings]).toEqual([true, []]);
  expect(verifyReview(rig!.s.dir).problems).toEqual([]);
});
