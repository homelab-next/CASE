// Pins taken before PATH v0.8.0 and the explorer: what a plan, a seeded ledger's plan payloads, /api/routes and verify say for a case with
// no explorer, byte for byte. Synthetic data only. Regenerate on purpose with WRITE_PLAN_GOLDENS=1 (never to make a failure pass).
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TINY_PARAMS } from "pivot/synth/params";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import type { Plan } from "../../src/core/types";
import { verifyCase } from "../../src/core/verify";
import { loadConfig } from "../../src/modules/config";
import { ConnectorPool } from "../../src/modules/connectors";
import { Observables } from "../../src/modules/observables";
import { loadRegistry } from "../../src/modules/registry-record";
import type { Registry } from "../../src/modules/registry";
import { Secrets } from "../../src/modules/secrets";
import { offeredSeeker } from "../../src/modules/route-types";
import { DEFAULT_LIMITS } from "../../src/modules/seeker";
import type { Pipeline } from "../../src/pipeline/manifests";
import { acceptPlan, buildPlan, proposeProfilePlan } from "../../src/pipeline/plans";
import type { PlanOutput } from "../../src/pipeline/plans";
import { routesFor } from "../../src/server/seek";
import { buildSetup } from "../../src/synth/build";
import { agent, fixture, person, START, WINDOW } from "../helpers/tools-fixture";

const DIR = join(import.meta.dir, "..", "fixtures", "plan-goldens");
const WRITE = process.env.WRITE_PLAN_GOLDENS === "1";
const sha = (v: Json): string => createHash("sha256").update(canonical(v)).digest("hex");
/** The golden file is the canonical JSON of the value, pretty-printed once; the comparison is on the canonical text of both sides. */
function pin(name: string, value: Json): void {
  const file = join(DIR, `${name}.json`);
  if (WRITE) writeFileSync(file, `${JSON.stringify(JSON.parse(canonical(value)), null, 2)}\n`);
  expect(canonical(JSON.parse(readFileSync(file, "utf8")) as Json)).toBe(canonical(value));
}

const frame = { window: WINDOW, limits: DEFAULT_LIMITS };
const pbFrame = { window: WINDOW, limits: { ...DEFAULT_LIMITS, allow_unconfirmed: true } };
const sampleOut: PlanOutput = {
  goal: "who is behind the address",
  subgoals: [
    { title: "Is it internal", question: "Which accounts use it?", have: [{ type: "address", value: START }], want: "account", route: ["address_to_asset", "asset_to_accounts"] },
    { title: "Reputation", question: "What is its reputation?", have: [{ type: "address", value: START }], want: "verdict", route: ["address_to_verdict"] },
  ],
};
const playbookOut: PlanOutput = {
  goal: "g", subgoals: [{ title: "Triage", question: "What is it?", have: [{ type: "address", value: START }], want: "asset", route: [], playbook: "address-triage" }],
};
const planOf = (p: Plan | { errors: string[] }): Json => {
  if ("errors" in p) throw new Error(p.errors.join("; "));
  return p as unknown as Json;
};
const asDeps = (registry: Registry) => {
  const observables = new Observables(registry.types());
  const pool = new ConnectorPool({ secrets: new Secrets({}, null), observables });
  const config = loadConfig({ env: {}, home: tmpdir(), repoRoot: tmpdir() });
  return { pool, deps: { registry, seeker: offeredSeeker(registry), config, runner: { registry, pool, observables } } };
};

test("the sample: a route plan and a playbook plan are byte-identical to the pins", () => {
  const f = fixture(false);
  try {
    const deps = { registry: f.sample.registry, seeker: f.sample.seeker, config: loadConfig({ env: {}, home: tmpdir(), repoRoot: tmpdir() }), runner: f.sample.deps };
    pin("sample-plans", {
      route: planOf(buildPlan("plan-1", sampleOut, deps, frame, null)),
      playbook: planOf(buildPlan("plan-1", playbookOut, deps, pbFrame, null)),
    });
  } finally { f.close(); }
});

