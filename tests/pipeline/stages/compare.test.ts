import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import type { Json } from "../../../src/core/canonical";
import { canonical } from "../../../src/core/canonical";
import { compareRows } from "../../../src/core/compare";
import type { CompareInputs } from "../../../src/core/compare";
import type { Card, Entry } from "../../../src/core/types";
import { COMPARE_COLUMNS, compareRowsOf, itemRow } from "../../../src/pipeline/stages/compare";
import { CARD_PREVIEW_ROWS } from "../../../src/modules/runner";
import { GAP, healthPipeline, HOLE, makeRoot, ofType, person, rig, WINDOW } from "./rig";
import type { Rig } from "./rig";

let root: ReturnType<typeof makeRoot>;
const open: Rig[] = [];
beforeAll(() => { root = makeRoot(); });
afterAll(() => root.close());
afterEach(() => {
  for (const r of open.splice(0)) {
    try { expect(r.s.state.skipped).toEqual([]); } finally { r.close(); }
  }
});
const make = (over: Parameters<typeof rig>[1] = {}): Rig => { const r = rig(root.root, over); open.push(r); return r; };

/** Starts the run, accepts the plan as given, and drives it to its end. */
async function run(r: Rig, accept: { steps?: string[]; budgets?: Record<string, number> }) {
  r.engine.start(person);
  await r.engine.advance();
  r.engine.acceptPlan({ actor: person, ...accept });
  return r.engine.advance();
}
const compareCards = (r: Rig): Card[] => ofType(r.s, "card.created").map((e) => e.payload.card).filter((c) => c.derived !== undefined);
const inputsOf = (r: Rig, c: Card): CompareInputs => JSON.parse(r.s.blobs.text(c.derived!.inputs.blob)) as CompareInputs;
const cell = (c: Card, row: Json[], col: string): Json => row[c.columns.indexOf(col)]!;

test("compare reads the full result blobs, records its inputs, and writes one system card whose rows are compareRows over them", async () => {
  const r = make();
  const sum = await run(r, { budgets: { s1: 1000 } });
  expect(sum).toMatchObject({ status: "finished", outcome: "completed" });
  const cards = compareCards(r);
  expect(cards).toHaveLength(1);
  const c = cards[0]!;
  expect(c).toMatchObject({ kind: "result", made_by: "system", query: null, source: null, step: null, subgoal: null });
  expect(c.columns).toEqual([...COMPARE_COLUMNS]);
  expect(c.columns).toEqual(["entity", "cause", "check", "expected", "observed", "verdict", "basis", "from", "to", "amount", "unit", "cites"]);
  // the two profile cards it read, and the inputs blob it names
  const s1 = r.s.state.plan.steps.s1!.cards[0]!, s2 = r.s.state.plan.steps.s2!.cards[0]!;
  expect(c.derived!.by).toBe("compare");
  expect(c.derived!.from).toEqual([s1, s2].sort());
  const inputs = inputsOf(r, c);
  expect(inputs.format).toBe(1);
  expect(inputs.window).toEqual({ from: WINDOW.from!, to: WINDOW.to! });
  expect(inputs.rules.map((x) => x.entity)).toEqual(["proxy", "wifi"]);
  expect(inputs.results.map((x) => [x.step, x.pivot, x.card])).toEqual([["s1", "proxy_profile_hourly", s1], ["s2", "wifi_profile_hourly", s2]]);
  for (const x of inputs.results) expect(x.blob).toBe(Object.values(r.s.state.queries).find((q) => q.card === x.card)!.result!.blob);
  // the profile cards show a preview; the hole is past it, so only the stored result has it
  const proxyCard = r.s.state.cards[s1]!;
  expect(proxyCard.row_count).toBe(66);
  expect(proxyCard.rows.length).toBe(CARD_PREVIEW_ROWS);
  // recomputed from what the case recorded: the same rows
  const again = compareRows(inputs, compareRowsOf(r.s, r.deps.registry));
  expect(c.rows).toEqual(again.items.map(itemRow));
  expect(c.row_count).toBe(again.items.length);
  const proxy = c.rows.filter((row) => cell(c, row, "entity") === "proxy");
  expect(proxy.map((row) => [cell(c, row, "verdict"), cell(c, row, "cause"), cell(c, row, "from"), cell(c, row, "to"), cell(c, row, "amount"), cell(c, row, "unit"), cell(c, row, "cites")]))
    .toEqual([["deviate", "gap", HOLE.from, HOLE.to, 6, "hours", s1]]);
  const wifi = c.rows.filter((row) => cell(c, row, "entity") === "wifi");
  expect(wifi.map((row) => [cell(c, row, "verdict"), cell(c, row, "basis")])).toEqual([["conform", "measured"]]);
  // the stage's output is the items and the coverage
  const fin = ofType(r.s, "stage.finished").find((e) => e.payload.stage === "compare")!;
  expect(fin.payload.outcome).toBe("pass");
  expect(JSON.parse(r.s.blobs.text(fin.payload.output!.blob))).toEqual({ items: again.items, coverage: { checked: 2, in_scope: 2 } } as unknown as Json);
});

