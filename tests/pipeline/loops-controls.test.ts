// Slice 21, Task 2: `controls` and `baseline` are registry kinds a loop's criterion stage names; the loop locks them by hash with the stage, and a file that cannot be used
// (25 controls, an unknown rule, no owner seat, a seat that is no seat kind, a baseline of 501 members) makes the loop unusable with a sentence. A loop's `register_reads`
// reaches its pipeline. Synthetic values only.
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BlobStore } from "../../src/core/blobs";
import { Ledger } from "../../src/core/ledger";
import { loadRegistry, recordRegistry } from "../../src/modules/registry-record";
import { loadLoops } from "../../src/pipeline/loops";

const REPO = join(import.meta.dir, "..", "..");
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

const GAP = { rule: "gap", pivot: "proxy_profile_hourly", entity: "proxy", bucket: "hour", count: "row_count", bucket_ms: 3_600_000, min: 1 };
const control = (id: string, over: Record<string, unknown> = {}) => ({ id, title: `Control ${id}`, owner_seat: "security-manager", severity: "high", test: GAP, ...over });
const controlsFile = (controls: unknown[]) => JSON.stringify({ kind: "controls", id: "stack-controls", title: "Stack controls", version: 1, controls });
const baselineFile = (n: number) => JSON.stringify({ kind: "baseline", id: "hosts-a", title: "Hosts", version: 1, declared: [{ kind: "host", members: Array.from({ length: n }, (_, i) => `h${i}.example`) }] });
const loopFile = (over: Record<string, unknown> = {}) => JSON.stringify({
  kind: "loop", id: "controls-health", title: "Controls health", version: 1, profile: "source-health", entry: "profile", register_reads: ["exceptions"],
  stages: [
    "profile",
    { id: "research", title: "Research", order: 2, phase: "collection", runs: "agent", role: "research", gate: null, reviews: false, tools: ["run_step", "list_cards", "read_card", "ask_person"], schema: "research-output", model: { provider: "scripted", model: "sample-run", effort: null }, on_pass: "criterion", on_fail: "profile" },
    { id: "criterion", title: "Criterion", order: 3, phase: "processing", runs: "script", role: "criterion", gate: null, on_pass: null, on_fail: "profile", criterion: { controls: "stack-controls", baseline: "hosts-a" } },
  ],
  outputs: { findings: { from: "findings" } }, ...over,
});

function load(files: Record<string, string>, trusted = true) {
  const tmp = mkdtempSync(join(tmpdir(), "loops-controls-"));
  dirs.push(tmp);
  const root = join(tmp, "root");
  mkdirSync(join(root, "loops"), { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(root, name), text);
  const registry = loadRegistry([{ path: join(REPO, "sample"), trusted: true, credentials: [] }, { path: join(REPO, "synth", "root"), trusted: true, credentials: [] }, { path: root, trusted, credentials: [] }]);
  const chain = Ledger.open(":memory:", "loops-controls");
  recordRegistry(registry, chain);
  const loops = loadLoops(registry, { registry, content: new BlobStore(join(tmp, "blobs")), chain, trusted: [join(REPO, "sample"), join(REPO, "synth", "root"), ...(trusted ? [root] : [])], output: () => null }, { max_depth: 2, max_children: 8, max_fan_out: 16 });
  chain.close();
  return loops.list().find((x) => x.id === "controls-health")!;
}
const GOOD = { "loops/controls-health.yaml": loopFile(), "controls.yaml": controlsFile([control("c-proxy-up")]), "baseline.yaml": baselineFile(2) };

test("a loop with a criterion stage locks the controls and the baseline by hash with the stage, and its register_reads reach the pipeline", () => {
  const l = load(GOOD);
  expect(l.problems.filter((p) => !/implicit/.test(p))).toEqual([]);
  const loop = l.loop!;
  expect(loop.manifest.register_reads).toEqual(["exceptions"]);
  expect(loop.pipeline.register_reads).toEqual(["exceptions"]);
  expect(loop.lock.register_reads).toEqual(["exceptions"]);
  const items = loop.lock.items.filter((i) => i.kind === "controls" || i.kind === "baseline");
  expect(items.map((i) => [i.stage, i.kind, i.id])).toEqual([["criterion", "baseline", "hosts-a"], ["criterion", "controls", "stack-controls"]]);
  expect(items.every((i) => /^[0-9a-f]{64}$/.test(i.hash))).toBe(true);
  expect(loop.pipeline.stages.find((s) => s.id === "criterion")).toMatchObject({ role: "criterion", criterion: { controls: "stack-controls", baseline: "hosts-a" } });
});

test("a controls file or a baseline that cannot be used makes the loop unusable, with the sentence", () => {
  const says = (files: Record<string, string>, what: RegExp): void => {
    const l = load({ ...GOOD, ...files });
    expect(l.loop).toBeNull();
    expect(l.problems.some((p) => what.test(p))).toBe(true);
  };
  says({ "controls.yaml": controlsFile(Array.from({ length: 25 }, (_, i) => control(`c-${i}`))) }, /at most 24 controls/);
  says({ "controls.yaml": controlsFile([control("c-a", { test: { rule: "weird", pivot: "p", entity: "e" } })]) }, /rule 1's kind is not one of/);
  says({ "controls.yaml": controlsFile([control("c-a", { owner_seat: undefined })]) }, /needs owner_seat/);
  says({ "controls.yaml": controlsFile([control("c-a", { owner_seat: "no-such-seat" })]) }, /owner seat "no-such-seat" is not a seat kind/);
  says({ "baseline.yaml": baselineFile(501) }, /at most 500 members/);
});

test("a clause that names no controls file, and a controls file from an untrusted root, make the loop unusable", () => {
  expect(load({ ...GOOD, "controls.yaml": "kind: note\nid: other\ntitle: Other\n" }).loop).toBeNull();
  expect(load(GOOD, false).loop).toBeNull();
});

test("register_reads names the registers the loop reads, at most two, each one a register", () => {
  expect(load({ ...GOOD, "loops/controls-health.yaml": loopFile({ register_reads: ["exceptions", "poam"] }) }).loop?.manifest.register_reads).toEqual(["exceptions", "poam"]);
  expect(load({ ...GOOD, "loops/controls-health.yaml": loopFile({ register_reads: ["systems"] }) }).loop).toBeNull();
  expect(load({ ...GOOD, "loops/controls-health.yaml": loopFile({ register_reads: ["exceptions", "poam", "exceptions"] }) }).loop).toBeNull();
});
