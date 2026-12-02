// The seed script's size: a script that would be over the manifest file limit is written compact (shared templates), and split over part files when even
// that is over it; the turns read back are the turns the plain script has. Synthetic only; the gated test (HARDENED_BIG=1) builds the real size under a fresh temporary folder.
import { afterAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { readFileSync, readdirSync } from "node:fs";
import type { PublicTask } from "pivot/synth/truth";
import { expandTurns } from "../../src/agents/providers/script-expand";
import { buildSetup } from "../../src/synth/build";
import { SEED_FILE_MAX, seedScript, seedScriptFiles } from "../../src/synth/seed-script";
import { SynthRefused } from "../../src/synth/setup";
import { scratchDir } from "../helpers/scratch";

const pivotTitle = (id: string): string | null => `Title of ${id}`;
const pivotTo = (id: string): string | null => `to-${id}`;
const item = (i: number): PublicTask => ({
  storyline: `q-${String(i).padStart(5, "0")}`, case_type: "alert-triage", title: `Alerts for ${i % 2 === 0 ? "host" : "address"} ${i}`,
  question: `Is the alert group for the entity number ${i} a real threat, and what should the first responder do about it today?`,
  starting: [{ type: "alert", value: `a-${i}` }, i % 2 === 0 ? { type: "host", value: `srv-${i}` } : { type: "ip", value: `192.0.2.${i % 250}` }],
  window: { from: "2026-10-01T00:00:00Z", to: i % 7 === 0 ? null : "2026-10-02T00:00:00Z" }, want: "disposition", seed_route: [],
});
const items = (n: number): PublicTask[] => Array.from({ length: n }, (_, i) => item(i));
const parse = (t: string): { id: string; part_of?: string; templates?: Record<string, unknown[]>; turns: unknown[] } => Bun.YAML.parse(t) as never;
const sizeOf = (t: string): number => Buffer.byteLength(t);

test("a small list is one plain file, the very text seedScript makes", () => {
  const files = seedScriptFiles([], pivotTitle, pivotTo, null, items(10));
  expect(files.map((f) => f.name)).toEqual(["synth-seed.yaml"]);
  expect(files[0]!.text).toBe(seedScript([], pivotTitle, pivotTo, null, items(10)));
});

test("a list whose plain script is over the limit is written compact, under the file limit with margin, and reads back as the same turns", () => {
  const triage = items(1500);
  const plain = seedScript([], pivotTitle, pivotTo, null, triage);
  expect(sizeOf(plain)).toBeGreaterThan(1_048_576);
  const files = seedScriptFiles([], pivotTitle, pivotTo, null, triage);
  expect(files.length).toBe(1);
  expect(sizeOf(files[0]!.text)).toBeLessThan(600_000);
  const p = parse(files[0]!.text);
  expect(JSON.stringify(expandTurns(p.turns, p.templates ?? {}))).toBe(JSON.stringify(parse(plain).turns));
});

test("a list too large even compact is split into part files, each under the limit, read in order as the same turns", () => {
  const triage = items(6000);
  const files = seedScriptFiles([], pivotTitle, pivotTo, null, triage);
  expect(files.length).toBeGreaterThan(1);
  expect(files.map((f) => f.name)).toEqual(files.map((_, i) => (i === 0 ? "synth-seed.yaml" : `synth-seed-${i + 1}.yaml`)));
  for (const f of files) expect(sizeOf(f.text)).toBeLessThanOrEqual(SEED_FILE_MAX);
  const parsed = files.map((f) => parse(f.text));
  expect(parsed[0]!.part_of).toBeUndefined();
  parsed.slice(1).forEach((p, i) => { expect(p.id).toBe(`synth-seed-${i + 2}`); expect(p.part_of).toBe("synth-seed"); });
  const turns = parsed.flatMap((p) => expandTurns(p.turns, p.templates ?? {}));
  expect(JSON.stringify(turns)).toBe(JSON.stringify(parse(seedScript([], pivotTitle, pivotTo, null, triage)).turns));
}, 120_000);

test("beyond the total cap the build is refused with a sentence", () => {
  let thrown: unknown = null;
  try { seedScriptFiles([], pivotTitle, pivotTo, null, items(6000), { total_max: 1_000_000 }); } catch (e) { thrown = e; }
  expect(thrown).toBeInstanceOf(SynthRefused);
  expect((thrown as Error).message).toMatch(/seed script is \d+ bytes, over the total of 1000000/);
});

// the real size: a hardened 40-user, 28-day org setup loads, and its seed files are under the limit
const BIG = process.env.HARDENED_BIG === "1";
test.skipIf(!BIG)("a hardened org setup of 40 users, 28 days and volume 0.05 builds, its seed script under 600 KB", () => {
  const tmp = scratchDir("seed-size-");
  try {
    const built = buildSetup(join(tmp, "s"), { params: { seed: 15, start: "2026-10-01", days: 28, users: 40, hosts: 40, sites: 2, volume: 0.05, scale: 50000, layout: "stack", org: true, hardened: true } as never, model: "scripted" }, null);
    const scripts = join(built.dir, "root", "scripts");
    const seeds = readdirSync(scripts).filter((f) => f.startsWith("synth-seed"));
    expect(seeds.length).toBeGreaterThan(0);
    for (const f of seeds) expect(readFileSync(join(scripts, f)).length).toBeLessThan(600_000);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}, 900_000);
afterAll(() => undefined);
