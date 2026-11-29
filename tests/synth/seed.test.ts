// `synth seed-tasks` on tiny --scripted synthetic setups built under a fresh temporary folder: each storyline a case of the seed loop, its gates
// passed by the person of the configuration, its known answer set from the ground truth. Synthetic only.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TINY_PARAMS } from "pivot/synth/params";
import { readGroundTruth } from "pivot/synth/truth";
import type { GroundTruth } from "pivot/synth/truth";
import { compose } from "../../src/cli/compose";
import { hostsFor } from "../../src/cli/improve";
import type { CaseSession } from "../../src/core/session";
import { strictest } from "../../src/core/types";
import type { Actor } from "../../src/core/types";
import { verifyCase, verifyCompare } from "../../src/core/verify";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import type { Config } from "../../src/modules/config";
import { answeredProducts } from "../../src/pipeline/improve/answers";
import { buildSetup } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { SEED_FINDING } from "../../src/synth/seed-script";
import { synthSeed } from "../../src/synth/seed";
import { setupOf, storyLabels } from "../../src/synth/setup";
import type { SynthContext } from "../../src/synth/setup";
import { readIndex } from "../../src/synth/tasks";
import { legacySetup } from "./legacy-setup";

let tmp: string;
let full: Built;
let broken: Built;
let truths: GroundTruth[];
let health: GroundTruth;
const BROKEN = "backup-job";

const configOf = (b: Built): Config => loadConfig({ path: b.config, env: {}, home: join(tmp, "home") });

function ctxOf(b: Built): { ctx: SynthContext; out: string[]; err: string[] } {
  const config = configOf(b);
  const { dir, setup } = setupOf(config);
  const out: string[] = [], err: string[] = [];
  return { ctx: { config, dir, setup, human: { kind: "human", id: config.user }, io: { log: (l) => out.push(l), error: (l) => err.push(l) } }, out, err };
}

let first: { code: number; out: string[]; err: string[] };

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), "synth-seed-"));
  mkdirSync(join(tmp, "home"));
  full = buildSetup(join(tmp, "full"), { params: TINY_PARAMS, model: "scripted" }, null);
  broken = buildSetup(join(tmp, "broken"), { params: TINY_PARAMS, model: "scripted" }, null);
  const dir = join(full.dir, "truth");
  truths = readdirSync(dir).filter((f) => f.endsWith(".json") && f !== "mess.json").sort().map((f) => readGroundTruth(readFileSync(join(dir, f)))!)
    // the storylines' truths; pivot v0.4.0's source-health truths are not seeded by synth-seed
    .filter((t) => t.kind !== "source-health");
  health = readGroundTruth(readFileSync(join(dir, "source-health-1.json")))!;
  // the broken setup's script has no planner turn for one storyline
  const question = truths.find((t) => t.storyline === BROKEN)!.task.question;
  const file = join(broken.dir, "root", "scripts", "synth-seed.yaml");
  const lines = readFileSync(file, "utf8").split("\n");
  const kept = lines.filter((l) => !(l.startsWith("  - ") && (JSON.parse(l.slice(4)) as { actor: string; when: string[] }).actor === "planner" && l.includes(JSON.stringify(question))));
  expect(kept.length).toBe(lines.length - 1);
  writeFileSync(file, kept.join("\n"));
  const c = ctxOf(full);
  first = { code: await synthSeed(c.ctx, { only: null, marking: "TLP:GREEN" }), out: c.out, err: c.err };
}, 120_000);
afterAll(() => {
  rmSync(tmp, { recursive: true, force: true });
});

const isHealth = (storyline: string): boolean => storyline.startsWith("source-health-");

/** Opens the setup's workbench, gives `fn` each case the seed made by storyline (the storylines' only, or with `all` the source-health ones too), and closes it. */
function withCases<T>(b: Built, fn: (cases: { storyline: string; session: CaseSession }[], wb: Workbench, config: Config) => T, all = false): T {
  const config = configOf(b);
  const wb = Workbench.open(config.data_dir, { store: config.cases.store, memory: config.memory.store, onError: () => {} });
  try {
    const index = readIndex(config).cases.filter((c) => c.made_by === "seed-tasks" && (all || !isHealth(c.storyline)));
    return fn(index.map((c) => ({ storyline: c.storyline, session: wb.session(c.case) })), wb, config);
  } finally {
    wb.close();
  }
}

