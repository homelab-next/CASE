// Slice 17's acceptance: seats, quorum, separation of duties, decisions and the synthetic fence, end to end on a tiny synthetic setup and
// the scripted model. One --scripted setup is built once under a fresh temporary folder with TINY_PARAMS. An investigation's publish gate
// passes on the person's own sign-off under the tiered org acme; the swarm variant copied over that one file (and nothing else) makes it
// a peer's, which a persona gives, simulated. A decision record is driven through the server, signed by a persona with an option and
// conditions, published, and its panel drawn from what the server serves. The fences: a simulated case refused by a real workbench (and by
// the cases command under a real configuration), tampered copies BROKEN, a forged weaker rule and a gate passed outside its sign-off's
// commit BROKEN; and a one-person real org (a temporary non-synthetic root and configuration) publishing authorize-system by its policy.
// Every case here is synthetic and every folder is removed.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { Window } from "happy-dom";
import { TINY_PARAMS } from "pivot/synth/params";
import { cases } from "../../src/cli/cases";
import { compose } from "../../src/cli/compose";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import type { CaseSession } from "../../src/core/session";
import type { Actor, Entry, Payloads, Product } from "../../src/core/types";
import type { CommandResult, GateView } from "../../src/core/wire";
import { seatLines, verifyCase, verifySeats } from "../../src/core/verify";
import { SIMULATED_CASE, Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import type { Config } from "../../src/modules/config";
import { runProposal } from "../../src/modules/proposals";
import { Engine } from "../../src/pipeline/engine";
import { addDocument } from "../../src/pipeline/person";
import { createApp } from "../../src/server/app";
import type { App } from "../../src/server/app";
import { buildInterface } from "../../src/web/build";
import { decisionRecordView } from "../../src/web/panels/decision";
import { buildSetup, SYNTH_RUN } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { REVIEW_OBJECTIVE } from "../../src/synth/reviews";
import { PACKAGE_VERSION, REVIEW_SCRIPT, REVIEWS, reviewWindow } from "../../src/synth/review-script";
import { setupOf, storyLabels } from "../../src/synth/setup";
import { caseInput, readIndex, synthTasks } from "../../src/synth/tasks";
import { testUi } from "../helpers/dom";
import { readEntries, rewrite } from "../helpers/signed-case";
import { investigationScript, truthOf } from "../helpers/synth-script";

const REPO = join(import.meta.dir, "..", "..");
const STORY = "password-spray";
const EXPIRY = "2027-06-01T00:00:00.000Z";
const tiered = (r: string): string => `seats: ok, 1 gate signed by seat (${r})`;

let tmp: string;
let built: Built;
let config: Config;
let human: Actor;
let fetchBefore: typeof globalThis.fetch;
/** The workbench open now and its composition; one at a time, as the commands hold the workbench's lock. */
let wb: Workbench | null = null;
let composed: ReturnType<typeof compose> | null = null;
const engines: Engine[] = [];
/** Case folders copied out, by name, once their case is done. */
const copies: Record<string, string> = {};
let caseA = "";
let caseB = "";
let caseFile = "";

function open(): { wb: Workbench; deps: ReturnType<typeof compose>["deps"] } {
  shut();
  wb = Workbench.open(config.data_dir, { synthetic: config.synthetic, store: config.cases.store, max_case_bytes: config.cases.max_bytes, memory: config.memory.store, onError: () => {} });
  composed = compose(config, wb);
  return { wb, deps: composed.deps };
}
function shut(): void {
  for (const e of engines.splice(0)) try { e.close(); } catch { /* closed */ }
  try { composed?.close(); } finally { composed = null; }
  try { wb?.close(); } finally { wb = null; }
}
/** Every file of the setup's root but the org file, by path, with its bytes' hash. */
function rootBytes(): Record<string, string> {
  const root = join(built.dir, "root");
  const out: Record<string, string> = {};
  const walk = (d: string): void => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (relative(root, p) !== join("orgs", "acme.yaml")) out[relative(root, p)] = sha256Hex(readFileSync(p));
    }
  };
  walk(root);
  return out;
}
const ofType = <T extends Entry["type"]>(s: CaseSession, t: T): Extract<Entry, { type: T }>[] => s.entries().filter((e): e is Extract<Entry, { type: T }> => e.type === t);
const copyCase = (s: CaseSession, name: string): string => {
  const to = join(tmp, "copies", name);
  cpSync(s.dir, to, { recursive: true });
  copies[name] = to;
  return to;
};

