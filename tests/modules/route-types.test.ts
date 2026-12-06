// PATH 0.16: a route may pass through, or end on, a column beside a pivot's `to`, and the finder may stop at its step cap. What the workbench
// shows a person or a model says what each hop hands on, claims no proven negative for such a column, and says when the search stopped.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execTool, parseCall } from "../../src/agents/tools";
import type { Plan } from "../../src/core/types";
import { loadConfig } from "../../src/modules/config";
import { Observables } from "../../src/modules/observables";
import type { Registry } from "../../src/modules/registry";
import { loadRegistry } from "../../src/modules/registry-record";
import { handedOn, searchStopped } from "../../src/modules/route-types";
import { cheapestSeeker, DEFAULT_LIMITS } from "../../src/modules/seeker";
import { buildPlan } from "../../src/pipeline/plans";
import { routesFor } from "../../src/server/seek";
import { fixture, WINDOW } from "../helpers/tools-fixture";

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "route-types-")); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

const type = (id: string): string => `  - { id: ${id}, title: ${id}, pattern: '^${id}-[0-9]{1,4}$' }\n`;
const pivot = (id: string, from: string, to: string, more = ""): string =>
  `  - { id: ${id}, from: ${from}, to: ${to}, source: s, query: "select ${to} from t where ${from} = {value}", empty_means: proven-negative, needs_window: false, yields: { ${to}: ${to}${more} } }\n`;
function load(types: string[], pivots: string[]): Registry {
  const root = join(dir, "root");
  mkdirSync(join(root, "data"), { recursive: true });
  writeFileSync(join(root, "data", "t.csv"), "x\n1\n");
  writeFileSync(join(root, "s.yaml"), `kind: source\nid: s\ntitle: S\nconnector: files\nlocation: data\nmarking: "TLP:GREEN"\nwhere: machine\nconfirmed: true\ntables:\n  - { name: t, file: t.csv, format: csv, time_column: null, columns: [{ name: x, type: null }] }\n`);
  writeFileSync(join(root, "types.yaml"), `kind: types\ntypes:\n${types.map(type).join("")}`);
  writeFileSync(join(root, "pivots.yaml"), `kind: pivots\npivots:\n${pivots.join("")}`);
  const registry = loadRegistry([{ path: root, trusted: true, credentials: [] }]);
  expect(registry.problems.map((p) => p.error)).toEqual([]);
  return registry;
}
/** a -> b, with c beside it; c -> d. */
const beside = (): Registry => load(["a", "b", "c", "d"], [pivot("one", "a", "b", ", c: c"), pivot("two", "c", "d")]);
const deps = (registry: Registry) => ({ registry, seeker: cheapestSeeker(registry), config: loadConfig({ env: {}, home: dir, repoRoot: dir }), runner: { registry, observables: new Observables(registry.types()) } as never });
/** Thirty ways from a back to a, and one on to z: more paths than the finder's step cap walks. */
const wide = (): Registry => load(["a", "z"], [...Array.from({ length: 30 }, (_, i) => pivot(`loop${i}`, "a", "a")), pivot("last", "a", "z")]);

test("a hop says the type the next hop starts from, or the one asked for; on a column beside its own `to` an empty answer is only not seen", () => {
  const registry = beside();
  const through = cheapestSeeker(registry).routes(["a"], "d", DEFAULT_LIMITS)[0]!;
  expect(through.hops.map((h) => h.pivot)).toEqual(["one", "two"]);
  expect(handedOn(through.hops, "d").map((h) => [h.pivot, h.to, h.empty_means])).toEqual([["one", "c", "not-seen"], ["two", "d", "proven-negative"]]);
  const ending = cheapestSeeker(registry).routes(["a"], "c", DEFAULT_LIMITS)[0]!;
  expect(handedOn(ending.hops, "c").map((h) => [h.to, h.empty_means])).toEqual([["c", "not-seen"]]);
  const direct = cheapestSeeker(registry).routes(["a"], "b", DEFAULT_LIMITS)[0]!;
  expect(handedOn(direct.hops, "b")).toEqual(direct.hops);
});

test("a plan through a column beside a pivot's `to` is built, each step saying what it hands the next", () => {
  const registry = beside();
  const built = buildPlan("plan-1", { goal: "g", subgoals: [{ title: "T", question: "Q", have: [{ type: "a", value: "a-1" }], want: "d", route: ["one", "two"] }] },
    deps(registry), { window: WINDOW, limits: DEFAULT_LIMITS }, null) as Plan & { errors?: string[] };
  expect(built.errors).toBeUndefined();
  expect(built.steps.map((s) => [s.pivot, s.from.type, s.to, s.empty_means])).toEqual([["one", "a", "c", "not-seen"], ["two", "c", "d", "proven-negative"]]);
  const ends = buildPlan("plan-1", { goal: "g", subgoals: [{ title: "T", question: "Q", have: [{ type: "a", value: "a-1" }], want: "c", route: ["one"] }] },
    deps(registry), { window: WINDOW, limits: DEFAULT_LIMITS }, null) as Plan & { errors?: string[] };
  expect(ends.errors).toBeUndefined();
  expect(ends.steps.map((s) => [s.to, s.empty_means])).toEqual([["c", "not-seen"]]);
});

test("the person and the model are told what a hop hands on, and when the search stopped early", async () => {
  const registry = beside();
  expect(searchStopped(registry, ["a"], "d", DEFAULT_LIMITS)).toBe(false);
  const seen = routesFor(deps(registry) as never, new URLSearchParams("have=a&want=d"));
  expect(seen).toMatchObject({ stopped_early: false, routes: [{ hops: [{ to: "c", empty_means: "not-seen" }, { to: "d" }] }] });
  const big = wide();
  expect(searchStopped(big, ["a"], "z", DEFAULT_LIMITS)).toBe(true);
  expect(routesFor(deps(big) as never, new URLSearchParams("have=a&want=z"))).toMatchObject({ stopped_early: true });

  const f = fixture(false);
  try {
    for (const [reg, want, stopped] of [[registry, "d", false], [big, "z", true]] as const) {
      const ctx = { ...f.ctx, seeker: cheapestSeeker(reg), deps: { ...f.ctx.deps, registry: reg } };
      const r = await execTool(ctx, parseCall(["find_routes"], "find_routes", JSON.stringify({ why: "w", have: [{ type: "a", value: "a-1" }], want })));
      const view = r.view as { routes: { hops: { to: string }[] }[]; caveats?: string[] };
      expect(view.caveats).toEqual(stopped ? ["search stopped early: some routes may be missing"] : undefined);
      if (!stopped) expect(view.routes[0]!.hops.map((h) => h.to)).toEqual(["c", "d"]);
    }
  } finally { f.close(); }
});