/** Every regular file under a folder. */
function files(dir: string): string[] {
  const out: string[] = [];
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) out.push(...files(p));
    else out.push(p);
  }
  return out;
}

test("seed-tasks makes, for each storyline, a case of the loop synth-seed that is published and has a known answer, all by the person of the configuration", () => {
  // every gate.passed, plan.accepted, product.published and answer.known of each case is by { kind: "human", id: config.user }; state.skipped is []
  expect(first.err).toEqual([]);
  expect(first.code).toBe(0);
  // nine storylines and the one source-health week
  expect(first.out.length).toBe(10);
  withCases(full, (cases, _wb, config) => {
    const human: Actor = { kind: "human", id: config.user };
    expect(cases.map((c) => c.storyline).sort()).toEqual(truths.map((t) => t.storyline).sort());
    for (const { storyline, session } of cases) {
      expect(first.out).toContain(`seeded ${session.id} for ${storyLabels(full.setup).get(storyline)}: product 1 published, known answer set (synthetic)`);
      const s = session.state;
      expect(s.skipped).toEqual([]);
      expect(session.entries().find((e) => e.type === "case.loop_set")?.payload).toEqual({ loop: "synth-seed" });
      expect(s.run.status).toBe("finished");
      expect(s.run.outcome).toBe("published");
      expect(s.published.map((p) => p.n)).toEqual([1]);
      expect(answeredProducts(s).map((a) => a.product)).toEqual([1]);
      expect(s.meta!.title.startsWith("[synthetic] ")).toBe(true);
      const byPerson = session.entries().filter((e) => ["gate.passed", "plan.accepted", "product.published", "answer.known"].includes(e.type));
      expect(byPerson.map((e) => e.type).sort()).toEqual(["answer.known", "gate.passed", "gate.passed", "plan.accepted", "product.published"]);
      for (const e of byPerson) expect({ type: e.type, actor: e.actor }).toEqual({ type: e.type, actor: human });
      // no budget was given at the plan gate
      expect(session.entries().filter((e) => e.type === "budget.set")).toEqual([]);
    }
  });
});

test("the published product's one finding is SEED_FINDING, and no entry or blob of the case but answer.known holds the truth's summary or a claim", () => {
  withCases(full, (cases) => {
    for (const { storyline, session } of cases) {
      const truth = truths.find((t) => t.storyline === storyline)!;
      const secrets = [truth.summary, ...truth.findings.map((f) => f.claim)];
      const s = session.state;
      const draft = s.drafts.find((d) => d.hash === s.published[0]!.draft_hash)!;
      // the one finding is SEED_FINDING, worded with its likelihood as the standard words a claim
      expect(draft.product.key_findings.length).toBe(1);
      expect(draft.product.key_findings[0]!.statement).toBe(`We assess it is roughly even chance that ${SEED_FINDING[0]!.toLowerCase()}${SEED_FINDING.slice(1)}`);
      expect(draft.product.key_findings[0]!.confidence).toBe("low");
      for (const e of session.entries()) {
        if (e.type === "answer.known") {
          expect((e.payload as { text: string }).text).toBe(truth.summary);
          continue;
        }
        const text = JSON.stringify(e.payload);
        for (const x of secrets) expect({ type: e.type, holds: text.includes(JSON.stringify(x).slice(1, -1)) }).toEqual({ type: e.type, holds: false });
      }
      for (const f of files(session.dir)) {
        if (/\.(sqlite|db)(-wal|-shm)?$/.test(f) || f.endsWith("ledger")) continue;
        const text = readFileSync(f, "latin1");
        for (const x of secrets) expect({ f, holds: text.includes(x) }).toEqual({ f, holds: false });
      }
    }
  });
});

