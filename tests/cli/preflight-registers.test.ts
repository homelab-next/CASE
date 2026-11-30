// Slice 21: preflight says which loops declare register clauses, their caps, and that only a person's passed gate writes (none declared: nothing is printed);
// a clause that names no option of the decision gate, or one whose expiry does not fit its op, makes the loop unusable with a sentence.
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeSampleData } from "../../scripts/make-sample-data";
import { preflight } from "../../src/cli/preflight";
import { copySample } from "../helpers/sample-root";

const REPO = join(import.meta.dir, "..", "..");
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

const MODEL = { provider: "scripted", model: "sample-run", effort: null };
const loop = (registers: unknown[]) => JSON.stringify({
  kind: "loop", id: "decide", title: "Decide", version: 1, profile: "investigation", entry: "frame", outputs: { findings: { from: "findings" } },
  stages: [
    { id: "frame", title: "Frame", order: 1, runs: "agent", role: "frame", tools: [], schema: "frame-output", model: MODEL, on_pass: "assemble", on_fail: null },
    { id: "assemble", title: "Assemble", order: 2, phase: "analysis", runs: "agent", role: "assemble", gate: null, reviews: false, product: "decision-record", tools: ["list_cards", "read_card", "propose_options", "propose_narrative", "propose_assessment"], schema: "assemble-output", model: MODEL, on_pass: "checks", on_fail: "frame" },
    { id: "checks", title: "Checks", order: 3, runs: "script", role: "checks", gate: null, reviews: true, tools: [], schema: null, model: null, on_pass: "publish", on_fail: "assemble" },
    {
      id: "publish", title: "Publish", order: 4, runs: "agent", role: "publish", gate: "publish", reviews: false, tools: [], schema: "publish-output", model: MODEL, on_pass: null, on_fail: "assemble",
      signers: { seats: ["security-manager"], quorum: 1, sod: [] },
      decision: { variant: "risk", options: [{ id: "accept", title: "Accept", conditions: "none", expiry: "required" }, { id: "avoid", title: "Avoid", conditions: "none", expiry: "none" }] },
    },
  ],
  registers,
});

async function checks(registers: unknown[] | null): Promise<{ name: string; level: string; detail: string }[]> {
  const tmp = mkdtempSync(join(tmpdir(), "preflight-reg-"));
  dirs.push(tmp);
  const root = join(tmp, "sample");
  copySample(root);
  makeSampleData(join(root, "data"));
  const config = join(tmp, "config.yaml");
  writeFileSync(config, [`data_dir: ${join(tmp, "data")}`, "roots:", `  - { path: ${JSON.stringify(root)}, trusted: true, credentials: [] }`, ""].join("\n"));
  if (registers !== null) writeFileSync(join(root, "loops", "decide.yaml"), loop(registers));
  const r = await preflight(["--config", config, "--no-question"], { env: {}, home: tmp, repoRoot: REPO });
  return r.checks.filter((c) => c.name === "registers" || (c.name === "loops" && c.level === "fail"));
}

test("preflight prints a registers line with the caps for a loop that declares a clause, and nothing for one that declares none", async () => {
  expect((await checks(null)).filter((c) => c.name === "registers")).toEqual([]);
  const clause = { id: "waive", register: "exceptions", op: "grant", on_option: "accept", subject: "inputs" };
  expect((await checks([clause])).filter((c) => c.name === "registers")).toEqual([{
    name: "registers", level: "ok",
    detail: "1 clause in 1 loop; written only at a publish gate a person passes (a persona only in a synthetic setup); per entry 16 entities, 8 conditions, 4096 bytes; per key 32 versions; per register 2000 entries; 200 in a bound snapshot",
  }]);
});

test("a clause that does not fit its gate makes the loop unusable, with its sentence", async () => {
  const clause = { id: "waive", register: "exceptions", op: "grant", on_option: "accept", subject: "inputs" };
  const says = async (rs: unknown[], what: string): Promise<boolean> => (await checks(rs)).some((c) => c.level === "fail" && c.detail.includes(what));
  expect(await says([{ ...clause, on_option: "nope" }], "nope is not an option of the decision gate")).toBe(true);
  expect(await says([{ ...clause, on_option: "avoid" }], "grant needs an option whose expiry is required")).toBe(true);
  expect(await says([clause, { ...clause }], "declared twice")).toBe(true);
  expect(await says(["a", "b", "c", "d", "e"].map((id) => ({ ...clause, id })), "at most 4 registers clauses")).toBe(true);
});