/** The investigation on the scripted model to its publish gate: start, plan gate, the plan accepted with budgets, the lookup outside it run. */
async function toPublishGate(s: CaseSession, engine: Engine, deps: ReturnType<typeof compose>["deps"]): Promise<void> {
  engine.start(human);
  expect(await engine.advance()).toMatchObject({ status: "waiting", waiting: "plan" });
  engine.acceptPlan({ budgets: { s2: 1, s3: 1 }, actor: human });
  expect(await engine.advance()).toMatchObject({ status: "waiting", waiting: "publish" });
  for (const p of Object.values(s.state.proposals).filter((x) => x.kind === "costly_query" && x.step === null && x.status === "open")) {
    await runProposal(s, deps.runner, { proposal: p.id, budget: 1, actor: human });
  }
}

beforeAll(() => {
  fetchBefore = globalThis.fetch;
  globalThis.fetch = Object.assign(async () => { throw new Error("no network in this file"); }, { preconnect: () => {} }) as unknown as typeof fetch;
  tmp = mkdtempSync(join(tmpdir(), "seats-acceptance-"));
  mkdirSync(join(tmp, "home"));
  mkdirSync(join(tmp, "copies"));
  built = buildSetup(join(tmp, "setup"), { params: TINY_PARAMS, model: "scripted" }, null);
  writeFileSync(join(built.dir, "root", "scripts", `${SYNTH_RUN}.yaml`), investigationScript(built, STORY));
  config = loadConfig({ path: built.config, env: {}, home: join(tmp, "home") });
  human = { kind: "human", id: config.user };
  const { setup } = setupOf(config);
  const said: string[] = [];
  void synthTasks({ config, dir: built.dir, setup, human, io: { log: (l) => said.push(l), error: (l) => said.push(`error: ${l}`) } }, { only: [storyLabels(setup).get(STORY)!], marking: "TLP:GREEN" });
  caseA = readIndex(config).cases.find((c) => c.storyline === STORY && c.made_by === "tasks")?.case ?? "";
  if (caseA === "") throw new Error(`synth tasks made no case: ${said.join("; ")}`);
}, 120_000);
afterAll(() => {
  try { shut(); } finally {
    globalThis.fetch = fetchBefore;
    rmSync(tmp, { recursive: true, force: true });
  }
});

// ---------- tiered vs swarm: a change of the org file only (Review Focus 12) ----------

test("tiered: the investigation's publish gate passes on the person's own sign-off as soc-l2, one commit, counted real", async () => {
  expect([config.user, config.org, config.synthetic]).toEqual(["synth-person", "acme", true]);
  const { wb: w, deps } = open();
  const s = w.session(caseA);
  const engine = Engine.open(s, deps);
  engines.push(engine);
  await toPublishGate(s, engine, deps);
  const waiting = ofType(s, "gate.waiting").at(-1)!;
  expect(waiting.payload.signers).toMatchObject({ gate: "publish", stage: "publish", seats: ["soc-analyst"], quorum: 1, sod: [], from: { stage: false, org: ["soc-publish"] } });
  expect(engine.approve({ actor: human, unload_after: false })).toMatchObject({ n: 1 });
  await engine.advance();
  expect(s.state.run.outcome).toBe("published");
  const signed = ofType(s, "gate.signed");
  expect(signed.map((e) => [e.actor, e.payload.seat, e.payload.simulated ?? null])).toEqual([[human, "soc-l2", null]]);
  // the sign-off and the gate it passes are one commit: the gate.passed and the publication name the sign-off
  const passed = ofType(s, "gate.passed").at(-1)!;
  expect(passed.seq).toBe(signed[0]!.seq + 1);
  expect(passed.cause).toBe(signed[0]!.seq);
  expect(ofType(s, "product.published")[0]!.cause).toBe(signed[0]!.seq);
  expect(ofType(s, "product.published")[0]!.payload.simulated).toBeUndefined();
  expect(s.state.skipped).toEqual([]);
  expect(verifyCase(s.dir).ok).toBe(true);
  expect(seatLines(verifySeats(s.dir))).toEqual([tiered("1 real, 0 simulated and not counted, 0 by policy")]);
  copyCase(s, "tiered");
  shut();
}, 120_000);