test("each seeded case is a task of its case type for the improve loop's Select: published, answered, not stricter than TLP:GREEN", () => {
  withCases(full, (cases, wb, config) => {
    const composed = compose(config, wb);
    const deps = { ...composed.deps };
    const host = hostsFor(wb, deps, () => {});
    try {
      for (const { storyline, session } of cases) {
        const type = truths.find((t) => t.storyline === storyline)!.task.case_type;
        expect(session.state.memory.type).toBe(type);
        const view = deps.improve!.tasks(type).find((v) => v.ref.case === session.id);
        expect(view).toBeDefined();
        expect(view!.state.published.length).toBe(1);
        const answers = answeredProducts(view!.state);
        expect(answers.length).toBe(1);
        expect(strictest(answers[0]!.marking, "TLP:GREEN")).toBe("TLP:GREEN");
        expect(strictest(view!.state.meta!.marking, "TLP:GREEN")).toBe("TLP:GREEN");
      }
    } finally {
      host.close();
      composed.close();
    }
  });
});

test("a second seed-tasks seeds nothing; --only seeds the named ones", async () => {
  const again = ctxOf(full);
  expect(await synthSeed(again.ctx, { only: null, marking: "TLP:GREEN" })).toBe(0);
  expect(again.out).toEqual(["no case seeded: every storyline asked for already has a seeded case"]);
  expect(withCases(full, (cases) => cases.length, true)).toBe(10);

  const unknown = ctxOf(broken);
  expect(await synthSeed(unknown.ctx, { only: ["no-such-story"], marking: "TLP:GREEN" })).toBe(1);
  expect(unknown.err.join("\n")).toContain("no-such-story");
  expect(withCases(broken, (cases) => cases.length)).toBe(0);

  const only = ctxOf(broken);
  expect(await synthSeed(only.ctx, { only: ["cloud-key", "vpn-travel"].map((id) => storyLabels(broken.setup).get(id)!), marking: "TLP:GREEN" })).toBe(0);
  expect(only.err).toEqual([]);
  expect(withCases(broken, (cases) => cases.map((c) => c.storyline).sort())).toEqual(["cloud-key", "vpn-travel"]);
}, 120_000);

test("a seed that stops elsewhere (the script's planner turn removed for one storyline) is named with where it stopped, gets no answer, and the others are still seeded; the exit code is 1", async () => {
  const c = ctxOf(broken);
  expect(await synthSeed(c.ctx, { only: null, marking: "TLP:GREEN" })).toBe(1);
  expect(c.err.length).toBe(1);
  expect(c.err[0]).toMatch(new RegExp(`^CASE-\\d+ for ${storyLabels(broken.setup).get(BROKEN)} stopped at .+: .+`));
  expect(c.err[0]).toContain("planner");
  expect(c.out.length).toBe(7);
  expect(withCases(broken, (cases) => cases.length, true)).toBe(10);
  withCases(broken, (cases) => {
    expect(cases.length).toBe(9);
    for (const { storyline, session } of cases) {
      const answered = answeredProducts(session.state).length;
      expect({ storyline, answered, published: session.state.published.length }).toEqual({ storyline, answered: storyline === BROKEN ? 0 : 1, published: storyline === BROKEN ? 0 : 1 });
    }
  });
}, 120_000);

test("verifyCase passes for every seeded case", () => {
  withCases(full, (cases) => {
    expect(cases.length).toBe(10);
    for (const { session } of cases) {
      const r = verifyCase(session.dir);
      expect({ case: session.id, ok: r.ok, problems: r.ok ? [] : r }).toEqual({ case: session.id, ok: true, problems: [] });
    }
  }, true);
});

/** The one source-health case the full seed made. */
function withHealth<T>(fn: (session: CaseSession, config: Config, wb: Workbench) => T): T {
  return withCases(full, (cases, wb, config) => {
    const found = cases.filter((c) => isHealth(c.storyline));
    expect(found.map((c) => c.storyline)).toEqual(["source-health-1"]);
    return fn(found[0]!.session, config, wb);
  }, true);
}

