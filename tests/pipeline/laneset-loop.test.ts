// Lane sets in a loop: `laneset: <id>` is a component of the loop, so it is in the lock and the hash; a loop without it is as it was.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BlobStore } from "../../src/core/blobs";
import { Ledger } from "../../src/core/ledger";
import { loadRegistry } from "../../src/modules/registry-record";
import { loadLoops } from "../../src/pipeline/loops";
import type { LoopCatalog } from "../../src/pipeline/loops";
import { copySample } from "../helpers/sample-root";

let dir: string;
let root: string;
let chain: Ledger;
let content: BlobStore;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "laneset-loop-"));
  root = join(dir, "sample");
  copySample(root);
  chain = Ledger.open(join(dir, "chain.db"), "workbench");
  content = new BlobStore(join(dir, "blobs"));
});
afterEach(() => { chain.close(); rmSync(dir, { recursive: true, force: true }); });

const catalog = (): LoopCatalog => {
  const registry = loadRegistry([{ path: root, trusted: true, credentials: [] }], { chain, content });
  return loadLoops(registry, { registry, content, chain, trusted: [root], output: () => null }, { max_depth: 2, max_children: 8 });
};
const inline = { id: "frame", title: "frame", order: 1, runs: "agent", role: "frame", tools: [], schema: "frame-output", model: { provider: "scripted", model: "sample-run", effort: null }, on_pass: null, on_fail: null };
const writeLoop = (id: string, over: Record<string, unknown> = {}): void => {
  mkdirSync(join(root, "loops"), { recursive: true });
  writeFileSync(join(root, "loops", `${id}.yaml`), JSON.stringify({ kind: "loop", id, title: id, version: 1, profile: "investigation", entry: "frame", stages: [inline], ...over }));
};
const setFile = (name: string): string => join(root, "context", "lanesets", `${name}.yaml`);
const hashOf = (id: string): string => catalog().current(id)!.pipeline.hash;

test("a loop that names a lane set locks it as a component and carries it", () => {
  writeLoop("styled", { laneset: "phishing" });
  const loop = catalog().current("styled")!;
  const item = loop.lock.items.find((i) => i.kind === "laneset")!;
  expect(item).toMatchObject({ stage: "*", id: "phishing", source: "root" });
  expect(loop.pipeline.laneset!.lanes.map((l) => l.id)).toEqual(["delivery", "interaction", "payload", "impact"]);
  expect(loop.manifest.laneset).toBe("phishing");
  // the lock rebuilt from the content store has the set too
  const again = catalog().fromLock(loop.lock);
  expect(typeof again).not.toBe("string");
  expect(typeof again === "string" ? null : again.pipeline.laneset).toEqual(loop.pipeline.laneset!);
});

test("changing the set changes the loop's hash; a loop without a set hashes as before, whatever sets exist", () => {
  writeLoop("plain");
  writeLoop("styled", { laneset: "phishing" });
  const plain = hashOf("plain");
  const before = hashOf("styled");
  expect(before).not.toBe(plain);
  expect(catalog().current("plain")!.lock.items.some((i) => i.kind === "laneset")).toBe(false);
  expect(catalog().current("plain")!.manifest.laneset).toBeUndefined();
  writeFileSync(setFile("phishing"), readFileSync(setFile("phishing"), "utf8").replace("Who opened, clicked or replied, and when.", "Who opened or clicked, and when."));
  expect(hashOf("styled")).not.toBe(before);
  // a loop that names another set, and the plain loop, are untouched by that edit
  expect(hashOf("plain")).toBe(plain);
  writeLoop("styled2", { laneset: "insider" });
  expect(hashOf("styled2")).not.toBe(hashOf("styled"));
  expect(hashOf("plain")).toBe(plain);
});

test("a loop naming a set that is not loaded, or a set that is bad, is not usable and says which field", () => {
  writeLoop("nowhere", { laneset: "missing" });
  expect(catalog().current("nowhere")).toBeNull();
  expect(catalog().problems("nowhere").join(" ")).toContain('laneset "missing" is not loaded');
  writeFileSync(join(root, "context", "lanesets", "bad.yaml"), "kind: laneset\nid: bad\ntitle: Bad\nversion: 1\nlanes:\n  - id: a\n    title: A\n");
  writeLoop("broken", { laneset: "bad" });
  expect(catalog().current("broken")).toBeNull();
  expect(catalog().problems("broken").join(" ")).toContain("lanes[0]");
  expect(catalog().problems("broken").join(" ")).toContain("goal");
});

test("the unknown-device sample loop names its set; the investigation loop names none", () => {
  const c = catalog();
  expect(c.current("unknown-device")!.manifest.laneset).toBe("unknown-device");
  expect(c.current("investigation")!.manifest.laneset).toBeUndefined();
  expect(c.current("investigation")!.pipeline.laneset).toBeUndefined();
  for (const id of ["phishing", "unknown-device", "insider", "forensic-exam"]) {
    writeLoop(`t-${id}`, { laneset: id });
    expect(catalog().current(`t-${id}`)).not.toBeNull();
  }
});
