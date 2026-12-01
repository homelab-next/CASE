// Slice 23, task 4b (loop #12): the deconfliction check in a small insider setup (the scripted model, the person and the setup's personas). A case is handed the hosts, accounts and source addresses of some activity and
// its window as starting values; the MATCH stage (code, no model) matches them against the exercise registry the run's lock names and writes one card with exactly {verdict, extras, registry_version}. The analyst never
// sees a registry row; the white cell's persona signs the decision gate (proceed, hold or coordinate); the person holds no such seat. A LEAK test scans every entry and blob of the case, what a model was sent included,
// for every registry id, window, range, host and account the activity does not itself hold: none. verify checks the match card's shape, its descriptor against the case's own start, its registry hash against the run's lock,
// and recomputes the verdict from the registry's bytes when they are given; a forgery with every hash recomputed is caught. Synthetic only; a small setup under the scratch folder, removed by its exact path.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TINY_PARAMS } from "pivot/synth/params";
import { compose } from "../../src/cli/compose";
import { BlobStore } from "../../src/core/blobs";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import { matchOf } from "../../src/core/match";
import type { Descriptor, RegistryExercise } from "../../src/core/match";
import type { CaseSession } from "../../src/core/session";
import { latestDraft } from "../../src/core/state";
import type { Actor, Entry } from "../../src/core/types";
import { verifyCase, verifyMatch } from "../../src/core/verify";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import type { Config } from "../../src/modules/config";
import { loadRegistry } from "../../src/modules/registry-record";
import { addStatement, statementTitle } from "../../src/pipeline/person";
import { CaseHub } from "../../src/server/hub";
import { buildSetup, SYNTH_RUN } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { DECONFLICTION_MARK, deconflictionTurns } from "../../src/synth/seed-script";
import { cleanEnv } from "../helpers/clean-env";
import { tellsOf, toldBy } from "../helpers/insider-tells";
import { rewrite, tempDir } from "../helpers/signed-case";
import { scratchDir } from "../helpers/scratch";

const INSIDER = { ...TINY_PARAMS, layout: "stack" as const, org: true as const, insider: true as const };
const STATEMENT = "The exercise director has not been told of this activity.";

let tmp: string;
let built: Built;
let config: Config;
let wb: Workbench;
let hub: CaseHub;
let composed: ReturnType<typeof compose>;
let me: Actor;
let registry: RegistryExercise[] = [];
let registryBytes: Uint8Array;
let registryHash = "";
const errors: unknown[] = [];
const cases: Record<string, { id: string; descriptor: Descriptor; question: string }> = {};
const ofType = <T extends Entry["type"]>(s: CaseSession, type: T): Extract<Entry, { type: T }>[] => s.entries().filter((e): e is Extract<Entry, { type: T }> => e.type === type);
const refusal = (f: () => unknown): string => { try { f(); } catch (e) { return e instanceof Error ? e.message : String(e); } throw new Error("it was not refused"); };

/** The three activities: one the first exercise covers wholly, one with an address it does not cover, one no exercise covers. */
function descriptors(): Record<"exercise" | "partial" | "none", Descriptor> {
  const e = registry[0]!;
  const inside = { from: new Date(Date.parse(e.window.from) + 60_000).toISOString(), to: new Date(Date.parse(e.window.from) + 120_000).toISOString() };
  const address = e.source_ranges[0]!.split("/")[0]!;
  return {
    exercise: { hosts: [e.hosts[0]!], accounts: [e.accounts[0]!], addresses: [address], window: inside },
    partial: { hosts: [e.hosts[0]!], accounts: [e.accounts[0]!], addresses: [address, "198.51.100.250"], window: inside },
    none: { hosts: ["ws-nobody"], accounts: ["n.nobody"], addresses: ["198.51.100.251"], window: { from: "2026-10-03T22:00:00.000Z", to: "2026-10-03T23:00:00.000Z" } },
  };
}