test("the source-health week is seeded on the loop source-health, its agent stages set by the person to the scripted model, its plan accepted with no budget", () => {
  expect(first.out).toContain(`seeded ${withHealth((s) => s.id)} for health-1: product 1 published, known answer set (synthetic)`);
  withHealth((session, config) => {
    const human: Actor = { kind: "human", id: config.user };
    const s = session.state;
    expect(s.skipped).toEqual([]);
    expect(session.entries().find((e) => e.type === "case.loop_set")?.payload).toEqual({ loop: "source-health" });
    expect(s.memory.type).toBe("source-gap");
    expect(s.meta!.starting).toEqual([]);
    expect(s.run.status).toBe("finished");
    expect(s.run.outcome).toBe("published");
    // the agent stages run on the scripted model synth-seed, as the person set them; the script stages have no model
    const set = session.entries().filter((e) => e.type === "stage.model_set");
    expect(set.map((e) => (e.payload as { stage: string }).stage).sort()).toEqual(["assemble-report", "publish", "research"]);
    for (const e of set) {
      expect(e.actor).toEqual(human);
      expect((e.payload as { choice: unknown }).choice).toEqual({ provider: "scripted", model: "synth-seed", effort: null });
    }
    const byPerson = session.entries().filter((e) => ["gate.passed", "plan.accepted", "product.published", "answer.known"].includes(e.type));
    expect(byPerson.map((e) => e.type).sort()).toEqual(["answer.known", "gate.passed", "gate.passed", "plan.accepted", "product.published"]);
    for (const e of byPerson) expect({ type: e.type, actor: e.actor }).toEqual({ type: e.type, actor: human });
    const accepted = session.entries().find((e) => e.type === "plan.accepted")!.payload as { budgets: Record<string, number> };
    expect(accepted.budgets).toEqual({});
    expect(session.entries().filter((e) => e.type === "budget.set")).toEqual([]);
  });
});

test("no costly query ran: every query of the seeded source-health case is on a free source", () => {
  withHealth((session, config, wb) => {
    const composed = compose(config, wb);
    try {
      const issued = session.entries().filter((e) => e.type === "query.issued").map((e) => e.payload as { source: string; pivot: string | null });
      expect(issued.length).toBeGreaterThan(0);
      for (const q of issued) expect({ source: q.source, weight: composed.deps.registry.source(q.source)!.cost.weight }).toEqual({ source: q.source, weight: 0 });
      // the plan's costly steps were not run
      const plan = session.state.plan.current!;
      const costly = plan.steps.filter((x) => !x.free);
      expect(costly.length).toBeGreaterThan(0);
      for (const x of costly) expect(issued.some((q) => q.pivot === x.pivot)).toBe(false);
    } finally {
      composed.close();
    }
  });
}, 120_000);

test("the seeded product is a conformance report of code's measured and declared items only, with one finding that judges nothing, citing the compare card", () => {
  withHealth((session) => {
    const s = session.state;
    const draft = s.drafts.find((d) => d.hash === s.published[0]!.draft_hash)!;
    const p = draft.product;
    expect(p.kind).toBe("conformance-report");
    const items = p.items!;
    expect(items.length).toBeGreaterThan(0);
    expect(items.filter((i) => i.basis === "stated")).toEqual([]);
    // a measured item that is not unknown is over a free source; a costly source's rule is unknown, not measured
    const plan = s.plan.current!;
    const free = new Set(plan.steps.filter((x) => x.free).map((x) => x.source));
    for (const i of items.filter((x) => x.basis === "measured" && x.verdict !== "unknown")) expect({ entity: i.entity, free: free.has(i.entity) }).toEqual({ entity: i.entity, free: true });
    expect(items.some((i) => i.basis === "declared")).toBe(true);
    const compare = Object.values(s.cards).filter((c) => c.derived?.by === "compare");
    expect(compare.length).toBe(1);
    expect(p.key_findings.length).toBe(1);
    const f = p.key_findings[0]!;
    expect(f.likelihood).toBe("roughly even chance");
    expect(f.confidence).toBe("low");
    expect(f.cites).toEqual([compare[0]!.id]);
    // nothing of the truth but in answer.known: not its summary, its claims, nor a set item it holds that no declared note names
    const declared = new Set(items.filter((i) => i.basis === "declared").map((i) => `${i.entity}|${i.cause}`));
    const items_part = health.parts!.find((x) => x.id === "items")!;
    const hidden = (items_part.scorer === "set" ? items_part.truth : []).map((i) => i.key).filter((k) => !declared.has(k));
    expect(hidden.length).toBeGreaterThan(0);
    const secrets = [health.summary, ...health.findings.map((x) => x.claim), ...hidden];
    for (const e of session.entries()) {
      if (e.type === "answer.known") continue;
      const text = JSON.stringify(e.payload);
      for (const x of secrets) expect({ type: e.type, x, holds: text.includes(x) }).toEqual({ type: e.type, x, holds: false });
    }
  });
});

