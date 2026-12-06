// `bun run synth route-score` (slice 22, the person's): how well the queue's cases were routed, and how well the handoff edges they made match the edges the build says they should have made. It reads the
// org build's routing truth (through src/synth/org-truth.ts, a person's command only) and the setup's cases (public ledger facts: a case's route, the handoffs it made and the sub-loops it started), prints the
// counts and writes <setup>/score-routing.json. It writes no ledger entry, and no loop, trigger or stage reads the sheet. Routing accuracy is the route and the unit both right; edge precision and recall are
// per kind and in total. An edge is ledger structure, not a product part, so none of this is a part of a known answer. A mismatch between the edges PATH expects and the edges the setup's loops can make at
// all is a field of the sheet (`unmakeable`), never hidden. At most 1000 items.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { roundDiv } from "../core/parts";
import { answerScale } from "../pipeline/improve/answers";
import { queueCaseOf, queuedBy } from "../server/queue";
import { readOrg } from "./org-truth";
import type { RoutingItem } from "./org-truth";
import { SynthRefused } from "./setup";
import type { SynthContext } from "./setup";
import { withWorkbench } from "./workbench";

export const ROUTE_ITEMS_MAX = 1000;
export const SCORE_ROUTING_FILE = "score-routing.json";

/** What a setup's case can make of each abstract edge PATH expects, in one table: the CASE handoff edge, the loop it names (null: any), and for a unit's owner the seat the request is asked of. */
export const EDGE_MAP: Readonly<Record<string, { edge: "request" | "spawn" | "child"; loop?: string | null; seat?: "owner" }>> = {
  "request/unit-owner": { edge: "request", seat: "owner" },
  "request/detection-engineering": { edge: "request", loop: "detection-engineering" },
  "request/requester": { edge: "request", loop: "requester-hold" },
  "spawn/incident": { edge: "request", loop: "incident-response" },
  "spawn/insider-inquiry": { edge: "spawn", loop: "insider-inquiry" },
  "child/affected-entity": { edge: "child", loop: null },
  "child/canonical-case": { edge: "child", loop: "merge" },
};

/** An edge a case made, as the ledger says it: the handoff's edge (or `child` for a started sub-loop), the loop it names, the first seat of its rule. */
export interface ActualEdge { edge: string; loop: string | null; seat: string | null }
export interface ActualCase { case: string; route: string | null; unit: string | null; edges: ActualEdge[] }

/** The unit each seat kind of a unit's owner stands for: the org's `owner-<unit>` seats, the first kind each acts as but requester. */
export function ownerUnitsOf(org: { seats: readonly { id: string; acts_as: readonly string[] }[] }): Map<string, string> {
  const out = new Map<string, string>();
  for (const seat of org.seats) {
    const kind = seat.acts_as.find((k) => k !== "requester");
    if (seat.id.startsWith("owner-") && kind !== undefined && !out.has(kind)) out.set(kind, seat.id.slice("owner-".length));
  }
  return out;
}
/** A seat kind a ledger names, as the seat PATH's table speaks of (`owner-<unit>`) when it is a unit owner's; any other seat as it was. */
export function ownerSeatLabel(seat: string | null, owners: ReadonlyMap<string, string>): string | null {
  const unit = seat === null ? undefined : owners.get(seat);
  return unit === undefined ? seat : `owner-${unit}`;
}

const TABLE = Object.entries(EDGE_MAP);
/** The abstract edge a made edge is: a unit owner's seat first, then an edge that names its loop, then one that names none; `other/<edge>/<loop>` when no row of the table is it. */
export function pathEdgeOf(a: ActualEdge): string {
  const byOwner = TABLE.find(([, m]) => m.seat === "owner" && a.edge === m.edge && a.seat !== null && a.seat.startsWith("owner-"));
  if (byOwner !== undefined) return byOwner[0];
  const byLoop = TABLE.find(([, m]) => m.seat === undefined && m.loop !== null && m.loop !== undefined && a.edge === m.edge && a.loop === m.loop);
  if (byLoop !== undefined) return byLoop[0];
  const any = TABLE.find(([, m]) => m.seat === undefined && m.loop === null && a.edge === m.edge);
  return any !== undefined ? any[0] : `other/${a.edge}/${a.loop ?? "none"}`;
}

/** The abstract edges a setup's loops can make at all, from what they declare: a handoff (its edge, loop and whether its seat comes from the unit's owner) or a sub-loop stage (a child). */
export function makeableKeys(declared: readonly { edge: string; loop: string | null; seats_from: string | null }[]): Set<string> {
  const out = new Set<string>();
  for (const [key, m] of TABLE) {
    const found = declared.some((h) => h.edge === m.edge && (m.seat === "owner" ? h.seats_from === "owner" || h.seats_from === "unit" : m.loop === null || m.loop === undefined || h.loop === m.loop));
    if (found) out.add(key);
  }
  return out;
}

