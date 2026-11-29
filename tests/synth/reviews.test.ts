// The synthetic org acme and the three review-only decision loops (slice 17): a tiny --scripted setup built once under a fresh temporary
// folder, its review cases made by `synth reviews`, run on the review script to their decision gates, and signed by personas with
// `synth sign`. Synthetic only: every persona signs in this synthetic setup, never in a real one.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TINY_PARAMS } from "pivot/synth/params";
import { compose } from "../../src/cli/compose";
import { hostsFor } from "../../src/cli/improve";
import { orgOf, orgProblem, REQUESTER } from "../../src/core/org";
import type { CaseSession } from "../../src/core/session";
import { latestDraft } from "../../src/core/state";
import { seatLines, verifyCase, verifySeats } from "../../src/core/verify";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import type { Config } from "../../src/modules/config";
import { loadOrg } from "../../src/modules/org";
import { loadRegistry } from "../../src/modules/registry-record";
import { loadRoles } from "../../src/reference/roles";
import { buildSetup } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { REVIEWS, synthReviews, synthSign } from "../../src/synth/reviews";
import { reviewScript } from "../../src/synth/review-script";
import { setupOf } from "../../src/synth/setup";
import type { SynthContext } from "../../src/synth/setup";

const REPO = join(import.meta.dir, "..", "..");
const DAY = 86_400_000;
let tmp: string;
let built: Built;
let first: { code: number; out: string[]; err: string[] };

const configOf = (b: Built): Config => loadConfig({ path: b.config, env: {}, home: join(tmp, "home") });
function ctxOf(b: Built): { ctx: SynthContext; out: string[]; err: string[] } {
  const config = configOf(b);
  const { dir, setup } = setupOf(config);
  const out: string[] = [], err: string[] = [];
  return { ctx: { config, dir, setup, human: { kind: "human", id: config.user }, io: { log: (l) => out.push(l), error: (l) => err.push(l) } }, out, err };
}
/** Opens the setup's workbench (synthetic, as the CLI opens it), gives `fn` the case, and closes everything. */
function withCase<T>(id: string, fn: (s: CaseSession) => T): T {
  const config = configOf(built);
  const wb = Workbench.open(config.data_dir, { synthetic: config.synthetic, store: config.cases.store, memory: config.memory.store, onError: () => {} });
  try {
    const s = wb.session(id);
    const out = fn(s);
    expect(s.state.skipped).toEqual([]);
    return out;
  } finally {
    wb.close();
  }
}
const caseOf = (loop: string): string => {
  const config = configOf(built);
  const wb = Workbench.open(config.data_dir, { synthetic: true, store: config.cases.store, memory: config.memory.store, onError: () => {} });
  try {
    return wb.listCases().find((c) => c.loop === loop)!.id;
  } finally {
    wb.close();
  }
};
const sign = async (input: Parameters<typeof synthSign>[1]) => {
  const c = ctxOf(built);
  return { code: await synthSign(c.ctx, input), out: c.out, err: c.err };
};
const later = (days: number): string => new Date(Date.now() + days * DAY).toISOString();

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), "synth-reviews-"));
  mkdirSync(join(tmp, "home"));
  built = buildSetup(join(tmp, "setup"), { params: TINY_PARAMS, model: "scripted" }, null);
  const c = ctxOf(built);
  first = { code: await synthReviews(c.ctx), out: c.out, err: c.err };
}, 120_000);
afterAll(() => {
  rmSync(tmp, { recursive: true, force: true });
});

test("a new setup's configuration names synth-person and the org acme, which loads: tiered, synthetic, with personas in the seats the person does not hold", () => {
  const config = configOf(built);
  expect([config.user, config.org, config.synthetic]).toEqual(["synth-person", "acme", true]);
  const registry = loadRegistry(config.roots);
  const loaded = loadOrg(registry, config);
  expect(loaded !== null && !("problem" in loaded)).toBe(true);
  const org = (loaded as Exclude<typeof loaded, null | { problem: string }>).org;
  expect(org.synthetic).toBe(true);
  expect(org.teams.map((t) => t.id)).toEqual(["soc", "csirt", "cti", "grc", "arch", "exec", "business"]);
  const person = org.persons.find((p) => p.id === "synth-person")!;
  expect(person.holds.map((h) => h.seat)).toEqual(["soc-l2", "ir-lead", "assessor"]);
  for (const h of person.holds) expect(org.seats.find((s) => s.id === h.seat)!.views).toEqual(["analyst"]);
  expect(org.personas.map((p) => p.id).sort()).toEqual(["persona-ao", "persona-architect", "persona-ciso", "persona-cti", "persona-ea", "persona-forensics", "persona-l1", "persona-l3", "persona-secmgr", "persona-shift", "persona-sysowner"]);
  expect(org.seats.find((s) => s.id === "system-owner")!.acts_as).toEqual([REQUESTER]);
  expect(org.gates.map((g) => [g.loop, g.stage, g.signers])).toEqual([["design-review", "decide", { quorum: 2 }], ["investigation", "publish", { seats: ["soc-analyst"] }]]);
  // the packages are copied beside the root, never into it
  expect(readdirSync(join(built.dir, "documents")).sort()).toEqual(["authorize-system.md", "design-review.md", "risk-decision.md"]);
  for (const f of readdirSync(join(built.dir, "documents"))) expect(readFileSync(join(built.dir, "documents", f), "utf8")).toBe(readFileSync(join(REPO, "synth", "documents", f), "utf8"));
});