test("the seeded source-health case's known answer carries the truth's parts, and its compare card verifies", () => {
  withHealth((session) => {
    const known = session.entries().filter((e) => e.type === "answer.known");
    expect(known.length).toBe(1);
    const p = known[0]!.payload as { parts: { id: string }[]; claims_weight: number; text: string };
    expect(p.parts.map((x) => x.id)).toContain("items");
    expect(p.parts).toEqual(health.parts as never);
    expect(p.claims_weight).toBe(health.claims_weight!);
    expect(p.text).toBe(health.summary);
    expect(verifyCompare(session.dir)).toMatchObject({ ok: true, cards: 1 });
  });
});

test("a slice 15 setup (format 1 truths, no source-health truth) seeds as before: storylines only, on synth-seed, answers with no parts", async () => {
  const legacy = legacySetup(join(tmp, "legacy"));
  const c = ctxOf(legacy);
  const only = ["cloud-key", "vpn-travel"].map((id) => storyLabels(legacy.setup).get(id)!);
  expect(await synthSeed(c.ctx, { only, marking: "TLP:GREEN" })).toBe(0);
  expect(c.err).toEqual([]);
  expect(c.out.length).toBe(2);
  withCases(legacy, (cases) => {
    expect(cases.map((x) => x.storyline).sort()).toEqual(["cloud-key", "vpn-travel"]);
    for (const { session } of cases) {
      expect(session.entries().find((e) => e.type === "case.loop_set")?.payload).toEqual({ loop: "synth-seed" });
      const known = session.entries().find((e) => e.type === "answer.known")!.payload as Record<string, unknown>;
      expect(Object.keys(known).sort()).toEqual(["draft_hash", "findings", "marking", "product", "text"]);
      expect(session.state.skipped).toEqual([]);
    }
  }, true);
  // health-1 is no label of a slice 15 setup
  const none = ctxOf(legacy);
  expect(await synthSeed(none.ctx, { only: ["health-1"], marking: "TLP:GREEN" })).toBe(1);
  expect(none.err.join("\n")).toContain("health-1");
}, 120_000);

test("the seed finding cites the compare card of the case, whatever its id: a root that gains a free profile pivot after the build still seeds a report citing it", async () => {
  // the script is written at the build; the profile pivot comes after it, so the compare card's id moves by one
  const extra = buildSetup(join(tmp, "extra"), { params: TINY_PARAMS, model: "scripted" }, null);
  writeFileSync(join(extra.dir, "root", "pivots-extra.yaml"), [
    "kind: pivots",
    "pivots:",
    "  - id: wifi_profile_daily",
    "    title: \"WiFi event rows per day\"",
    "    answers: \"how many WiFi event rows are there on each day of the window\"",
    "    profile: true",
    "    from: source",
    "    to: source",
    "    source: wifi",
    "    query: \"select dt, count(*) as row_count from wifi_events where ts >= {window.from} and ts < {window.to} group by dt order by dt limit 50\"",
    "    needs_window: true",
    "    weight: 0",
    "    empty_means: not-seen",
    "",
  ].join("\n"));
  const c = ctxOf(extra);
  expect(await synthSeed(c.ctx, { only: ["health-1"], marking: "TLP:GREEN" })).toBe(0);
  expect(c.err).toEqual([]);
  withCases(extra, (cases) => {
    expect(cases.map((x) => x.storyline)).toEqual(["source-health-1"]);
    const s = cases[0]!.session.state;
    // the plan has the added step, run as a free one
    expect(s.plan.current!.steps.filter((x) => x.pivot === "wifi_profile_daily").map((x) => x.free)).toEqual([true]);
    const compare = Object.values(s.cards).filter((x) => x.derived?.by === "compare");
    expect(compare.length).toBe(1);
    const p = s.drafts.find((d) => d.hash === s.published[0]!.draft_hash)!.product;
    expect(p.key_findings.map((f) => f.cites)).toEqual([[compare[0]!.id]]);
    expect(s.skipped).toEqual([]);
  }, true);
}, 120_000);