test("a decision record through the server: options proposed, a persona signs an option with conditions, the record published, its panel drawn", async () => {
  const { wb: w, deps } = open();
  const assets = await buildInterface();
  const origin = "http://127.0.0.1:47476";
  const app: App = createApp({ config, wb: w, deps, problems: composed!.problems, assets, onError: () => {}, reload: () => composed!.reload(), secrets: () => composed!.secrets(), origin });
  const send = (path: string, init: RequestInit = {}): Promise<Response> => app.handle(new Request(`${origin}${path}`, { ...init, headers: { host: new URL(origin).host, ...(init.method === "POST" ? { origin, "content-type": "application/json" } : {}) } }));
  const post = (path: string, body: unknown): Promise<Response> => send(path, { method: "POST", body: JSON.stringify(body) });
  const command = async (id: string, name: string, args: Record<string, unknown> = {}): Promise<{ status: number; body: CommandResult }> => {
    const res = await post(`/api/cases/${id}/commands`, { command: name, args });
    return { status: res.status, body: (await res.json()) as CommandResult };
  };
  const win = new Window({ url: "http://127.0.0.1:1/" });
  try {
    const loop = deps.loops!.current("authorize-system")!;
    const made = await post("/api/cases", {
      title: `[synthetic] ${REVIEWS[0]!.title}`, asked: REVIEWS[0]!.question, why: "test", starting: [],
      window: reviewWindow(setupOf(config).setup.params), objective: REVIEW_OBJECTIVE, marking: "TLP:GREEN", loop: "authorize-system", type: loop.manifest.case_type,
    });
    expect(made.status).toBe(200);
    const id = ((await made.json()) as { id: string }).id;
    const text = readFileSync(join(REPO, "synth", "documents", "authorize-system.md"), "utf8");
    expect((await command(id, "add_document", { name: "authorize-system", version: PACKAGE_VERSION, text })).status).toBe(200);
    for (const st of loop.pipeline.stages.filter((x) => x.runs === "agent")) {
      expect((await command(id, "set_model", { stage: st.id, provider: "scripted", model: REVIEW_SCRIPT, effort: null })).status).toBe(200);
    }
    expect((await command(id, "start_run")).status).toBe(200);
    await app.hub.idle();
    const s = app.hub.read(id);
    expect(s.state.run).toMatchObject({ status: "waiting", waiting: "publish" });
    const draft = s.state.drafts.at(-1)!;
    expect(draft.product.kind).toBe("decision-record");
    expect(draft.product.options!.map((o) => o.id)).toEqual(["authorize", "authorize-with-conditions", "deny"]);
    // the gate as the server shows it: the AO's seat, the options; the person holds no seat it accepts
    const gate = (await (await send(`/api/cases/${id}/gate`)).json()) as GateView;
    expect(JSON.stringify(gate)).toContain("authorizing-official");
    expect(JSON.stringify(gate)).toContain("authorize-with-conditions");
    expect((await command(id, "approve", { draft_hash: draft.hash, option: "authorize", expiry: EXPIRY })).status).not.toBe(200);
    const signed = await command(id, "simulate_sign", { persona: "persona-ao", draft_hash: draft.hash, option: "authorize-with-conditions", conditions: ["close F-7 by the plan of action's date"], expiry: EXPIRY });
    expect(signed.status).toBe(200);
    await app.hub.idle();
    expect(s.state.run.outcome).toBe("published");
    const decided = s.entries().find((e): e is Extract<Entry, { type: "decision.recorded" }> => e.type === "decision.recorded")!;
    expect(decided.payload).toMatchObject({ option: "authorize-with-conditions", conditions: ["close F-7 by the plan of action's date"], expiry: EXPIRY, authority: ["authorizing-official"] });
    expect(decided.payload.signed_by.map((x) => [x.signer, x.seat, x.simulated ?? null])).toEqual([[{ persona: "persona-ao" }, "ao", true]]);
    // the bundle the server serves holds the record with the decision and its signer
    const res = await send(`/api/cases/${id}/published/1/decision-record.json`);
    expect(res.status).toBe(200);
    const record = JSON.parse(await res.text()) as Product & { decision: unknown; signed_by: unknown };
    expect(record.decision).toEqual({ option: "authorize-with-conditions", conditions: ["close F-7 by the plan of action's date"], expiry: EXPIRY });
    expect(record.signed_by).toEqual(decided.payload.signed_by);
    expect(record.recommendation).toBe("authorize-with-conditions");
    // and the panel, drawn from what the server served
    const ui = testUi(win);
    const el = decisionRecordView(ui, record, decided.payload, (c) => ui.h("span", { class: "card-chip" }, c))!;
    expect([...el.querySelectorAll("[data-option]")].map((r) => (r as HTMLElement).dataset.option)).toEqual(["authorize", "authorize-with-conditions", "deny"]);
    expect(el.querySelector(".dr-option")!.textContent).toBe("Decision: Authorize with conditions (authorize-with-conditions)");
    expect([...el.querySelectorAll(".dr-conditions li")].map((x) => x.textContent)).toEqual(["close F-7 by the plan of action's date"]);
    expect(el.querySelector(".dr-signers .tag-simulated")!.textContent).toBe("simulated");
    expect(s.state.skipped).toEqual([]);
    expect(verifyCase(s.dir).ok).toBe(true);
    expect(seatLines(verifySeats(s.dir))).toEqual([tiered("0 real, 1 simulated and not counted, 0 by policy")]);
  } finally {
    await win.happyDOM.close();
    await app.close();
    shut();
  }
}, 120_000);

