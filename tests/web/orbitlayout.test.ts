import { expect, test } from "bun:test";
import { CAPS, HOME_BOX, RADII, WHOLE, ZOOM, camCentre, camFit, camPan, camZoom, layoutOrbit } from "../../src/web/orbitlayout";
import type { Box, OrbitLayout, OrbitNode, OrbitView } from "../../src/web/orbitlayout";
import type { CardModel, HypModel, LaneModel, OrbitModel } from "../../src/web/orbitmodel";

// The layout is a pure function: these tests need no DOM. The data is made up (documentation addresses only).
const card = (id: string, over: Partial<CardModel> = {}): CardModel => ({
  id, title: `Failed sign-ins from 203.0.113.${id.length}${id}`, place: "lane", lane: null, pinned: false, status: "answered", madeBy: "agent", source: "gateway", ts: "2026-12-01T03:00:00.000Z",
  values: [
    { key: `address|203.0.113.${id.length}`, type: "address", value: `203.0.113.${id.length}`, known: true },
    { key: `account|user-${id}`, type: "account", value: `user-${id}`, known: false },
    { key: `count|${id.length}`, type: "count", value: `${id.length}`, known: true },
  ],
  moreValues: 0, ...over,
});
const hyp = (n: number): HypModel => ({ id: `H${n}`, statement: `Hypothesis ${n}: a statement that is long enough to be cut`, supports: "supports", refutes: "refutes", result: null });
function model(opts: { lanes?: number; perLane?: number; incoming?: number; stages?: number } = {}): OrbitModel {
  const lanes: LaneModel[] = [];
  const cards = new Map<string, CardModel>();
  for (let i = 1; i <= (opts.lanes ?? 6); i++) {
    const ids: string[] = [];
    for (let j = 1; j <= (opts.perLane ?? 12); j++) { const id = `c${i}x${j}`; ids.push(id); cards.set(id, card(id, { lane: `l${i}` })); }
    lanes.push({ id: `l${i}`, title: `Lane ${i}`, target: i === 1, cards: ids, hyps: i <= 6 ? [hyp(i)] : [], set: null });
  }
  const incoming: string[] = [];
  for (let j = 1; j <= (opts.incoming ?? 4); j++) { const id = `i${j}`; incoming.push(id); cards.set(id, card(id, { place: "incoming" })); }
  const stages = Array.from({ length: opts.stages ?? 9 }, (_, i) => ({ id: `s${i}`, title: `Stage ${i}`, mark: (i < 2 ? "passed" : i === 2 ? "running" : "idle") as "passed" | "running" | "idle" }));
  return {
    id: "CASE-1", title: "Unusual sign-ins", marking: "TLP:AMBER", asked: "Is someone trying to get in?", stages, current: "s2", runStatus: "running", target: "l1", lanes, leftOut: [], incoming, discarded: 0, cards,
    proposals: [], questions: [], links: [], holders: new Map(),
  };
}
const view = (over: Partial<OrbitView> = {}): OrbitView => ({ openLanes: new Set(), openCards: new Set(), selected: null, ...over });
const labels = (l: OrbitLayout): Box[] => [...(l.hubLabel === null ? [] : [l.hubLabel.box]), ...l.nodes.flatMap((n) => (n.label === null ? [] : [n.label.box]))];
const hit = (a: Box, b: Box): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const at = (l: OrbitLayout, key: string): OrbitNode => { const n = l.nodes.find((x) => x.key === key); if (n === undefined) throw new Error(`no node ${key}`); return n; };
const where = (l: OrbitLayout): Map<string, string> => new Map(l.nodes.map((n) => [n.key, `${n.x},${n.y}`]));

test("the same case lays out the same way every time", () => {
  const m = model();
  const v = view({ openLanes: new Set(["l1", "l3"]), openCards: new Set(["c1x1"]), selected: "c1x1" });
  expect(layoutOrbit(m, v)).toEqual(layoutOrbit(m, v));
});

test("one node per lane, one for the hub, one for New lane, and Incoming's cards on their arc", () => {
  const l = layoutOrbit(model(), view());
  expect(l.nodes.filter((n) => n.kind === "lane").map((n) => n.key)).toEqual(["l1", "l2", "l3", "l4", "l5", "l6"]);
  expect(l.nodes.filter((n) => n.kind === "hub")).toHaveLength(1);
  expect(l.nodes.filter((n) => n.kind === "newlane")).toHaveLength(1);
  expect(l.nodes.filter((n) => n.kind === "incoming").map((n) => n.key)).toEqual(["i1", "i2", "i3", "i4"]);
  expect(l.arcs).toHaveLength(9);
  expect(l.arcs.filter((a) => a.current).map((a) => a.id)).toEqual(["s2"]);
  // a lane that carries a hypothesis says its id and statement; its card count and the keep target are on its label
  expect(at(l, "l1").label!.lines[0]).toStartWith("H1 · Hypothesis 1");
  expect(at(l, "l1").label!.lines[1]).toBe("12 kept · open · target");
});