test("the compare card is marked the strictest of the cards it read", async () => {
  const both = make();
  await run(both, { budgets: { s1: 1000 } });
  expect(compareCards(both)[0]!.marking).toBe("TLP:AMBER");
  const free = make();
  await run(free, { steps: ["s2"] });
  expect(compareCards(free)[0]!.marking).toBe("TLP:GREEN");
});

test("a person accepts only the free step, or the costly one with no budget: the unpaid source is unknown, cause other, not measured", async () => {
  for (const accept of [{ steps: ["s2"] }, { steps: ["s1", "s2"] }]) {
    const r = make();
    const sum = await run(r, accept);
    expect(sum).toMatchObject({ status: "finished", outcome: "completed" });
    expect(ofType(r.s, "query.issued").filter((e) => e.payload.purpose === "result").map((e) => e.payload.step)).toEqual(["s2"]);
    const c = compareCards(r)[0]!;
    const proxy = c.rows.filter((row) => cell(c, row, "entity") === "proxy");
    expect(proxy.map((row) => [cell(c, row, "verdict"), cell(c, row, "cause"), cell(c, row, "observed"), cell(c, row, "basis")])).toEqual([["unknown", "other", "not measured", "measured"]]);
    expect(inputsOf(r, c).results.map((x) => x.pivot)).toEqual(["wifi_profile_hourly"]);
    const fin = ofType(r.s, "stage.finished").find((e) => e.payload.stage === "compare")!;
    expect((JSON.parse(r.s.blobs.text(fin.payload.output!.blob)) as { coverage: Json }).coverage).toEqual({ checked: 1, in_scope: 2 });
  }
});

test("declared notes with a kind, of the profiled sources, become declared items recorded in the inputs; others are left out", async () => {
  const note = { id: "proxy-gap", text: "The proxy lost six hours.", from: HOLE.from, to: HOLE.to, kind: "gap", amount: 6, unit: "hours" };
  const plain = { id: "proxy-plain", text: "Kept for 30 days.", from: null, to: null };
  const r = make({ notes: { proxy: [note, plain], assets: [{ ...note, id: "assets-gap" }] } });
  await run(r, { budgets: { s1: 1000 } });
  const c = compareCards(r)[0]!;
  const inputs = inputsOf(r, c);
  expect(inputs.declared).toEqual([{ source: "proxy", note }] as unknown as CompareInputs["declared"]);
  const declared = c.rows.filter((row) => cell(c, row, "basis") === "declared");
  expect(declared.map((row) => [cell(c, row, "entity"), cell(c, row, "cause"), cell(c, row, "verdict"), cell(c, row, "from"), cell(c, row, "amount")])).toEqual([["proxy", "gap", "deviate", HOLE.from, 6]]);
  expect(c.rows).toEqual(compareRows(inputs, compareRowsOf(r.s, r.deps.registry)).items.map(itemRow));
});

