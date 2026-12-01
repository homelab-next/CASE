// Slice 22, Task 5 (steps 2, 3 as pure functions; the boundary of step 1): the sheets of `synth route-score` and `synth discriminate`, and the known answer a capability case is scored against.
// Routing is the case's route and unit against PATH's routing truth; edges are the case's made handoffs mapped, by one pinned table, onto PATH's abstract edge kinds, as precision and recall (an
// edge is ledger structure, not a product part). A mismatch between what PATH expects and what the setup's loops can make is a field of the sheet, never hidden. Discrimination is the confusion matrix of a
// capability's fired accounts against the variants' truth. Synthetic only.
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { expectedEdges } from "pivot/synth/org/routing";
import type { RoutingItem, VariantItem } from "pivot/synth/org/truth";
import { combineParts } from "../../src/core/parts";
import type { AnswerPart } from "../../src/core/parts";
import type { Product } from "../../src/core/types";
import { capabilityParts, discriminateOf, DISCRIMINATE_ITEMS_MAX } from "../../src/synth/discriminate";
import { DISCRIMINATE_MAX } from "../../src/synth/org-map";
import { EDGE_MAP, makeableKeys, ownerSeatLabel, ownerUnitsOf, pathEdgeOf, ROUTE_ITEMS_MAX, scoreRouting } from "../../src/synth/route-score";
import type { ActualCase } from "../../src/synth/route-score";

const item = (n: number, over: Partial<RoutingItem> = {}): RoutingItem => ({ item: `Q-${String(n).padStart(4, "0")}`, unit: "unit-a", owner_team: "team-unit-a-1", route: "investigation", edges: expectedEdges("tp-escalate", "investigation", 3), ...over });
const owner = (unit: string) => ({ edge: "request", loop: null, seat: `owner-${unit}` });
const rightActual = (it: RoutingItem): ActualCase => ({ case: "CASE-1", route: it.route, unit: it.unit ?? null, edges: [owner(it.unit!), { edge: "child", loop: null, seat: null }, { edge: "child", loop: null, seat: null }] });
const ALL = makeableKeys([{ edge: "request", loop: null, seats_from: "owner" }, { edge: "request", loop: "incident-response", seats_from: null }, { edge: "child", loop: null, seats_from: null }]);

test("the edge table is pinned: each of PATH's abstract edges and the handoff of the case that makes it", () => {
  expect(EDGE_MAP).toEqual({
    "request/unit-owner": { edge: "request", seat: "owner" },
    "request/detection-engineering": { edge: "request", loop: "detection-engineering" },
    "request/requester": { edge: "request", loop: "requester-hold" },
    "spawn/incident": { edge: "request", loop: "incident-response" },
    "spawn/insider-inquiry": { edge: "spawn", loop: "insider-inquiry" },
    "child/affected-entity": { edge: "child", loop: null },
    "child/canonical-case": { edge: "child", loop: "merge" },
  });
  // every edge PATH can expect is in the table
  const kinds = new Set<string>();
  for (const [d, r] of [["fp", "close"], ["fp", "detection-engineering"], ["tp-escalate", "investigation"], ["tp-escalate", "incident-response"], ["tp-escalate", "insider-inquiry"], ["duplicate", "merge"], ["needs-info", "hold"]] as const) for (const e of expectedEdges(d, r, 2)) kinds.add(`${e.kind}/${e.to}`);
  for (const k of kinds) expect(Object.keys(EDGE_MAP), k).toContain(k);
  expect(pathEdgeOf(owner("unit-c"))).toBe("request/unit-owner");
  expect(pathEdgeOf({ edge: "request", loop: "incident-response", seat: "incident-commander" })).toBe("spawn/incident");
  expect(pathEdgeOf({ edge: "spawn", loop: "investigation", seat: null })).toBe("other/spawn/investigation");
});

test("route-score: a case that routed right, to the right unit, with the edges expected, scores everything", () => {
  const it = item(1);
  const sheet = scoreRouting([it], new Map([[it.item, rightActual(it)]]), ALL);
  expect(sheet.items).toBe(1);
  expect(sheet.missed).toBe(0);
  expect(sheet.routing).toEqual({ right: 1, of: 1, accuracy: 1000 });
  expect(sheet.edges.total).toEqual({ tp: 3, fp: 0, fn: 0, precision: 1000, recall: 1000 });
  expect(sheet.edges.by_kind.request).toEqual({ tp: 1, fp: 0, fn: 0, precision: 1000, recall: 1000 });
  expect(sheet.edges.by_kind.child).toEqual({ tp: 2, fp: 0, fn: 0, precision: 1000, recall: 1000 });
  expect(sheet.per_item[0]).toMatchObject({ item: it.item, case: "CASE-1", route_right: true, unit_right: true, tp: 3, fp: 0, fn: 0 });
});