test("swarm: the swarm file copied over the org file and nothing else; the author is refused not-author and a peer's persona passes it, simulated", async () => {
  const before = rootBytes();
  const orgFile = join(built.dir, "root", "orgs", "acme.yaml");
  const tieredHash = sha256Hex(readFileSync(orgFile));
  cpSync(join(REPO, "tests", "fixtures", "orgs", "acme-swarm.yaml"), orgFile);
  expect(sha256Hex(readFileSync(orgFile))).not.toBe(tieredHash);
  expect(rootBytes()).toEqual(before);
  // reopened, so the org is read again
  const { wb: w, deps } = open();
  const truth = truthOf(built, STORY);
  const s = w.createCase(caseInput(truth, "TLP:GREEN"), human, { default_loop: config.loops.default, type: truth.task.case_type });
  caseB = s.id;
  const engine = Engine.open(s, deps);
  engines.push(engine);
  await toPublishGate(s, engine, deps);
  expect(ofType(s, "gate.waiting").at(-1)!.payload.signers).toMatchObject({ seats: ["soc-analyst"], quorum: 1, sod: ["not-author"] });
  const n = s.entries().length;
  expect(() => engine.approve({ actor: human, unload_after: false })).toThrow(/separation of duties: not-author: synth-person accepted the plan at seq \d+/);
  expect(s.entries().length).toBe(n);
  engine.simulateSign({ actor: human, persona: "persona-pod-2" });
  await engine.advance();
  expect(s.state.run.outcome).toBe("published");
  const signed = ofType(s, "gate.signed");
  expect(signed.map((e) => [e.actor, e.payload.seat, e.payload.simulated, e.payload.played_by])).toEqual([[{ kind: "persona", id: "persona-pod-2", seat: "pod-endpoint-1" }, "pod-endpoint-1", true, "synth-person"]]);
  expect(ofType(s, "product.published")[0]!.payload.simulated).toBe(true);
  // the two cases bound two versions of one org: same id, other bytes
  const a = readEntries(copies.tiered!).find((e) => e.type === "org.bound")!.payload as Payloads["org.bound"];
  const b = ofType(s, "org.bound")[0]!.payload;
  expect([a.org, b.org]).toEqual(["acme", "acme"]);
  expect(a.hash).not.toBe(b.hash);
  expect(s.state.skipped).toEqual([]);
  expect(verifyCase(s.dir).ok).toBe(true);
  expect(seatLines(verifySeats(s.dir))).toEqual([tiered("0 real, 1 simulated and not counted, 0 by policy")]);
  copyCase(s, "swarm");
  shut();
}, 120_000);

// ---------- the fences ----------

test("a forged weaker rule on a gate.waiting does not verify: verify recomputes it from the run's bound loop and org", () => {
  const forged = join(tmp, "copies", "weaker");
  cpSync(copies.swarm!, forged, { recursive: true });
  let at = 0;
  rewrite(forged, (es) => es.map((e) => {
    if (e.type !== "gate.waiting" || e.payload.signers === undefined || e.payload.gate !== "publish") return e;
    at = e.seq;
    return { ...e, payload: { ...e.payload, signers: { ...e.payload.signers, sod: [] } } } as Entry;
  }));
  expect(at).toBeGreaterThan(0);
  expect(seatLines(verifySeats(forged))).toEqual([`seats: BROKEN at seq ${at}: the rule this gate.waiting records is not the one the run's bound loop and org make`]);
  // and one that drops the rule altogether
  const dropped = join(tmp, "copies", "dropped");
  cpSync(copies.swarm!, dropped, { recursive: true });
  rewrite(dropped, (es) => es.map((e) => (e.type === "gate.waiting" && e.seq === at ? ({ ...e, payload: { gate: "publish" } } as Entry) : e)));
  expect(verifySeats(dropped).ok).toBe(false);
  expect(verifySeats(dropped).problem!.seq).toBe(at);
});