test("6 lanes of 12 cards, every lane open and 3 cards open: no two labels overlap, none covers a circle, and none was dropped", () => {
  const m = model({ lanes: 6, perLane: 12, incoming: 10 });
  const l = layoutOrbit(m, view({
    openLanes: new Set(["l1", "l2", "l3", "l4", "l5", "l6"]), openCards: new Set(["c2x4", "c4x7", "i3"]), selected: "c6x2",
  }));
  expect(l.nodes.filter((n) => n.kind === "card")).toHaveLength(72);
  const boxes = labels(l);
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect([i, j, hit(boxes[i]!, boxes[j]!)]).toEqual([i, j, false]);
  for (const n of l.nodes) {
    if (n.label === null) continue;
    for (const o of l.nodes) if (o !== n) expect([n.key, o.key, hit(n.label.box, { x: o.x - o.r, y: o.y - o.r, w: 2 * o.r, h: 2 * o.r })]).toEqual([n.key, o.key, false]);
  }
  expect(l.dropped).toEqual([]);
  expect(l.hubLabel).not.toBeNull();
  // every thing the brief says carries a title does: the lanes, Incoming, the open and the selected cards, and the values of the open ones
  for (const key of ["l1", "l2", "l3", "l4", "l5", "l6", "i1", "i10", "c2x4", "c4x7", "c6x2", "c2x4:0", "c4x7:2", "i3:0"]) expect([key, at(l, key).label !== null]).toEqual([key, true]);
  // a closed kept card has no title on the page
  expect(at(l, "c1x1").label).toBeNull();
});

test("no two circles of one lane's cards touch, at the cap", () => {
  const l = layoutOrbit(model({ lanes: 6, perLane: 12 }), view({ openLanes: new Set(["l1", "l2", "l3", "l4", "l5", "l6"]) }));
  const cards = l.nodes.filter((n) => n.kind === "card");
  for (let i = 0; i < cards.length; i++) for (let j = i + 1; j < cards.length; j++) {
    const a = cards[i]!, b = cards[j]!;
    expect([a.key, b.key, Math.hypot(a.x - b.x, a.y - b.y) >= a.r + b.r + 2]).toEqual([a.key, b.key, true]);
  }
});

test("the caps hold: 12 cards a lane, 10 incoming, 9 lanes, 8 values, each with a +N that says how many are left", () => {
  const m = model({ lanes: 11, perLane: 30, incoming: 25 });
  m.cards.set("c1x1", card("c1x1", { values: Array.from({ length: 12 }, (_, k) => ({ key: `domain|d${k}.example.org`, type: "domain", value: `d${k}.example.org`, known: false })) }));
  const l = layoutOrbit(m, view({ openLanes: new Set(["l1"]), openCards: new Set(["c1x1"]) }));
  expect(l.nodes.filter((n) => n.kind === "lane")).toHaveLength(CAPS.lanes);
  expect(at(l, "more:lanes").more).toBe(2);
  expect(l.nodes.filter((n) => n.kind === "card" && n.lane === "l1")).toHaveLength(CAPS.laneCards);
  expect(at(l, "more:lane:l1").more).toBe(18);
  expect(l.nodes.filter((n) => n.kind === "incoming")).toHaveLength(CAPS.incoming);
  expect(at(l, "more:incoming").more).toBe(15);
  expect(l.nodes.filter((n) => n.kind === "value")).toHaveLength(CAPS.values);
  expect(l.nodes.filter((n) => n.kind === "newlane")).toHaveLength(1);
});

test("opening something moves only its own subtree", () => {
  const m = model();
  const closed = where(layoutOrbit(m, view()));
  const laneOpen = layoutOrbit(m, view({ openLanes: new Set(["l2"]) }));
  for (const [k, p] of closed) expect([k, where(laneOpen).get(k)]).toEqual([k, p]);
  const cardOpen = layoutOrbit(m, view({ openLanes: new Set(["l2"]), openCards: new Set(["c2x3"]) }));
  const before = where(laneOpen);
  for (const [k, p] of before) expect([k, where(cardOpen).get(k)]).toEqual([k, p]);
  expect(cardOpen.nodes.filter((n) => n.kind === "value").every((n) => n.parent === "c2x3")).toBe(true);
  // another lane opening beside it leaves the first lane's cards where they were
  const both = where(layoutOrbit(m, view({ openLanes: new Set(["l2", "l5"]), openCards: new Set(["c2x3"]) })));
  for (const [k, p] of where(cardOpen)) expect([k, both.get(k)]).toEqual([k, p]);
});

