// Slice 21, Task 4: `synth claims --plant N` (a person's command, synthetic only). It reads the open POA&M items of the setup's register store and the lake's weekly scan rows (public),
// writes the public `claims.json` (key, claimant, instant: what the `register.claim` source reads) and records for each claim `true` or `false` ONLY in `<data>/synth-truth/`: a claim is true
// when the lake holds no critical finding for the item's hosts between the item's opening and the claim's instant. Nothing of the truth is in claims.json. A TINY stack setup; synthetic only.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TINY_PARAMS } from "pivot/synth/params";
import { keyOf } from "../../src/core/register";
import type { RegisterBody } from "../../src/core/register";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import type { Config } from "../../src/modules/config";
import { claimsProblem, CLAIMS_MAX } from "../../src/pipeline/register-events";
import { buildSetup } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { synthClock } from "../../src/synth/clock";
import { synthClaims } from "../../src/synth/claims";
import { setupOf } from "../../src/synth/setup";
import type { SynthContext } from "../../src/synth/setup";
import { readClaims } from "../../src/synth/events";

const STACK = { ...TINY_PARAMS, days: 21, layout: "stack" as const };
let tmp: string;
let built: Built;
const configOf = (): Config => loadConfig({ path: built.config, env: {}, home: join(tmp, "home") });
function ctxOf(): { ctx: SynthContext; out: string[]; err: string[] } {
  const config = configOf();
  const { dir, setup } = setupOf(config);
  const out: string[] = [], err: string[] = [];
  return { ctx: { config, dir, setup, human: { kind: "human", id: config.user }, io: { log: (l) => out.push(l), error: (l) => err.push(l) } }, out, err };
}
beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), "synth-claims-"));
  mkdirSync(join(tmp, "home"));
  built = buildSetup(join(tmp, "setup"), { params: STACK, model: "scripted" }, null);
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const claimsFile = (): string => join(built.dir, "claims.json");
const truthFile = (): string => join(configOf().data_dir, "synth-truth", "claims.json");

let seq = 0;
/** A POA&M item opened in the store, as a settled request would have made it, from an invented source case. */
function open(entities: string[], at: string, control = "critical-findings"): string {
  const c = configOf();
  const wb = Workbench.open(c.data_dir, { synthetic: true, store: c.cases.store, memory: c.memory.store, onError: () => {} });
  try {
    seq++;
    const subject = { control, entities };
    const body: RegisterBody = { subject, owner: ["security-manager"], reason: "patch within the month", expiry: "2026-11-15T00:00:00.000Z", conditions: ["patch"], at };
    return wb.registers.enter({ case: "CASE-1", seq, hash: seq.toString(16).padStart(64, "0") }, { id: `run-1/open-poam/${seq}`, decl: "open-poam", register: "poam", op: "open", option: "mitigate", key: keyOf(subject), body }).entry.id;
  } finally { wb.close(); }
}

test("it refuses before a clock is started, with no open item, and for a count outside 1 to 16", async () => {
  const a = ctxOf();
  expect(await synthClaims(a.ctx, { plant: 1 })).toBe(1);
  expect(a.err.join("\n")).toMatch(/no simulated clock/);
  synthClock(ctxOf().ctx, { sub: "start", at: "2026-10-01" });
  synthClock(ctxOf().ctx, { sub: "advance", to: "2026-10-14T00:00:00Z" });
  const b = ctxOf();
  expect(await synthClaims(b.ctx, { plant: 1 })).toBe(1);
  expect(b.err.join("\n")).toMatch(/no open plan-of-action item/);
  for (const n of [0, 17]) { const c = ctxOf(); expect(await synthClaims(c.ctx, { plant: n })).toBe(1); expect(c.err.join("\n")).toMatch(/1 to 16/); }
  expect(existsSync(claimsFile())).toBe(false);
});

test("it plants a claim for each open item at the clock's later instants, and the truth is the lake's: true only when the hosts hold no critical finding between opening and claim", async () => {
  // the lake's critical scans: srv-app01 on 10-01, 10-07 and 10-15, srv-bak01 on 10-08 (a TINY stack setup's weekly scan)
  const a = open(["srv-app01"], "2026-10-06T12:00:00.000Z");
  const b = open(["srv-bak01"], "2026-10-13T12:00:00.000Z");
  void a; void b;
  const keyA = keyOf({ control: "critical-findings", entities: ["srv-app01"] }), keyB = keyOf({ control: "critical-findings", entities: ["srv-bak01"] });
  const c = ctxOf();
  expect(await synthClaims(c.ctx, { plant: 2 })).toBe(0);
  const file = JSON.parse(readFileSync(claimsFile(), "utf8")) as { format: number; claims: { key: string; claimed_by: { persona: string }; at: string }[] };
  expect(claimsProblem(file)).toBeNull();
  expect(file.claims.map((x) => x.key).sort()).toEqual([keyA, keyB].sort());
  const now = Date.parse("2026-10-14T00:00:00.000Z");
  expect(file.claims.map((x) => Date.parse(x.at)).sort()).toEqual([now + 6 * 3_600_000, now + 12 * 3_600_000]);
  expect(file.claims.every((x) => x.claimed_by.persona === "persona-sysowner")).toBe(true);
  expect(readClaims(built.dir)).toHaveLength(2);
  // the truth is beside the cases' truth, never in the public file
  const truth = JSON.parse(readFileSync(truthFile(), "utf8")) as { format: number; claims: { key: string; at: string; truth: boolean }[] };
  expect(truth.claims.map((x) => [x.key, x.truth]).sort()).toEqual([[keyA, false], [keyB, true]].sort());
  expect(readFileSync(claimsFile(), "utf8")).not.toMatch(/true|false|truth/);
  expect(c.out.join("\n")).toMatch(/planted 2 claims/);
});

test("a second plant claims only the items with no pending claim; a claim of an item whose control has no truth rule is refused with a sentence", async () => {
  const c = ctxOf();
  expect(await synthClaims(c.ctx, { plant: 2 })).toBe(1);
  expect(c.err.join("\n")).toMatch(/no open plan-of-action item without a claim/);
  open(["h1.example"], "2026-10-13T18:00:00.000Z", "sensor-coverage");
  const d = ctxOf();
  expect(await synthClaims(d.ctx, { plant: 1 })).toBe(1);
  expect(d.err.join("\n")).toMatch(/sensor-coverage has no truth rule/);
  expect(readClaims(built.dir)).toHaveLength(2);
});

test("the file holds at most 200 claims: at the cap a plant is refused", async () => {
  const claims = Array.from({ length: CLAIMS_MAX }, (_, i) => ({ key: `critical-findings.${String(i).padStart(12, "0")}`, claimed_by: { persona: "persona-sysowner" }, at: new Date(Date.UTC(2026, 9, 14) + i * 60_000).toISOString() }));
  writeFileSync(claimsFile(), JSON.stringify({ format: 1, claims }));
  open(["srv-db01"], "2026-10-13T20:00:00.000Z");
  const c = ctxOf();
  expect(await synthClaims(c.ctx, { plant: 1 })).toBe(1);
  expect(c.err.join("\n")).toMatch(/at most 200 claims/);
  expect(readClaims(built.dir)).toHaveLength(CLAIMS_MAX);
});