const permille = (num: number, den: number): number | null => (den === 0 ? null : roundDiv(1000 * num, den));
interface Count { tp: number; fp: number; fn: number; precision: number | null; recall: number | null }
const count = (tp: number, fp: number, fn: number): Count => ({ tp, fp, fn, precision: permille(tp, tp + fp), recall: permille(tp, tp + fn) });
const tally = (xs: string[]): Map<string, number> => { const m = new Map<string, number>(); for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1); return m; };
const kindOf = (key: string): string => key.slice(0, key.indexOf("/"));

export interface RoutingSheet {
  format: 1; items: number; missed: number; unrouted: number;
  routing: { right: number; of: number; accuracy: number | null };
  route_right: number; unit_right: number;
  edges: { total: Count; by_kind: Record<string, Count> };
  unmakeable: string[];
  per_item: { item: string; case: string | null; expected: { route: string; unit: string | null; edges: string[] }; actual: { route: string | null; unit: string | null; edges: string[] }; route_right: boolean; unit_right: boolean; tp: number; fp: number; fn: number }[];
}

/** The sheet for the expected items against the cases made; `makeable` is what the setup's loops can make (makeableKeys). Throws a RangeError over 1000 items. */
export function scoreRouting(expected: readonly RoutingItem[], actual: ReadonlyMap<string, ActualCase>, makeable: ReadonlySet<string>): RoutingSheet {
  if (expected.length > ROUTE_ITEMS_MAX) throw new RangeError(`route-score reads at most ${ROUTE_ITEMS_MAX} items; this setup has ${expected.length}`);
  const kinds = new Map<string, { tp: number; fp: number; fn: number }>();
  const bump = (k: string, f: "tp" | "fp" | "fn", n: number): void => { const c = kinds.get(kindOf(k)) ?? { tp: 0, fp: 0, fn: 0 }; c[f] += n; kinds.set(kindOf(k), c); };
  const unmakeable = new Set<string>();
  let route_right = 0, unit_right = 0, right = 0, missed = 0, unrouted = 0, TP = 0, FP = 0, FN = 0;
  const per_item = expected.map((it) => {
    const want = it.edges.flatMap((e) => Array.from({ length: e.count ?? 1 }, () => `${e.kind}/${e.to}`));
    for (const w of want) if (!makeable.has(w)) unmakeable.add(w);
    const got = actual.get(it.item) ?? null;
    if (got === null) missed++;
    else if (got.route === null) unrouted++;
    const have = got === null ? [] : got.edges.map(pathEdgeOf);
    const w = tally(want), h = tally(have);
    let tp = 0, fp = 0, fn = 0;
    for (const k of new Set([...w.keys(), ...h.keys()])) {
      const a = w.get(k) ?? 0, b = h.get(k) ?? 0, m = Math.min(a, b);
      tp += m; fp += b - m; fn += a - m;
      bump(k, "tp", m); bump(k, "fp", b - m); bump(k, "fn", a - m);
    }
    TP += tp; FP += fp; FN += fn;
    const rr = got !== null && got.route === it.route, ur = got !== null && (got.unit ?? null) === (it.unit ?? null);
    if (rr) route_right++;
    if (ur) unit_right++;
    if (rr && ur) right++;
    return { item: it.item, case: got === null ? null : got.case, expected: { route: it.route, unit: it.unit ?? null, edges: want }, actual: { route: got === null ? null : got.route, unit: got === null ? null : got.unit, edges: have }, route_right: rr, unit_right: ur, tp, fp, fn };
  });
  return {
    format: 1, items: expected.length, missed, unrouted,
    routing: { right, of: expected.length, accuracy: permille(right, expected.length) }, route_right, unit_right,
    edges: { total: count(TP, FP, FN), by_kind: Object.fromEntries([...kinds.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, c]) => [k, count(c.tp, c.fp, c.fn)])) },
    unmakeable: [...unmakeable].sort(), per_item,
  };
}