test("a gate passed outside its sign-off's commit does not verify, though every entry is at the same instant", () => {
  const split = join(tmp, "copies", "split");
  cpSync(copies.tiered!, split, { recursive: true });
  const signed = readEntries(split).find((e) => e.type === "gate.signed")!;
  // what a later commit at the same instant would hold: the entries after the sign-off, linked to nothing
  rewrite(split, (es) => es.map((e) => (e.cause === signed.seq ? ({ ...e, cause: null } as Entry) : e)));
  const passed = readEntries(split).find((e) => e.type === "gate.passed" && e.seq > signed.seq)!;
  expect(passed.ts).toBe(signed.ts);
  expect(seatLines(verifySeats(split))).toEqual([`seats: BROKEN at seq ${passed.seq}: the publish gate was passed outside the commit of the sign-off that completed its quorum`]);
});

test("the org's blob tampered: overwritten, or put back with synthetic flipped and org.bound rewritten to match, is BROKEN", () => {
  const over = join(tmp, "copies", "blob-over");
  cpSync(copies.swarm!, over, { recursive: true });
  const bound = readEntries(over).find((e) => e.type === "org.bound")!;
  const p = bound.payload as Payloads["org.bound"];
  const file = join(over, "blobs", p.blob.blob);
  const body = JSON.parse(readFileSync(file, "utf8")) as Record<string, Json>;
  writeFileSync(file, canonical({ ...body, synthetic: false }));
  expect(seatLines(verifySeats(over))).toEqual([`seats: BROKEN at seq ${bound.seq}: the org blob org.bound names is missing or corrupt`]);
  // consistent: a real org's bytes, named by org.bound; a real org lists no personas, so the blob is not an org the loader binds (final review 4)
  const flipped = join(tmp, "copies", "blob-flipped");
  cpSync(copies.swarm!, flipped, { recursive: true });
  const bytes = canonical({ ...body, synthetic: false });
  const hash = sha256Hex(bytes);
  writeFileSync(join(flipped, "blobs", hash), bytes);
  rewrite(flipped, (es) => es.map((e) => (e.type === "org.bound" ? ({ ...e, payload: { org: p.org, version: p.version, hash, blob: { ...p.blob, blob: hash } } } as Entry) : e)));
  const rebound = readEntries(flipped).find((e) => e.type === "org.bound")!;
  expect(seatLines(verifySeats(flipped))).toEqual([`seats: BROKEN at seq ${rebound.seq}: the org blob org.bound names does not load: a real org lists no personas; personas play seats only in a synthetic org`]);
});

test("Review Focus 5: the simulated case's file is refused by a real workbench and by the cases command under a real configuration, and loads into a synthetic one", async () => {
  const { wb: w } = open();
  const unloaded = await w.unloadCase(caseB, { actor: human, to: join(tmp, "files") });
  if (!unloaded.ok) throw new Error(unloaded.reason);
  caseFile = unloaded.path;
  shut();
  expect(existsSync(caseFile)).toBe(true);
  // a real workbench in a second temporary folder
  const real = Workbench.open(join(tmp, "real-wb"), { onError: () => {} });
  try {
    await expect(real.loadCase(caseFile, { actor: human })).rejects.toThrow(SIMULATED_CASE);
    expect(real.listCases()).toEqual([]);
  } finally {
    real.close();
  }
  const other = Workbench.open(join(tmp, "synthetic-wb"), { synthetic: true, onError: () => {} });
  try {
    const { session } = await other.loadCase(caseFile, { actor: human });
    expect(session.state.org.bound).toMatchObject({ org: "acme", synthetic: true });
  } finally {
    other.close();
  }
}, 120_000);

// ---------- a one-person real org, by its policy (Review Focus 3) ----------