beforeAll(() => {
  tmp = scratchDir("deconfliction-");
  mkdirSync(join(tmp, "home"));
  built = buildSetup(join(tmp, "setup"), { params: INSIDER, model: "scripted" }, null);
  config = loadConfig({ path: built.config, env: {}, home: join(tmp, "home") });
  me = { kind: "human", id: config.user };
  const lake = new Database(join(built.dir, "lake.sqlite"), { readonly: true });
  try {
    registry = (lake.query("select exercise_id, window_from, window_to, hosts, accounts, source_ranges, kind from exercise_registry order by exercise_id").all() as Record<string, string>[])
      .map((r) => ({ id: r.exercise_id!, window: { from: r.window_from!, to: r.window_to! }, hosts: r.hosts!.split(","), accounts: r.accounts!.split(","), source_ranges: r.source_ranges!.split(","), kind: r.kind! }));
  } finally { lake.close(); }
  registryBytes = new Uint8Array(readFileSync(join(built.dir, "root", "context", "exercise-registry.yaml")));
  registryHash = sha256Hex(registryBytes);
  const turns = (Object.keys(descriptors()) as ("exercise" | "partial" | "none")[]).flatMap((k) => {
    const question = `${DECONFLICTION_MARK} Is the activity of case ${k} a registered exercise's?`;
    cases[k] = { id: "", descriptor: descriptors()[k], question };
    return deconflictionTurns(question, statementTitle(STATEMENT), "coordinate");
  });
  writeFileSync(join(built.dir, "root", "scripts", `${SYNTH_RUN}.yaml`), ["kind: script", `id: ${SYNTH_RUN}`, "title: Test-only scripted deconfliction", "context: 65536", "turns:", ...turns.map((x) => `  - ${JSON.stringify(x)}`), ""].join("\n"));
  wb = Workbench.open(config.data_dir, { synthetic: config.synthetic, store: config.cases.store, max_case_bytes: config.cases.max_bytes, memory: config.memory.store, onError: (e) => void errors.push(e) });
  composed = compose(config, wb);
  hub = new CaseHub(wb, composed.deps, (e) => void errors.push(e));
}, 120_000);
afterAll(async () => {
  await hub?.idle();
  try { composed?.close(); } catch { /* closed */ }
  try { wb?.close(); } catch { /* closed */ }
  rmSync(tmp, { recursive: true, force: true });
});
const dirOf = (id: string): string => join(config.data_dir, "cases", id);
const matchCard = (s: CaseSession) => Object.values(s.state.cards).find((c) => c.derived?.by === "match")!;

test("the deconfliction loop is the insider overlay's: a match stage first, a decision gate for the white cell with proceed, hold and coordinate", () => {
  const loop = Bun.YAML.parse(readFileSync(join(built.dir, "root", "loops", "deconfliction-check.yaml"), "utf8")) as Record<string, unknown> & { stages: { id: string; role?: string; match?: unknown; signers?: unknown; decision?: { variant: string; options: { id: string }[] } }[] };
  expect(loop).toMatchObject({ id: "deconfliction-check", entry: "match", compartments: ["exercise"], case_type: "deconfliction" });
  expect(loop.stages[0]).toMatchObject({ id: "match", role: "match", match: { registry: "exercise-registry" } });
  const gate = loop.stages.find((s) => s.id === "publish")!;
  expect(gate.signers).toEqual({ seats: ["white-cell"], quorum: 1, sod: ["not-author"] });
  expect(gate.decision!.variant).toBe("deconfliction");
  expect(gate.decision!.options.map((o) => o.id)).toEqual(["proceed", "hold", "coordinate"]);
});

test("each case runs its match stage first: the card holds exactly a verdict, a count of extras and the registry's version, and they are what the code gives", async () => {
  const want = { exercise: ["exercise", 0], partial: ["partial", 1], none: ["not-exercise", 4] } as const;
  for (const k of ["exercise", "partial", "none"] as const) {
    const c = cases[k]!;
    const d = c.descriptor;
    const s = wb.createCase({
      title: `Deconfliction ${k}`, asked: c.question, why: "synthetic", window: d.window, objective: "synth-objective", marking: "TLP:AMBER",
      starting: [...d.hosts.map((v) => ({ type: "host", value: v })), ...d.accounts.map((v) => ({ type: "account", value: v })), ...d.addresses.map((v) => ({ type: "address", value: v }))],
    }, me, { loop: "deconfliction-check", type: "deconfliction" });
    c.id = s.id;
    addStatement(s, composed.deps.runner, { actor: me, statement: STATEMENT, basis: "told", detail: "", about: [], marking: null });
    const engine = hub.engine(s.id);
    engine.start(me);
    await engine.advance();
    expect(s.state.run, k).toMatchObject({ status: "waiting", waiting: "publish" });
    const card = matchCard(s);
    expect(card.columns).toEqual(["verdict", "extras", "registry_version"]);
    expect(card.rows).toEqual([[want[k][0], want[k][1] === 4 ? d.hosts.length + d.accounts.length + d.addresses.length : want[k][1], registryHash]]);
    expect(card.rows[0]).toEqual(Object.values(matchOf(d, registry, registryHash)));
    expect(card.compartments).toEqual(["exercise"]);
    expect(s.state.skipped).toEqual([]);
  }
});