/** What the setup's root loops declare: each handoff (edge, loop, whether its seat comes from the unit's owner) and each sub-loop stage as a child. */
function declaredEdges(dir: string): { edge: string; loop: string | null; seats_from: string | null }[] {
  const folder = join(dir, "root", "loops");
  const out: { edge: string; loop: string | null; seats_from: string | null }[] = [];
  for (const f of readdirSync(folder).filter((n) => n.endsWith(".yaml")).sort()) {
    let body: unknown = null;
    try { body = Bun.YAML.parse(readFileSync(join(folder, f), "utf8")); } catch { continue; }
    const o = (body ?? {}) as { handoffs?: { edge?: string; loop?: string; signers?: { seats_from?: string } }[]; stages?: unknown[] };
    for (const h of o.handoffs ?? []) if (typeof h.edge === "string") out.push({ edge: h.edge, loop: h.loop ?? null, seats_from: h.signers?.seats_from ?? null });
    for (const s of o.stages ?? []) { const x = s as { role?: string; loop?: string }; if (x !== null && typeof x === "object" && x.role === "subloop") out.push({ edge: "child", loop: x.loop ?? null, seats_from: null }); }
  }
  return out;
}

const pct = (x: number | null): string => (x === null ? "none" : `${x / 10}%`);

export async function synthRouteScore(ctx: SynthContext): Promise<number> {
  const { io, dir, setup } = ctx;
  if (setup.params.org !== true) throw new SynthRefused("route-score is for an org setup (built with --org); this one has no routing truth");
  const expected = readOrg(dir, "routing");
  if (expected.length > ROUTE_ITEMS_MAX) throw new SynthRefused(`route-score reads at most ${ROUTE_ITEMS_MAX} items; this setup has ${expected.length}`);
  return withWorkbench(ctx, "route-score", async (wb, _host, deps) => {
    const scale = answerScale(deps);
    const owners = deps.org?.org === undefined ? new Map<string, string>() : ownerUnitsOf(deps.org.org);
    const held = new Map<string, { a: ActualCase; seeded: boolean }>();
    for (const c of wb.listCases().sort((a, b) => Number(a.id.replace(/^\D+/, "")) - Number(b.id.replace(/^\D+/, "")))) {
      const session = wb.session(c.id);
      const made = queueCaseOf(session, c.created_ts, scale, queuedBy(deps.loops));
      if (made === null || made.row.item === null) continue;
      const item = made.row.item;
      // a case a person made is preferred to a seeded one; the first of its kind by case number
      // the case that has a route is preferred (a trigger makes a case for each item, which waits for a person; another may have been run), then a case a person made to a seeded one, then the first by number
      const prior = held.get(item);
      if (prior !== undefined && (prior.a.route !== null ? true : made.row.route === null && (!prior.seeded || made.row.seeded))) continue;
      const handoffs = Object.values(session.state.handoffs?.made ?? {});
      const edges: ActualEdge[] = [
        ...handoffs.map((m) => ({ edge: m.edge, loop: m.loop, seat: ownerSeatLabel(m.rule?.seats[0] ?? null, owners) })),
        ...Object.values(session.state.loop.children).map((k) => ({ edge: "child", loop: k.loop, seat: null })),
      ];
      const owner = edges.map((e) => e.seat ?? "").find((s) => s.startsWith("owner-"));
      // the unit is what the published note says (the analyst's statement from the org lookups), else the owner seat a request was made to
      const last = session.state.published.at(-1);
      const noted = last === undefined ? undefined : session.state.drafts.find((d) => d.hash === last.draft_hash)?.product.unit;
      held.set(item, { a: { case: c.id, route: made.row.route, unit: noted ?? (owner === undefined ? null : owner.slice("owner-".length)), edges }, seeded: made.row.seeded });
    }
    const actual = new Map([...held].map(([k, v]) => [k, v.a] as const));
    const sheet = scoreRouting(expected, actual, makeableKeys(declaredEdges(dir)));
    writeFileSync(join(dir, SCORE_ROUTING_FILE), `${JSON.stringify(sheet, null, 2)}\n`);
    io.log(`route-score: ${sheet.items} queue items, ${sheet.items - sheet.missed} with a case (${sheet.items - sheet.missed - sheet.unrouted} routed, ${sheet.unrouted} not yet), ${sheet.missed} with none`);
    io.log(`routing accuracy (route and unit both right): ${sheet.routing.right} of ${sheet.routing.of}, ${pct(sheet.routing.accuracy)}; route right ${sheet.route_right}, unit right ${sheet.unit_right}`);
    io.log(`edges: ${sheet.edges.total.tp} right, ${sheet.edges.total.fp} not expected, ${sheet.edges.total.fn} not made; precision ${pct(sheet.edges.total.precision)}, recall ${pct(sheet.edges.total.recall)}`);
    for (const [k, c] of Object.entries(sheet.edges.by_kind)) io.log(`  ${k}: ${c.tp} right, ${c.fp} not expected, ${c.fn} not made`);
    if (sheet.unmakeable.length > 0) io.log(`edges the truth expects that no loop of this setup can make: ${sheet.unmakeable.join(", ")}`);
    io.log(`wrote ${join(dir, SCORE_ROUTING_FILE)}`);
    return 0;
  });
}
