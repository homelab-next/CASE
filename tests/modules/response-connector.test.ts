// The response connector (slice 25, invariant 2): one connector, the simulator, which refuses any context that is not a synthetic effects setup on a simulated clock, naming an exact target of the
// public inventory. A test per clause, in a hand-made setup folder and in folders that only look like one. Synthetic only; no network, no real system.
import { Database } from "bun:sqlite";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterEach, expect, test } from "bun:test";
import { LAKE_KIND } from "pivot/synth/format";
import { ActionStore } from "../../src/core/actstore";
import { loadConfig } from "../../src/modules/config";
import { CONNECTORS } from "../../src/modules/response/connector";
import type { ActionKind, ResponseContext } from "../../src/modules/response/connector";
import { SimulatorConnector } from "../../src/modules/response/simulator";
import { ACCOUNTS, HOSTS, makeConnectorSetup } from "../helpers/effect-world";
import { NO_CHECK } from "../helpers/no-check";

const dirs: string[] = [];
const stores: ActionStore[] = [];
afterEach(() => { for (const s of stores.splice(0)) s.close(); for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const NOW = "2026-10-02T09:00:00.000Z";
const CLOCK = { mode: "sim", start: "2026-10-01T00:00:00.000Z" };
const REPO = join(import.meta.dir, "..", "..");

function setup(over: { params?: Record<string, unknown> } = {}): { dir: string; config: ReturnType<typeof loadConfig> } {
  const dir = mkdtempSync(join(tmpdir(), "response-")); dirs.push(dir);
  const file = makeConnectorSetup(dir, over);
  return { dir, config: loadConfig({ path: file, env: {}, home: dir }) };
}
function ctx(s: { dir: string; config: ReturnType<typeof loadConfig> }, over: Partial<ResponseContext> = {}, synthetic = true): ResponseContext {
  const store = ActionStore.open(s.config.actions.store, { synthetic, now: () => NOW }); stores.push(store);
  return { config: s.config, store, clock: CLOCK, request: { kind: "isolate_host", target: HOSTS[0]! }, ...over };
}
const sim = new SimulatorConnector();

test("exactly one connector exists, the simulator; it says it is simulated, and takes the two kinds", () => {
  expect(CONNECTORS).toHaveLength(1);
  expect(CONNECTORS[0]).toBeInstanceOf(SimulatorConnector);
  expect({ id: sim.id, simulated: sim.simulated, kinds: sim.kinds() }).toEqual({ id: "simulator", simulated: true, kinds: ["isolate_host", "disable_account"] });
});

test("a synthetic effects setup on a simulated clock, a stamped store and an exact inventory target is accepted", () => {
  const s = setup();
  expect(sim.refusal(ctx(s))).toBeNull();
  expect(sim.refusal(ctx(s, { request: { kind: "disable_account", target: ACCOUNTS[0]! } }))).toBeNull();
  // with no request the refusal asks about the setup alone
  expect(sim.refusal(ctx(s, { request: null }))).toBeNull();
});

test("a configuration with no synth.json beside it, or one that is not a setup of this format, is refused: removed, aliased, forged", () => {
  const sentence = "synthetic setup";
  // a folder that is not a setup at all
  const plain = mkdtempSync(join(tmpdir(), "response-plain-")); dirs.push(plain);
  mkdirSync(join(plain, "data"));
  writeFileSync(join(plain, "config.yaml"), "data_dir: ./data\nroots: []\n");
  const pc = loadConfig({ path: join(plain, "config.yaml"), env: {}, home: plain });
  expect(sim.refusal({ config: pc, store: null, clock: CLOCK, request: null })).toContain(sentence);
  // the marker removed; the marker under an alias spelling; the marker a folder; an empty file; the wrong format; a forged body
  const cases: [string, (dir: string) => void][] = [
    ["removed", (d) => rmSync(join(d, "synth.json"))],
    ["upper case", (d) => renameSync(join(d, "synth.json"), join(d, "SYNTH.json"))],
    ["mixed case", (d) => renameSync(join(d, "synth.json"), join(d, "Synth.json"))],
    ["padded", (d) => renameSync(join(d, "synth.json"), join(d, "synth.json "))],
    ["backup", (d) => renameSync(join(d, "synth.json"), join(d, "synth.json.bak"))],
    ["a folder", (d) => { rmSync(join(d, "synth.json")); mkdirSync(join(d, "synth.json")); }],
    ["empty", (d) => writeFileSync(join(d, "synth.json"), "")],
    ["not json", (d) => writeFileSync(join(d, "synth.json"), "synthetic")],
    ["format 2", (d) => writeFileSync(join(d, "synth.json"), readFileSync(join(d, "synth.json"), "utf8").replace('"format":1', '"format":2'))],
    ["format a string", (d) => writeFileSync(join(d, "synth.json"), readFileSync(join(d, "synth.json"), "utf8").replace('"format":1', '"format":"1"'))],
    ["synthetic true only", (d) => writeFileSync(join(d, "synth.json"), '{"synthetic":true}')],
    ["effects a string", (d) => writeFileSync(join(d, "synth.json"), readFileSync(join(d, "synth.json"), "utf8").replace('"effects":true', '"effects":"true"'))],
    ["effects on the generic layout", (d) => writeFileSync(join(d, "synth.json"), readFileSync(join(d, "synth.json"), "utf8").replace('"layout":"stack",', ""))],
  ];
  for (const [name, mutate] of cases) {
    const s = setup();
    const c = ctx(s);
    mutate(s.dir);
    const config = loadConfig({ path: join(s.dir, "config.yaml"), env: {}, home: s.dir });
    expect(sim.refusal({ ...c, config }), name).toContain(sentence);
  }
});

test("a setup that did not record effects is refused", () => {
  const s = setup();
  const c = ctx(s);
  const j = JSON.parse(readFileSync(join(s.dir, "synth.json"), "utf8")) as { params: Record<string, unknown> };
  delete j.params.effects;
  writeFileSync(join(s.dir, "synth.json"), JSON.stringify(j));
  expect(sim.refusal({ ...c, config: loadConfig({ path: join(s.dir, "config.yaml"), env: {}, home: s.dir }) })).toContain("did not record effects");
});

test("a lake that is not a synthetic lake (no lake, no catalog, another kind, an alias of the kind) is refused", () => {
  const sentence = "synthetic lake";
  const kinds: [string, string | null][] = [["alias upper", LAKE_KIND.toUpperCase()], ["padded", `${LAKE_KIND} `], ["another", "trino-lake"], ["empty", ""]];
  for (const [name, kind] of kinds) {
    const s = setup();
    const c = ctx(s);
    const db = new Database(join(s.dir, "lake.sqlite"), { readwrite: true });
    db.run("UPDATE _lake_meta SET value = ? WHERE key = 'kind'", [kind]);
    db.close();
    expect(sim.refusal(c), name).toContain(sentence);
  }
  const noCatalog = setup(); const c1 = ctx(noCatalog);
  const db = new Database(join(noCatalog.dir, "lake.sqlite"), { readwrite: true }); db.run("DROP TABLE _lake_meta"); db.close();
  expect(sim.refusal(c1)).toContain(sentence);
  const none = setup(); const c2 = ctx(none);
  rmSync(join(none.dir, "lake.sqlite"));
  expect(sim.refusal(c2)).toContain(sentence);
  const empty = setup(); const c3 = ctx(empty);
  writeFileSync(join(empty.dir, "lake.sqlite"), "");
  expect(sim.refusal(c3)).toContain(sentence);
});

test("a store that is missing or not stamped synthetic is refused", () => {
  const s = setup();
  expect(sim.refusal(ctx(s, { store: null }))).toContain("stamped synthetic");
  const real = setup();
  expect(sim.refusal(ctx(real, {}, false))).toContain("stamped synthetic");
});

test("a case that does not run on a simulated clock is refused: none, wall, an alias, a malformed start, an extra key", () => {
  const s = setup();
  for (const clock of [null, undefined, {}, { mode: "wall" }, { mode: "SIM", start: CLOCK.start }, { mode: "sim " , start: CLOCK.start }, { mode: "sim" }, { mode: "sim", start: "2026-10-01" }, { mode: "sim", start: "2026-10-01T00:00:00Z" }, { ...CLOCK, extra: 1 }, "sim", 1, []]) {
    expect(sim.refusal(ctx(s, { clock })), JSON.stringify(clock)).toContain("simulated clock");
  }
});

test("a target must be the exact spelling of the lake's public inventory, for the kind's own type; every alias is refused with a sentence", () => {
  const s = setup();
  const ask = (kind: unknown, target: unknown): string | null => sim.refusal(ctx(s, { request: { kind, target } as never }));
  for (const host of HOSTS) expect(ask("isolate_host", host)).toBeNull();
  for (const user of ACCOUNTS) expect(ask("disable_account", user)).toBeNull();
  const hostAliases = ["SRV-01.EXAMPLE", "Srv-01.example", " srv-01.example", "srv-01.example ", "srv-01.example.", "srv-01", "srv-01.example.example", "192.0.2.10", "1", "", "srv-01.example​", "srv​-01.example", "srv-01.exampIe", "ｓrv-01.example", "srv-01.example\n", "example\\srv-01", "srv-01@example", 1, null, ["srv-01.example"], { value: "srv-01.example" }];
  for (const a of hostAliases) expect(ask("isolate_host", a), JSON.stringify(a)).toContain("public inventory");
  const accountAliases = ["Alice", "ALICE", " alice", "alice ", "alice.", "alice@example.org", "example\\alice", "ａlice", "al1ce", "", 2, null];
  for (const a of accountAliases) expect(ask("disable_account", a), JSON.stringify(a)).toContain("public inventory");
  // the kind's own type: an account named for a host, a host named for an account
  expect(ask("isolate_host", "alice")).toContain("public inventory");
  expect(ask("disable_account", HOSTS[0])).toContain("public inventory");
  // an unknown kind, or one in another spelling
  for (const kind of ["isolate_hosts", "Isolate_host", "isolate_host ", "restart_host", "delete_account", "", null, 1]) expect(ask(kind, HOSTS[0]), JSON.stringify(kind)).toContain("kind");
});

test("the target state is a fold of the store; a host and an account of the same spelling are different things", async () => {
  const s = setup();
  const c = ctx(s, { request: { kind: "isolate_host", target: HOSTS[0]! } });
  const store = c.store!;
  expect(sim.targetState("isolate_host", HOSTS[0]!, store.state)).toBe("reachable");
  expect(sim.targetState("disable_account", ACCOUNTS[0]!, store.state)).toBe("enabled");
  const r = await sim.execute(c);
  expect(r).toEqual({ result: "accepted", reason: null, before: "reachable", after: "isolated" });
  // the connector does not write the store: the person's stage does; the store is entered here as that stage would
  (store as ActionStore).enter({ case: "case-1", seq: 3, hash: "c".repeat(64) }, { kind: "isolate_host", target: HOSTS[0]!, at: NOW, actor: "synth-person" }, NO_CHECK);
  expect(sim.targetState("isolate_host", HOSTS[0]!, store.state)).toBe("isolated");
  expect(sim.targetState("disable_account", HOSTS[0]!, store.state)).toBe("enabled");
  expect(sim.targetState("isolate_host", HOSTS[1]!, store.state)).toBe("reachable");
  // a repeat of the same kind and target is refused, saying what it is
  expect(await sim.execute(c)).toEqual({ result: "refused", reason: "already isolated", before: "isolated", after: "isolated" });
  const d = await sim.execute(ctx(s, { request: { kind: "disable_account", target: ACCOUNTS[0]! } }));
  expect(d).toEqual({ result: "accepted", reason: null, before: "enabled", after: "disabled" });
});

test("execute refuses a context the connector refuses, with the sentence, and reports no beat: the result holds only the answer and the target's state", async () => {
  const s = setup();
  const bad = await sim.execute(ctx(s, { clock: null }));
  expect(bad.result).toBe("refused");
  expect(bad.reason).toContain("simulated clock");
  expect(bad.before).toBeNull();
  expect(bad.after).toBeNull();
  const ok = await sim.execute(ctx(s));
  expect(Object.keys(ok).sort()).toEqual(["after", "before", "reason", "result"]);
  expect((await sim.execute(ctx(setup(), {}, false))).result).toBe("refused");
});

// ---------- no real-system path ----------
const SRC = join(REPO, "src");
const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : /\.ts$/.test(e.name) ? [join(d, e.name)] : []));
const ACTING = ["modules/response", "core/effects.ts", "core/actguards.ts", "core/actstore.ts", "modules/effects-world.ts", "modules/effect-table.ts"].flatMap((p) => (p.endsWith(".ts") ? [join(SRC, p)] : files(join(SRC, p))));