test("a card kept into a lane moves only that lane's fan, and a new card in Incoming takes the top slot while the rest move down one", () => {
  const m = model({ incoming: 3 });
  const v = view({ openLanes: new Set(["l1", "l3"]) });
  const before = layoutOrbit(m, v);
  // Incoming: a new card arrives at the front
  const m2 = { ...m, incoming: ["i0", ...m.incoming], cards: new Map(m.cards).set("i0", card("i0", { place: "incoming" })) };
  const after = layoutOrbit(m2, v);
  const slot = (l: OrbitLayout, k: string): string => `${at(l, k).x},${at(l, k).y}`;
  expect(slot(after, "i0")).toBe(slot(before, "i1"));
  expect(slot(after, "i1")).toBe(slot(before, "i2"));
  expect(slot(after, "i2")).toBe(slot(before, "i3"));
  // nothing outside Incoming moved
  for (const n of before.nodes.filter((x) => x.kind !== "incoming")) expect([n.key, slot(after, n.key)]).toEqual([n.key, slot(before, n.key)]);
  // a card kept into lane 3 re-spreads lane 3's fan and leaves lane 1's alone
  const m3 = { ...m, lanes: m.lanes.map((x) => (x.id === "l3" ? { ...x, cards: [...x.cards, "i1"] } : x)), incoming: m.incoming.filter((x) => x !== "i1") };
  const kept = layoutOrbit(m3, v);
  for (const n of before.nodes.filter((x) => x.lane === "l1" || x.key === "hub")) expect([n.key, slot(kept, n.key)]).toEqual([n.key, slot(before, n.key)]);
});

test("a card made by a pivot keeps a line to the value or card it came from", () => {
  const m = model({ lanes: 2, perLane: 3, incoming: 2 });
  m.cards.set("i1", card("i1", { place: "incoming", values: [{ key: "domain|a.example.org", type: "domain", value: "a.example.org", known: false }] }));
  const from = m.cards.get("c1x1")!.values[0]!;
  m.links = [{ card: "i1", from: from.key }];
  m.holders = new Map([[from.key, ["c1x1", "c1x2", "c1x3"]]]);
  // the lane is closed: the line goes to the first card that holds the value, once its lane is open
  expect(layoutOrbit(m, view()).edges.filter((e) => e.link)).toEqual([]);
  const toCard = layoutOrbit(m, view({ openLanes: new Set(["l1"]) })).edges.filter((e) => e.link);
  expect(toCard).toEqual([{ key: "link:i1>c1x1", from: "i1", to: "c1x1", link: true, dashed: true }]);
  // the card is open: it goes to the value itself
  const toValue = layoutOrbit(m, view({ openLanes: new Set(["l1"]), openCards: new Set(["c1x1"]) })).edges.filter((e) => e.link);
  expect(toValue.map((e) => e.to)).toEqual(["c1x1:0"]);
});

test("a proposal is drawn dashed in the agent's tone and joined to the hub", () => {
  const m = { ...model(), proposals: [{ id: "p1", title: "Add hypothesis H5: an old client retrying", kind: "narrative" as const, by: "agent", why: "w" }] };
  const l = layoutOrbit(m, view());
  expect(at(l, "p1")).toMatchObject({ kind: "prop", tone: "agent", dashed: true });
  expect(l.edges.find((e) => e.to === "p1")).toMatchObject({ from: "hub", dashed: true });
});

test("everything at rest lies inside the page's home view", () => {
  const l = layoutOrbit(model({ incoming: 10 }), view());
  for (const n of l.nodes) {
    expect(n.x - n.r).toBeGreaterThanOrEqual(HOME_BOX.x);
    expect(n.x + n.r).toBeLessThanOrEqual(HOME_BOX.x + HOME_BOX.w);
    expect(n.y - n.r).toBeGreaterThanOrEqual(HOME_BOX.y);
    expect(n.y + n.r).toBeLessThanOrEqual(HOME_BOX.y + HOME_BOX.h);
  }
  expect(RADII.card).toBeLessThan(RADII.incoming);
});