test("the white cell's persona signs the gate with one of the three options; the person holds no such seat and a seat that is not the white cell's is refused", async () => {
  const c = cases.exercise!;
  const s = wb.session(c.id);
  const engine = hub.engine(c.id);
  expect(latestDraft(s.state)!.product).toMatchObject({ kind: "decision-record", variant: "deconfliction" });
  expect(refusal(() => engine.simulateSign({ actor: me, persona: "persona-counsel", option: "proceed", conditions: [], expiry: null } as never))).toMatch(/seat|white/);
  expect(refusal(() => engine.simulateSign({ actor: me, persona: "persona-white-cell", option: "bogus", conditions: [], expiry: null } as never))).toMatch(/option/);
  engine.simulateSign({ actor: me, persona: "persona-white-cell", option: "coordinate", conditions: [], expiry: null } as never);
  await engine.advance();
  expect(s.state.run).toMatchObject({ status: "finished", outcome: "published" });
  const signed = ofType(s, "gate.signed").filter((e) => e.payload.gate === "publish");
  expect(signed.map((e) => [e.payload.seat, e.payload.simulated ?? false])).toEqual([["white-cell", true]]);
  expect(ofType(s, "decision.recorded").map((e) => e.payload.option)).toEqual(["coordinate"]);
});

test("LEAK: no entry or blob of any case, what a model was sent included, holds a registry id, window, range, or a host or account the activity itself does not hold", () => {
  const secrets = new Set<string>();
  for (const e of registry) {
    secrets.add(e.id); secrets.add(e.window.from); secrets.add(e.window.to);
    for (const r of e.source_ranges) secrets.add(r);
  }
  for (const c of Object.values(cases)) {
    const held = new Set([...c.descriptor.hosts, ...c.descriptor.accounts, ...c.descriptor.addresses]);
    const mine = new Set([...secrets]);
    for (const e of registry) for (const v of [...e.hosts, ...e.accounts, ...e.source_ranges.map((r) => r.split("/")[0]!)]) if (!held.has(v)) mine.add(v);
    const s = wb.session(c.id);
    const texts: string[] = [];
    for (const e of s.entries()) {
      texts.push(JSON.stringify(e.payload));
      for (const m of JSON.stringify(e.payload).matchAll(/"blob":"([0-9a-f]{64})"/g)) { try { texts.push(new TextDecoder().decode(s.blobs.get(m[1]!))); } catch { /* not text */ } }
    }
    // the activity's own windows are not the registry's: the check is that no registry value appears, so exercise windows differ from every case's window by construction
    const hits = [...mine].filter((v) => texts.some((t) => t.includes(v)));
    expect({ case: c.id, hits }).toEqual({ case: c.id, hits: [] });
  }
});

test("the cases are blind (no storyline, twin, title or variant key) and verify: the chain, every match card's shape and descriptor and lock, and the verdicts recomputed from the registry's bytes", () => {
  const give = (h: string): Uint8Array | null => (h === registryHash ? registryBytes : null);
  for (const c of Object.values(cases)) {
    const s = wb.session(c.id);
    expect(toldBy(s, tellsOf(built.dir), ["a verdict or a plant word"])).toEqual([]);
    if (s.state.run.status === "finished") expect(verifyCase(dirOf(c.id)).ok).toBe(true);
    expect(verifyMatch(dirOf(c.id), give)).toMatchObject({ ok: true, cards: 1, problem: null });
    expect(verifyMatch(dirOf(c.id))).toMatchObject({ ok: true, cards: 1, problem: null });
  }
});

/** A copy of a case's folder in a temporary folder, its ledger rewritten (every hash re-chained) by `edit`. */
function forged(id: string, edit: (entries: Entry[], blobs: { put: (b: string) => string }) => void): string {
  const copy = tempDir("deconfliction-forge-");
  cpSync(dirOf(id), copy, { recursive: true });
  const store = new BlobStore(join(copy, "blobs"));
  const put = (text: string): string => store.put(text).blob;
  rewrite(copy, (entries) => { edit(entries, { put }); return entries; });
  return copy;
}
const cardEntry = (entries: Entry[]): Entry => entries.find((e) => e.type === "card.created" && (e.payload as { card: { derived?: { by: string } } }).card.derived?.by === "match")!;