test("route-score: the right route to the wrong unit is not right; an edge made that is not expected is a false positive, one not made a false negative; an item with no case is missed", () => {
  const a = item(1), b = item(2), c = item(3, { route: "close", edges: [] }), d = item(4, { unit: undefined, owner_team: undefined, route: "close", edges: [] });
  const actual = new Map<string, ActualCase>([
    [a.item, { ...rightActual(a), unit: "unit-b" }],
    [b.item, { case: "CASE-2", route: "investigation", unit: "unit-a", edges: [owner("unit-a"), { edge: "spawn", loop: "investigation", seat: null }] }],
    [d.item, { case: "CASE-4", route: "close", unit: null, edges: [] }],
  ]);
  const sheet = scoreRouting([a, b, c, d], actual, ALL);
  expect(sheet.missed).toBe(1);
  expect(sheet.per_item.map((p) => [p.item, p.route_right, p.unit_right])).toEqual([[a.item, true, false], [b.item, true, true], [c.item, false, false], [d.item, true, true]]);
  expect(sheet.routing).toEqual({ right: 2, of: 4, accuracy: 500 });
  expect(sheet.per_item[1]).toMatchObject({ tp: 1, fp: 1, fn: 2 });
  expect(sheet.edges.total).toMatchObject({ tp: 4, fp: 1, fn: 2 });
  expect(sheet.edges.by_kind.other).toMatchObject({ tp: 0, fp: 1, fn: 0, precision: 0, recall: null });
});

test("route-score: an expected edge no handoff of the setup's loops can make is reported (unmakeable), not hidden", () => {
  const it = item(1, { route: "detection-engineering", edges: expectedEdges("fp", "detection-engineering", 1) });
  const sheet = scoreRouting([it, item(2)], new Map(), ALL);
  expect(sheet.unmakeable).toEqual(["request/detection-engineering"]);
  expect(makeableKeys([{ edge: "request", loop: "detection-engineering", seats_from: null }]).has("request/detection-engineering")).toBe(true);
  expect(makeableKeys([]).size).toBe(0);
});

test("route-score reads at most 1000 items: 1000 are scored, 1001 are refused", () => {
  expect(ROUTE_ITEMS_MAX).toBe(1000);
  const many = (n: number): RoutingItem[] => Array.from({ length: n }, (_, i) => item(i + 1, { route: "close", edges: [] }));
  expect(scoreRouting(many(1000), new Map(), ALL).items).toBe(1000);
  expect(() => scoreRouting(many(1001), new Map(), ALL)).toThrow("at most 1000 items");
});

const variant = (n: number, malicious: boolean, over: Partial<VariantItem> = {}): VariantItem => ({ key: `v-${String(n).padStart(3, "0")}`, storyline: "s", malicious, anchor: { type: "account", value: `user.${n}` }, window: { from: "2026-10-02T00:00:00.000Z", to: "2026-10-04T00:00:00.000Z" }, ...over });
const VARS = [variant(1, true), variant(2, true), variant(3, false), variant(4, false), variant(5, true, { anchor: { type: "address", value: "198.51.100.7" } })];
const FREE = { usd: 0, lines: 3 };

test("discriminate: a perfect detection, one that always fires and one that never fires, scored as expected; a variant anchored on a thing a candidate cannot name is out of scope", () => {
  const perfect = discriminateOf(VARS, new Set(["user.1", "user.2"]), FREE);
  expect(perfect.matrix).toEqual({ tp: 2, fp: 0, tn: 2, fn: 0 });
  expect([perfect.precision, perfect.recall, perfect.f1]).toEqual([1000, 1000, 1000]);
  expect(perfect.variants).toBe(4);
  expect(perfect.out_of_scope).toBe(1);
  const always = discriminateOf(VARS, new Set(["user.1", "user.2", "user.3", "user.4"]), FREE);
  expect(always.matrix).toEqual({ tp: 2, fp: 2, tn: 0, fn: 0 });
  expect([always.precision, always.recall, always.f1]).toEqual([500, 1000, 667]);
  const never = discriminateOf(VARS, new Set(), FREE);
  expect(never.matrix).toEqual({ tp: 0, fp: 0, tn: 2, fn: 2 });
  expect([never.precision, never.recall, never.f1]).toEqual([null, 0, 0]);
});

test("discriminate: cost per USD from the ledger's lines (free lookups cost nothing, so no rate), batches of 16 and at most 64 variants", () => {
  expect(discriminateOf(VARS, new Set(["user.1"]), { usd: 0, lines: 5 }).cost).toEqual({ usd: 0, lines: 5, tp_per_usd: null });
  expect(discriminateOf(VARS, new Set(["user.1", "user.2"]), { usd: 2, lines: 5 }).cost).toEqual({ usd: 2, lines: 5, tp_per_usd: 1 });
  expect(DISCRIMINATE_ITEMS_MAX).toBe(DISCRIMINATE_MAX);
  const many = (n: number): VariantItem[] => Array.from({ length: n }, (_, i) => variant(i + 1, i % 2 === 0));
  const sheet = discriminateOf(many(64), new Set(), FREE);
  expect(sheet.variants).toBe(64);
  expect(sheet.batches).toEqual([16, 16, 16, 16]);
  expect(() => discriminateOf(many(65), new Set(), FREE)).toThrow("at most 64 variants");
});