test("a replay of the same records writes the same entries: the plan, the queries' results, the inputs blob and the compare card", async () => {
  const strip = (e: Entry): Json => {
    const { ts: _ts, hash: _hash, prev_hash: _prev, ...rest } = e as unknown as Record<string, Json>;
    return rest as Json;
  };
  const shape = async (): Promise<Json[]> => {
    const r = make();
    await run(r, { budgets: { s1: 1000 } });
    return r.s.entries().map(strip);
  };
  const a = await shape();
  const b = await shape();
  const differing = a.map((x, i) => [i, x, b[i]] as const).filter(([, x, y]) => canonical(x) !== canonical(y ?? null));
  // only how long a query took may differ between two runs; every other field of every entry is the same
  const timing = (x: Json): Json => {
    const o = x as Record<string, Json>;
    if (o.type !== "query.result") return x;
    const { duration_ms: _d, elapsed_ms: _e, ...payload } = o.payload as Record<string, Json>;
    return { ...o, payload } as Json;
  };
  expect(differing.filter(([, x, y]) => canonical(timing(x)) !== canonical(timing(y ?? null)))).toEqual([]);
  expect(a.length).toBe(b.length);
  expect(a.some((x) => (x as { type: string }).type === "card.created" && ((x as unknown as { payload: { card: Card } }).payload.card.derived !== undefined))).toBe(true);
});

describe("a profile pivot whose `limit 60` cuts the hourly rows of the 72-hour window", () => {
  let cutRoot: ReturnType<typeof makeRoot>;
  beforeAll(() => { cutRoot = makeRoot({ limit: 60 }); });
  afterAll(() => cutRoot.close());
  const makeCut = (over: Parameters<typeof rig>[1] = {}): Rig => { const r = rig(cutRoot.root, over); open.push(r); return r; };
  const twoHourly = (entity: string) => ({ ...GAP(entity), bucket_ms: 7_200_000 });

  test("a result as many rows as its row limit is recorded with the limit, and its rules are unknown saying why, never a gap past the cut", async () => {
    // rules over 2-hour buckets pass the plan's check (36 buckets), but the pivot gives a row an hour, so its 60 rows are cut
    const r = makeCut({ pipeline: healthPipeline(cutRoot.root, { compare: { compare: { rules: [twoHourly("proxy"), twoHourly("wifi")], declared: true } as Json } }) });
    const sum = await run(r, { budgets: { s1: 1000 } });
    expect(sum).toMatchObject({ status: "finished", outcome: "completed" });
    const c = compareCards(r)[0]!;
    expect(inputsOf(r, c).results.map((x) => [x.pivot, x.limit, x.partial])).toEqual([["proxy_profile_hourly", 60, undefined], ["wifi_profile_hourly", 60, undefined]]);
    expect(c.rows.map((row) => [cell(c, row, "entity"), cell(c, row, "verdict"), cell(c, row, "cause"), cell(c, row, "observed")])).toEqual([
      ["proxy", "unknown", "other", "not measured: the result holds 60 rows, its row limit, so rows past it may be cut"],
      ["wifi", "unknown", "other", "not measured: the result holds 60 rows, its row limit, so rows past it may be cut"],
    ]);
    expect(c.rows).toEqual(compareRows(inputsOf(r, c), compareRowsOf(r.s, r.deps.registry)).items.map(itemRow));
  });

  test("with hourly rules the profile stage refuses the plan: the window is longer than the pivot's row limit covers at its bucket", async () => {
    const r = makeCut();
    r.engine.start(person);
    const sum = await r.engine.advance();
    expect(sum.status).toBe("paused");
    expect(sum.pause_reason).toBe("Profile: the window is 72 buckets of 1 hour for proxy_profile_hourly, more than the 60 rows its row limit returns; profile a window of at most 60 hours");
    expect(ofType(r.s, "plan.proposed")).toEqual([]);
  });
});