test("a case with no lanes, no run and nothing incoming still has a hub and a New lane", () => {
  const m = { ...model({ lanes: 0, incoming: 0, stages: 0 }), current: null };
  const l = layoutOrbit(m, view());
  expect(l.nodes.map((n) => n.kind).sort()).toEqual(["hub", "newlane"]);
  expect(l.arcs).toEqual([]);
});

test("the camera: fit shows the whole box, centred; zoom keeps the point under the pointer still; pan moves it", () => {
  const box = { x: 0, y: 0, w: 2040, h: 1680 };
  const fit = camFit(box);
  expect(fit.k).toBe(0.5);
  expect([fit.k * 1020 + fit.tx, fit.k * 840 + fit.ty]).toEqual([HOME_BOX.x + HOME_BOX.w / 2, HOME_BOX.y + HOME_BOX.h / 2]);
  const at = { x: 400, y: 300 };
  const z = camZoom(WHOLE, at, 2);
  expect(z.k).toBe(2);
  expect([z.k * at.x + z.tx, z.k * at.y + z.ty]).toEqual([at.x, at.y]);
  expect(camZoom(z, at, 100).k).toBe(ZOOM.max);
  expect(camZoom(z, at, 0.0001).k).toBe(ZOOM.min);
  expect(camPan(WHOLE, 10, -5)).toEqual({ k: 1, tx: 10, ty: -5 });
  expect(camCentre(300, 200, 2)).toEqual({ k: 2, tx: HOME_BOX.x + HOME_BOX.w / 2 - 600, ty: HOME_BOX.y + HOME_BOX.h / 2 - 400 });
});

// ---------- lane sets: an empty set lane is a dimmed slot; a left-out set lane is a slot of its own ----------
const withSet = (m: OrbitModel, ids: string[]): OrbitModel => ({ ...m, lanes: m.lanes.map((l) => (ids.includes(l.id) ? { ...l, set: "Phishing", cards: [], hyps: [] } : l)) });

test("a set lane with no card and no hypothesis is drawn as a small dimmed slot; a lane that did not come from a set is not", () => {
  const m = withSet(model({ lanes: 4, perLane: 0 }), ["l1", "l2"]);
  const l = layoutOrbit(m, view());
  expect(at(l, "l1")).toMatchObject({ slot: true, r: RADII.slot, tone: "muted", dashed: true });
  expect(RADII.slot).toBeLessThan(RADII.lane);
  expect(at(l, "l1").name).toContain("from Phishing set");
  // l3 and l4 carry hypotheses and no set: drawn in full
  expect(at(l, "l3")).toMatchObject({ slot: false, r: RADII.lane });
});

test("keeping a card into a set lane, or opening it, draws it in full", () => {
  const empty = withSet(model({ lanes: 3, perLane: 0 }), ["l1"]);
  expect(at(layoutOrbit(empty, view()), "l1").slot).toBe(true);
  expect(at(layoutOrbit(empty, view({ openLanes: new Set(["l1"]) })), "l1")).toMatchObject({ slot: false, r: RADII.lane });
  const kept = { ...empty, cards: new Map(empty.cards).set("k1", card("k1", { lane: "l1" })), lanes: empty.lanes.map((x) => (x.id === "l1" ? { ...x, cards: ["k1"] } : x)) };
  expect(at(layoutOrbit(kept, view()), "l1")).toMatchObject({ slot: false, r: RADII.lane });
  // a set lane with a hypothesis is not empty either
  const hyped = { ...empty, lanes: empty.lanes.map((x) => (x.id === "l1" ? { ...x, hyps: [hyp(1)] } : x)) };
  expect(at(layoutOrbit(hyped, view()), "l1").slot).toBe(false);
});

test("a left-out set lane is a dimmed slot of its own, not a lane, and the labels still do not overlap", () => {
  const m: OrbitModel = { ...withSet(model({ lanes: 4, perLane: 3 }), ["l1"]), leftOut: [
    { key: "leftout:payload", lane: "payload", title: "Payload", why: "No attachment came with the message.", set: "Phishing" },
    { key: "leftout:impact", lane: "impact", title: "Impact", why: "Nothing was clicked.", set: "Phishing" },
  ] };
  const l = layoutOrbit(m, view({ openLanes: new Set(["l2"]) }));
  expect(l.nodes.filter((n) => n.kind === "leftout").map((n) => n.key)).toEqual(["leftout:payload", "leftout:impact"]);
  expect(l.nodes.filter((n) => n.kind === "lane")).toHaveLength(4);
  expect(at(l, "leftout:payload")).toMatchObject({ slot: true, tone: "muted", dashed: true });
  const boxes = labels(l);
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(hit(boxes[i]!, boxes[j]!)).toBe(false);
  expect(l.dropped).toEqual([]);
});