test("the swarm variant has the same id, the SOC as pods, and a peer at the investigation's publish gate", () => {
  const roleSeat = new Map(loadRoles().roles.map((r): [string, string] => [r.id, r.seat]));
  const ctx = { synthetic: true, seatKinds: new Set([...roleSeat.values(), REQUESTER]), roleSeat };
  const tiered = Bun.YAML.parse(readFileSync(join(REPO, "synth", "root", "orgs", "acme.yaml"), "utf8"));
  const swarm = Bun.YAML.parse(readFileSync(join(REPO, "tests", "fixtures", "orgs", "acme-swarm.yaml"), "utf8"));
  expect(orgProblem(tiered, ctx)).toBeNull();
  expect(orgProblem(swarm, ctx)).toBeNull();
  expect(orgProblem(tiered, { ...ctx, synthetic: false })).toContain("loads only in a synthetic setup");
  const t = orgOf(tiered), s = orgOf(swarm);
  expect(s.id).toBe(t.id);
  expect(s.seats.filter((x) => x.team === "pod-identity" || x.team === "pod-endpoint").every((x) => x.acts_as.includes("soc-analyst"))).toBe(true);
  expect(s.seats.some((x) => x.id.startsWith("soc-l"))).toBe(false);
  expect(s.persons.find((p) => p.id === "synth-person")!.holds.map((h) => h.seat)).toContain("pod-identity-1");
  expect(s.personas.map((p) => p.id)).toEqual(expect.arrayContaining(["persona-pod-1", "persona-pod-2"]));
  expect(s.gates.find((g) => g.loop === "investigation")!.signers).toEqual({ seats: ["soc-analyst"], sod: ["not-author"] });
  expect(t.gates.find((g) => g.loop === "investigation")!.signers.sod).toBeUndefined();
  // every team but the SOC is as in the tiered file
  const rest = (o: typeof t) => o.teams.filter((x) => !["soc", "pod-identity", "pod-endpoint"].includes(x.id));
  expect(rest(s)).toEqual(rest(t));
});

test("synth reviews makes one case per review loop, requested by the system owner's persona, its package added as the person's statements, each waiting at its decision gate", () => {
  expect(first.err).toEqual([]);
  expect(first.code).toBe(0);
  expect(REVIEWS.map((r) => r.loop)).toEqual(["authorize-system", "risk-decision", "design-review"]);
  for (const r of REVIEWS) {
    withCase(caseOf(r.loop), (s) => {
      expect(s.state.meta!.title).toBe(`[synthetic] ${r.title}`);
      expect(s.state.org.requested_by).toEqual({ persona: "persona-sysowner" });
      const created = s.entries().find((e) => e.type === "case.created")!;
      expect(created.actor).toEqual({ kind: "human", id: "synth-person" });
      const parts = Object.values(s.state.cards).filter((c) => c.made_by === "human");
      expect(parts.length).toBeGreaterThan(1);
      for (const c of parts) expect(c.person!.detail).toMatch(new RegExp(`^document ${r.document} v1 part \\d+ of ${parts.length}, sha256 [0-9a-f]{64}$`));
      expect(s.state.run.status).toBe("waiting");
      expect(s.state.run.waiting).toBe("publish");
      const d = latestDraft(s.state)!;
      expect(d.product.kind).toBe("decision-record");
      expect(d.product.options!.map((o) => o.id)).toEqual(r.options);
      expect(d.product.package!.length).toBeGreaterThan(0);
      // no plan stage, no step, no query: a review-only loop
      for (const t of ["plan.proposed", "query.issued", "step.started"]) expect(s.entries().some((e) => e.type === t)).toBe(false);
      expect(s.state.org.bound).toMatchObject({ org: "acme", synthetic: true });
    });
    expect(first.out.join("\n")).toContain(`${caseOf(r.loop)} for ${r.loop}`);
  }
});