test("the sample: /api/routes bodies are byte-identical to the pins", () => {
  const f = fixture(false);
  try {
    const deps = { seeker: f.sample.seeker, runner: f.sample.deps } as unknown as Parameters<typeof routesFor>[0];
    const q = (s: string) => new URLSearchParams(s);
    pin("sample-routes", {
      account: routesFor(deps, q("have=address&want=account")) as unknown as Json,
      verdict: routesFor(deps, q("have=address&want=verdict&unconfirmed=1")) as unknown as Json,
      capped: routesFor(deps, q("have=address&want=account&max_weight=0")) as unknown as Json,
      refused: routesFor(deps, q("have=nope&want=account")) as unknown as Json,
    });
  } finally { f.close(); }
});

test("a seeded case: the plan.proposed and plan.accepted payloads and its verify report are byte-identical to the pins", () => {
  const f = fixture(false);
  try {
    const stage = { id: "plan", title: "Plan", phase: null, runs: "agent" as const, gate: "plan" as const, reviews: false, model: null };
    const system = { kind: "system" as const, id: "engine" };
    f.s.commit((_st, ids) => [{ type: "run.started", actor: person, payload: { run: ids.next("run"), pipeline: "default", pipeline_hash: "h", stages: [stage] } }]);
    f.s.commit((st) => [{ type: "gate.waiting", actor: system, run: st.run.id, payload: { gate: "plan" } }]);
    const deps = { registry: f.sample.registry, seeker: f.sample.seeker, config: loadConfig({ env: {}, home: tmpdir(), repoRoot: tmpdir() }), runner: f.sample.deps };
    const freeOnly: PlanOutput = { goal: sampleOut.goal, subgoals: [sampleOut.subgoals[0]!] };
    f.s.commit((_st, ids) => [{ type: "plan.proposed", actor: agent, payload: { plan: planOf(buildPlan(ids.next("plan"), freeOnly, deps, frame, null)) as unknown as Plan } }]);
    acceptPlan(f.s, { actor: person }, { pipeline: { id: "default", hash: "h", stages: [] } as unknown as Pipeline, config: deps.config });
    const payloads = (type: string) => f.s.entries().filter((e) => e.type === type).map((e) => e.payload as unknown as Json);
    const report = verifyCase(f.s.dir);
    pin("seeded-ledger", {
      proposed: payloads("plan.proposed"), accepted: payloads("plan.accepted"),
      hashes: { proposed: payloads("plan.proposed").map(sha), accepted: payloads("plan.accepted").map(sha) },
      verify: { ok: report.ok, entries: report.entries, firstBad: report.firstBad, blobs: report.blobs as unknown as Json, published: report.published.ok },
    });
  } finally { f.close(); }
});

// ---------- the stack synthetic company ----------

let tmp: string;
let registry: Registry;
beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), "plan-goldens-"));
  mkdirSync(join(tmp, "home"));
  const built = buildSetup(join(tmp, "stack"), { params: { ...TINY_PARAMS, layout: "stack" }, model: "scripted" }, null);
  registry = loadRegistry([{ path: join(built.dir, "root"), trusted: true, credentials: [] }]);
});
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

test("the stack: a route plan, a profile plan and /api/routes are byte-identical to the pins", () => {
  expect(registry.problems).toEqual([]);
  const { pool, deps } = asDeps(registry);
  try {
    // the first (sorted) type an address reaches, and its cheapest route: nothing here is chosen by hand
    const wants = registry.types().map((t) => t.id).sort().filter((t) => t !== "address" && deps.seeker.routes(["address"], t, DEFAULT_LIMITS).length > 0);
    expect(wants.length).toBeGreaterThan(0);
    const want = wants[0]!;
    const route = deps.seeker.routes(["address"], want, DEFAULT_LIMITS)[0]!.hops.map((h) => h.pivot);
    const out: PlanOutput = { goal: "g", subgoals: [{ title: "T", question: "Q", have: [{ type: "address", value: START }], want, route }] };
    const routes = routesFor({ seeker: deps.seeker, runner: deps.runner } as unknown as Parameters<typeof routesFor>[0], new URLSearchParams(`have=address&want=${want}`));
    pin("stack-plans", {
      want, route,
      route_plan: planOf(buildPlan("plan-1", out, deps, frame, null)),
      profile: planOf(proposeProfilePlan("plan-1", { sources: "all" }, deps, { window: WINDOW }, null)),
      routes: routes as unknown as Json,
    });
  } finally { pool.closeAll(); }
});