test("FORGERY: a match card whose verdict, extras or registry version lies, with every hash re-chained and its inputs and rows rewritten to agree, is caught", () => {
  const c = cases.none!;
  const give = (h: string): Uint8Array | null => (h === registryHash ? registryBytes : null);
  const lie = (verdict: string, extras: number, version: string) => (entries: Entry[], blobs: { put: (b: string) => string }) => {
    const e = cardEntry(entries);
    const card = (e.payload as { card: { derived: { inputs: { blob: string } }; rows: Json[][] } }).card;
    const inputs = JSON.parse(new TextDecoder().decode(wb.session(c.id).blobs.get(card.derived.inputs.blob))) as { output: { verdict: string; extras: number; registry_version: string } };
    inputs.output = { verdict, extras, registry_version: version };
    card.derived.inputs = { ...card.derived.inputs, blob: blobs.put(canonical(inputs as unknown as Json)) } as never;
    card.rows = [[verdict, extras, version]];
    // the stage's recorded output agrees with the lie too
    const fin = entries.find((x) => x.type === "stage.finished" && x.seq > e.seq && (x.payload as { stage: string }).stage === e.stage)!;
    const text = canonical(inputs.output as unknown as Json);
    (fin.payload as { output: unknown }).output = { blob: blobs.put(text), bytes: new TextEncoder().encode(text).length };
  };
  // a lie the shape alone shows: an exercise verdict with extras
  const shape = forged(c.id, lie("exercise", 2, registryHash));
  try { expect(verifyMatch(shape, (h) => (h === registryHash ? registryBytes : null))).toMatchObject({ ok: false }); } finally { rmSync(shape, { recursive: true, force: true }); }
  // a lie of the registry's version, which the lock names
  const version = forged(c.id, lie("not-exercise", 3, "b".repeat(64)));
  try {
    const r = verifyMatch(version);
    expect(r.ok).toBe(false);
    expect(r.problem).toContain("registry");
  } finally { rmSync(version, { recursive: true, force: true }); }
  // a lie that passes every shape and relation (partial, 2 extras: the descriptor has 3 values) is caught only by running the match again over the registry's bytes
  const quiet = forged(c.id, lie("partial", 2, registryHash));
  try {
    expect(verifyMatch(quiet).ok).toBe(true);
    const r = verifyMatch(quiet, give);
    expect(r.ok).toBe(false);
    expect(r.problem).toContain("recomputed");
  } finally { rmSync(quiet, { recursive: true, force: true }); }
});

test("FORGERY: a descriptor that is not the case's own start, and an output with a key more, are caught; a registry's bytes that are not its hash are refused", () => {
  const c = cases.partial!;
  const other = forged(c.id, (entries, blobs) => {
    const card = (cardEntry(entries).payload as { card: { derived: { inputs: { blob: string } } } }).card;
    const inputs = JSON.parse(new TextDecoder().decode(wb.session(c.id).blobs.get(card.derived.inputs.blob))) as { descriptor: Descriptor };
    inputs.descriptor.hosts = ["ws-elsewhere"];
    card.derived.inputs = { ...card.derived.inputs, blob: blobs.put(canonical(inputs as unknown as Json)) } as never;
  });
  try { expect(verifyMatch(other).problem).toContain("descriptor"); } finally { rmSync(other, { recursive: true, force: true }); }
  const extra = forged(c.id, (entries, blobs) => {
    const card = (cardEntry(entries).payload as { card: { derived: { inputs: { blob: string } } } }).card;
    const inputs = JSON.parse(new TextDecoder().decode(wb.session(c.id).blobs.get(card.derived.inputs.blob))) as { output: Record<string, unknown> };
    inputs.output.exercise = "EXR-101";
    card.derived.inputs = { ...card.derived.inputs, blob: blobs.put(canonical(inputs as unknown as Json)) } as never;
  });
  try { expect(verifyMatch(extra).problem).toContain("exercise"); } finally { rmSync(extra, { recursive: true, force: true }); }
  expect(verifyMatch(dirOf(c.id), () => new TextEncoder().encode("exercises: []")).ok).toBe(false);
});

test("the verify command checks a deconfliction case and recomputes its match from the setup's registry file; it prints one line", () => {
  const c = cases.exercise!;
  const r = Bun.spawnSync([process.execPath, "run", join(import.meta.dir, "..", "..", "src", "cli", "verify.ts"), dirOf(c.id), "--config", built.config], { stdout: "pipe", stderr: "pipe", env: cleanEnv(join(tmp, "home")) });
  const out = r.stdout.toString();
  expect({ code: r.exitCode, line: out.split("\n").find((l) => l.startsWith("match:")) }).toEqual({ code: 0, line: "match: ok, 1 card checked" });
});