test("synth reviews again makes nothing: each review loop already has its case", async () => {
  const c = ctxOf(built);
  expect(await synthReviews(c.ctx)).toBe(0);
  expect(c.out.join("\n")).toContain("no review case made: each review loop already has its case");
  const config = configOf(built);
  const wb = Workbench.open(config.data_dir, { synthetic: true, store: config.cases.store, memory: config.memory.store, onError: () => {} });
  try {
    expect(wb.listCases().length).toBe(3);
  } finally {
    wb.close();
  }
});

test("authorize-system: the person holds no authorizing-official seat and is refused; persona-ao's sign-off with a condition and an expiry publishes a simulated decision record", async () => {
  const id = caseOf("authorize-system");
  // the person, through the engine: refused before anything is written
  const config = configOf(built);
  const wb = Workbench.open(config.data_dir, { synthetic: true, store: config.cases.store, memory: config.memory.store, onError: () => {} });
  let composed: ReturnType<typeof compose> | null = null;
  let host: ReturnType<typeof hostsFor> | null = null;
  try {
    composed = compose(config, wb);
    host = hostsFor(wb, composed.deps, () => {});
    const engine = host.engine(id);
    const seq = wb.session(id).state.seq;
    expect(() => engine.approve({ actor: { kind: "human", id: "synth-person" }, option: "authorize", expiry: later(90) })).toThrow("synth-person holds no seat this gate accepts (authorizing-official)");
    expect(wb.session(id).state.seq).toBe(seq);
  } finally {
    host?.close();
    composed?.close();
    wb.close();
  }
  // a persona that is not in the gate's seats, and an option's rule, are refused with the sentence
  const wrong = await sign({ case: id, persona: "persona-ea", option: "authorize", conditions: [], expiry: later(90), note: null });
  expect(wrong.code).toBe(1);
  expect(wrong.err.join("\n")).toContain("persona-ea");
  const bare = await sign({ case: id, persona: "persona-ao", option: "authorize-with-conditions", conditions: [], expiry: later(90), note: null });
  expect(bare.code).toBe(1);
  expect(bare.err.join("\n")).toMatch(/condition/);
  const expiry = later(180);
  const ok = await sign({ case: id, persona: "persona-ao", option: "authorize-with-conditions", conditions: ["Close the two open findings of the package before go-live"], expiry, note: "Synthetic sign-off." });
  expect(ok.err).toEqual([]);
  expect(ok.code).toBe(0);
  expect(ok.out.join("\n")).toContain("published");
  expect(ok.out.join("\n")).toContain("simulated");
  withCase(id, (s) => {
    const signed = s.entries().filter((e) => e.type === "gate.signed");
    expect(signed.length).toBe(1);
    expect(signed[0]!.actor).toEqual({ kind: "persona", id: "persona-ao", seat: "ao" });
    expect(signed[0]!.payload).toMatchObject({ seat: "ao", option: "authorize-with-conditions", simulated: true, played_by: "synth-person", expiry });
    const decision = s.entries().find((e) => e.type === "decision.recorded")!;
    expect(decision.payload).toMatchObject({ option: "authorize-with-conditions", conditions: ["Close the two open findings of the package before go-live"], expiry, authority: ["authorizing-official"] });
    const published = s.entries().find((e) => e.type === "product.published")!;
    expect((published.payload as { simulated?: true }).simulated).toBe(true);
    expect(s.state.run.outcome).toBe("published");
    expect(verifyCase(s.dir).ok).toBe(true);
    expect(seatLines(verifySeats(s.dir))[0]).toMatch(/^seats: ok, 1 gates? signed by seat \(0 real, 1 simulated and not counted, 0 by policy\)$/);
  });
});

test("design-review needs both board personas: one sign-off keeps it waiting, the second publishes", async () => {
  const id = caseOf("design-review");
  const one = await sign({ case: id, persona: "persona-architect", option: "approve-with-conditions", conditions: ["Move the admin interface off the public address"], expiry: null, note: null });
  expect(one.err).toEqual([]);
  expect(one.code).toBe(0);
  expect(one.out.join("\n")).toContain("1 of 2");
  withCase(id, (s) => {
    expect(s.state.run.waiting).toBe("publish");
    expect(s.entries().some((e) => e.type === "product.published")).toBe(false);
  });
  const two = await sign({ case: id, persona: "persona-ea", option: "approve-with-conditions", conditions: ["Rotate the service account key quarterly"], expiry: null, note: null });
  expect(two.err).toEqual([]);
  expect(two.code).toBe(0);
  withCase(id, (s) => {
    const d = s.entries().find((e) => e.type === "decision.recorded")!;
    expect(d.payload).toMatchObject({ option: "approve-with-conditions", conditions: ["Move the admin interface off the public address", "Rotate the service account key quarterly"] });
    expect((d.payload as { signed_by: unknown[] }).signed_by.length).toBe(2);
    expect(s.state.run.outcome).toBe("published");
  });
});