test("the acting modules import no network connector, no process or socket module, and call no fetch, spawn or server", () => {
  expect(ACTING.length).toBeGreaterThanOrEqual(8);
  const banned = [/from "node:(net|http|https|http2|dgram|tls|child_process|dns|cluster|worker_threads|inspector)"/, /from "(net|http|https|child_process)"/, /from "\.\.?\/(\.\.\/)?connectors/, /from "pivot\/(run|service)/, /\bfetch\s*\(/, /\bBun\.(spawn|spawnSync|connect|listen|serve|\$)\b/, /\bWebSocket\b/, /\bXMLHttpRequest\b/, /\bprocess\.binding\b/, /\beval\s*\(/];
  for (const f of ACTING) {
    const text = readFileSync(f, "utf8").split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
    for (const re of banned) expect(re.test(text), `${relative(REPO, f)} ${re}`).toBe(false);
  }
});

test("exactly one class implements ResponseConnector in the whole source, and the simulator reads neither the effect table nor the world", () => {
  const implementers = files(SRC).filter((f) => /\bimplements\s+ResponseConnector\b/.test(readFileSync(f, "utf8"))).map((f) => relative(REPO, f));
  expect(implementers).toEqual(["src/modules/response/simulator.ts"]);
  // the action host (host.ts) is the execute stage's writer, on the effect fence's allow-list (tests/modules/effect-fence.test.ts); the connector, the simulator and the refusals stay clean
  for (const f of files(join(SRC, "modules", "response")).filter((x) => !x.endsWith("host.ts"))) {
    const text = readFileSync(f, "utf8");
    expect(/effect-table|effects-world|effectState|rowEffects|lake-base|effects\.json/.test(text), relative(REPO, f)).toBe(false);
  }
});