const report = (entities: string[]): Product => ({ kind: "conformance-report", items: entities.map((entity) => ({ entity, cause: "other", verdict: "deviate", interval: null, amount: null })), coverage: { checked: 1, in_scope: 1 } }) as unknown as Product;
const WINDOW = { from: "2026-10-01T00:00:00.000Z", to: "2026-10-29T00:00:00.000Z" };

test("the capability case's known answer: a set over the malicious variants' accounts (F1 is the discrimination) and a forbid on the benign ones; a candidate that fires on a benign variant hits it", () => {
  const parts = capabilityParts(VARS, WINDOW) as AnswerPart[];
  expect(parts.map((p) => [p.id, p.scorer, p.field])).toEqual([["discrimination", "set", "items"], ["no-false-hostile", "forbid", "items"]]);
  const set = parts[0] as Extract<AnswerPart, { scorer: "set" }>;
  expect(set.truth).toEqual([{ key: "user.1|other" }, { key: "user.2|other" }]);
  expect(set.beta2).toBe(1);
  const forbid = parts[1] as Extract<AnswerPart, { scorer: "forbid" }>;
  expect(forbid.values).toEqual(["user.3|other", "user.4|other"]);
  expect(combineParts(parts, 0, null, report(["user.1", "user.2"])).score).toBe(1000);
  expect(combineParts(parts, 0, null, report(["user.1", "user.2", "user.3"])).failed).toEqual(["no-false-hostile"]);
  expect(combineParts(parts, 0, null, report([])).score).toBe(0);
});

test("the capability answer keeps only the variants inside the case's window", () => {
  const out = [variant(6, true, { window: { from: "2026-11-20T00:00:00.000Z", to: "2026-11-21T00:00:00.000Z" } })];
  const parts = capabilityParts([...VARS, ...out], WINDOW) as AnswerPart[];
  expect((parts[0] as Extract<AnswerPart, { scorer: "set" }>).truth.map((t) => t.key)).toEqual(["user.1|other", "user.2|other"]);
});

// ---------- the boundary: only the person's commands read an org truth ----------
const SRC = join(import.meta.dir, "..", "..", "src");
const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : e.name.endsWith(".ts") ? [join(d, e.name)] : []));
const sources = walk(SRC).map((p) => ({ path: relative(join(SRC, ".."), p), text: readFileSync(p, "utf8") }));
const READS_ORG = /pivot\/synth\/org\/truth|\breadOrgTruth\b|truth\/org|["']\.\/org-truth["']|\/synth\/org-truth["']/;
const COMMANDS = ["src/synth/answer.ts", "src/synth/route-score.ts", "src/synth/discriminate.ts"];

test("an org truth is read only by src/synth/org-truth.ts, and that reader is imported only by the three commands of the person: answer, route-score and discriminate", () => {
  const named = sources.filter((s) => READS_ORG.test(s.text.replace(/\/\/.*$/gm, ""))).map((s) => s.path).filter((p) => p !== "src/synth/org-truth.ts");
  expect(named.sort()).toEqual(COMMANDS.slice().sort());
  const reader = sources.filter((s) => /\breadOrgTruth\b|pivot\/synth\/org\/truth/.test(s.text.replace(/\/\/.*$/gm, ""))).map((s) => s.path);
  expect(reader.sort()).toEqual(["src/synth/org-truth.ts"]);
  // and no module the analyst's run reaches imports src/synth at all (the slice 15 rule, held again for these three)
  for (const s of sources.filter((x) => /^src\/(pipeline|agents|server|core|web|modules)\//.test(x.path))) expect(READS_ORG.test(s.text.replace(/\/\/.*$/gm, "")), s.path).toBe(false);
  // a planted file that reads it is caught by the same test
  expect(READS_ORG.test(`import { readOrg } from "./org-truth";`)).toBe(true);
});

test("a ledger names the seat KIND a unit owner acts as (programme-manager), so route-score reads the unit through the org's owner seats (0.25.0), and leaves any other seat as it is", () => {
  const org = { seats: [
    { id: "soc-l2", acts_as: ["soc-analyst"] },
    { id: "owner-unit-a", acts_as: ["programme-manager", "requester"] },
    { id: "owner-unit-b", acts_as: ["portfolio-manager", "requester"] },
    { id: "ir-lead", acts_as: ["incident-commander", "requester"] },
  ] };
  const owners = ownerUnitsOf(org);
  expect([...owners]).toEqual([["programme-manager", "unit-a"], ["portfolio-manager", "unit-b"]]);
  expect(ownerSeatLabel("portfolio-manager", owners)).toBe("owner-unit-b");
  expect(ownerSeatLabel("incident-commander", owners)).toBe("incident-commander");
  expect(ownerSeatLabel(null, owners)).toBeNull();
  expect(pathEdgeOf({ edge: "request", loop: "access-action", seat: ownerSeatLabel("programme-manager", owners) })).toBe("request/unit-owner");
  expect(makeableKeys([{ edge: "request", loop: "access-action", seats_from: "unit" }]).has("request/unit-owner")).toBe(true);
});