/** A real setup in a temporary folder: the synthetic setup's root copied with a one-person org in place of acme, a configuration with no synth.json beside it. */
function realSetup(): Config {
  const dir = join(tmp, "real");
  cpSync(join(built.dir, "root"), join(dir, "root"), { recursive: true });
  rmSync(join(dir, "root", "orgs", "acme.yaml"));
  writeFileSync(join(dir, "root", "orgs", "solo.yaml"), [
    "kind: org", "id: solo", "title: Solo", "version: 1",
    "teams: [{ id: me, title: Me }]",
    "seats:",
    "  - { id: ao, team: me, title: Authorizing official, work_roles: [OG-WRL-013], acts_as: [authorizing-official], views: [analyst] }",
    "persons: [{ id: synth-person, holds: [{ seat: ao }] }]",
    "policy: { single_signer_sod: true }", "",
  ].join("\n"));
  writeFileSync(join(dir, "config.yaml"), ["data_dir: ./data", "roots:", "  - { path: ./root, trusted: true, credentials: [] }", "user: synth-person", "org: solo", ""].join("\n"));
  const c = loadConfig({ path: join(dir, "config.yaml"), env: {}, home: join(tmp, "home") });
  expect([c.synthetic, c.org]).toEqual([false, "solo"]);
  return c;
}

test("a one-person real org with the policy: authorize-system published on the person's own sign-off by policy, and verify counts it so", async () => {
  const real = realSetup();
  const w = Workbench.open(real.data_dir, { synthetic: real.synthetic, store: real.cases.store, memory: real.memory.store, onError: () => {} });
  const made = compose(real, w);
  try {
    const deps = made.deps;
    const loop = deps.loops!.current("authorize-system")!;
    expect(loop).not.toBeNull();
    const s = w.createCase(
      { title: REVIEWS[0]!.title, asked: REVIEWS[0]!.question, why: "test", starting: [], window: reviewWindow(setupOf(config).setup.params), objective: REVIEW_OBJECTIVE, marking: "TLP:GREEN" },
      human, { loop: "authorize-system", ...(loop.manifest.case_type === null ? {} : { type: loop.manifest.case_type }) },
    );
    addDocument(s, deps.runner, { actor: human, name: "authorize-system", version: PACKAGE_VERSION, text: readFileSync(join(REPO, "synth", "documents", "authorize-system.md"), "utf8"), marking: null });
    const engine = Engine.open(s, deps);
    try {
      for (const st of loop.pipeline.stages.filter((x) => x.runs === "agent")) engine.setModel(st.id, { provider: "scripted", model: REVIEW_SCRIPT, effort: null }, human);
      engine.start(human);
      expect(await engine.advance()).toMatchObject({ status: "waiting", waiting: "publish" });
      expect(ofType(s, "org.bound")[0]!.payload).toMatchObject({ org: "solo" });
      expect(ofType(s, "org.bound")[0]!.payload.synthetic).toBeUndefined();
      // a persona never signs here
      expect(() => engine.simulateSign({ actor: human, persona: "persona-ao", option: "deny" })).toThrow("a persona signs only in a synthetic setup; this configuration is not one");
      engine.approve({ actor: human, option: "authorize", expiry: EXPIRY });
      await engine.advance();
      expect(s.state.run.outcome).toBe("published");
    } finally {
      engine.close();
    }
    const signed = ofType(s, "gate.signed");
    expect(signed.map((e) => [e.payload.seat, e.payload.by_policy])).toEqual([["ao", ["not-author", "not-requester"]]]);
    const decided = ofType(s, "decision.recorded")[0]!.payload;
    expect(decided.signed_by).toEqual([{ seq: signed[0]!.seq, seat: "ao", signer: { person: "synth-person" }, by_policy: ["not-author", "not-requester"] }]);
    expect(ofType(s, "product.published")[0]!.payload.simulated).toBeUndefined();
    expect(s.state.skipped).toEqual([]);
    expect(verifyCase(s.dir).ok).toBe(true);
    expect(seatLines(verifySeats(s.dir))).toEqual([tiered("1 real, 0 simulated and not counted, 1 by policy")]);
  } finally {
    made.close();
    w.close();
  }
  // the cases command under this real configuration refuses the simulated case file; under the synthetic one it loads it
  const out: string[] = [], err: string[] = [];
  const io = { log: (l: string) => void out.push(l), error: (l: string) => void err.push(l), readLine: async (): Promise<string> => { throw new Error("nothing is asked"); } };
  expect(await cases(["load", caseFile, "--config", join(tmp, "real", "config.yaml")], io)).toBe(1);
  expect(err.join("\n")).toContain(SIMULATED_CASE);
  err.length = 0;
  expect(await cases(["load", caseFile, "--config", built.config], io)).toBe(0);
  expect(err).toEqual([]);
}, 120_000);