test("risk-decision is signed by the security manager's persona; a persona the org does not list is refused", async () => {
  const id = caseOf("risk-decision");
  const stranger = await sign({ case: id, persona: "persona-nobody", option: "avoid", conditions: [], expiry: null, note: null });
  expect(stranger.code).toBe(1);
  expect(stranger.err.join("\n")).toContain("lists no persona persona-nobody");
  const ok = await sign({ case: id, persona: "persona-secmgr", option: "mitigate", conditions: ["Patch the gateway within 30 days"], expiry: null, note: null });
  expect(ok.err).toEqual([]);
  expect(ok.code).toBe(0);
  withCase(id, (s) => expect(s.state.run.outcome).toBe("published"));
});

test("the review script is made from the packages alone: it names no persona and no signer", () => {
  const text = readFileSync(join(built.dir, "root", "scripts", "synth-review.yaml"), "utf8");
  expect(text).toBe(reviewScript(REVIEWS.map((r) => ({ ...r, text: readFileSync(join(REPO, "synth", "documents", `${r.document}.md`), "utf8") })), built.setup.params));
  expect(text).not.toMatch(/persona|synth-person|signed_by/);
});

test("a slice 16 setup (no user or org in its configuration) runs the small-org default: no org.bound, and synth reviews' cases cannot be signed by a persona", async () => {
  const old = buildSetup(join(tmp, "old"), { params: TINY_PARAMS, model: "scripted" }, null);
  const file = old.config;
  writeFileSync(file, readFileSync(file, "utf8").split("\n").filter((l) => !/^(user|org):/.test(l)).join("\n"));
  const config = configOf(old);
  expect(config.org).toBeNull();
  const c = ctxOf(old);
  expect(await synthReviews(c.ctx)).toBe(0);
  const wb = Workbench.open(config.data_dir, { synthetic: true, store: config.cases.store, memory: config.memory.store, onError: () => {} });
  let id: string;
  try {
    id = wb.listCases().find((x) => x.loop === "authorize-system")!.id;
    const s = wb.session(id);
    expect(s.entries().some((e) => e.type === "org.bound")).toBe(false);
    expect(s.state.run.waiting).toBe("publish");
  } finally {
    wb.close();
  }
  const r = ctxOf(old);
  expect(await synthSign(r.ctx, { case: id, persona: "persona-ao", option: "deny", conditions: [], expiry: null, note: null })).toBe(1);
  expect(r.err.join("\n")).toContain("not synthetic");
});

test("a case's requester is set when it is made: a persona only in a synthetic workbench, never on a child, and in the shape the fold reads", () => {
  const dir = mkdtempSync(join(tmpdir(), "requested-by-"));
  const input = { title: "t", asked: "a", why: "w", starting: [], window: { from: "2026-10-01T00:00:00.000Z", to: "2026-10-02T00:00:00.000Z" }, objective: null, marking: "TLP:GREEN" as const };
  const human = { kind: "human" as const, id: "synth-person" };
  try {
    const real = Workbench.open(join(dir, "real"), { onError: () => {} });
    try {
      expect(() => real.createCase(input, human, { requested_by: { persona: "persona-sysowner" } })).toThrow("a persona asks for a case only in a synthetic setup");
      expect(() => real.createCase(input, human, { requested_by: { person: "Not An Id" } })).toThrow("a case's requester is { person: <id> } or { persona: <id> }");
      const s = real.createCase(input, human, { requested_by: { person: "requester-1" } });
      expect(s.state.org.requested_by).toEqual({ person: "requester-1" });
      expect(s.state.skipped).toEqual([]);
      expect(real.createCase(input, human).entries()[0]!.payload).not.toHaveProperty("requested_by");
    } finally {
      real.close();
    }
    const synth = Workbench.open(join(dir, "synth"), { synthetic: true, onError: () => {} });
    try {
      expect(synth.createCase(input, human, { requested_by: { persona: "persona-sysowner" } }).state.org.requested_by).toEqual({ persona: "persona-sysowner" });
    } finally {
      synth.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
