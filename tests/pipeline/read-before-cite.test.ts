// CTI flow, task 4: the senior's draft cites only cards it read: in its pack in full, or with read_card, in this stage's pass. A digest line is not a reading.
import { expect, test } from "bun:test";
import { unreadCited } from "../../src/core/senior";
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
