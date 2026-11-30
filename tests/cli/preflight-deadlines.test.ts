// Slice 20: preflight says what the loops' deadlines are (none: nothing is printed), and that a lapse only notifies.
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

test("preflight lists the declared deadlines, by how they start, and what a lapse does", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "preflight-dl-"));
  dirs.push(tmp);
  const root = join(tmp, "sample");
  copySample(root);
  makeSampleData(join(root, "data"));
  const config = join(tmp, "config.yaml");
  writeFileSync(config, [`data_dir: ${join(tmp, "data")}`, "roots:", `  - { path: ${JSON.stringify(root)}, trusted: true, credentials: [] }`, ""].join("\n"));
  const by = (r: { checks: { name: string; level: string; detail: string }[] }) => r.checks.filter((c) => c.name === "deadlines");
  expect(by(await preflight(["--config", config, "--no-question"], { env: {}, home: tmp, repoRoot: REPO }))).toEqual([]);
  writeFileSync(join(root, "loops", "weekly.yaml"), JSON.stringify({
    kind: "loop", id: "weekly", title: "Weekly", version: 1, profile: "investigation", entry: "frame", outputs: { findings: { from: "findings" } },
    stages: [{ id: "frame", title: "Frame", order: 1, runs: "agent", role: "frame", tools: [], schema: "frame-output", model: { provider: "scripted", model: "sample-run", effort: null }, on_pass: null, on_fail: null }],
    deadlines: [{ id: "a", starts: "fired", within: "2d", product: { kind: "assessment" } }, { id: "b", starts: { signed: "frame" }, within: "12h", product: { kind: "assessment" } }],
  }));
  expect(by(await preflight(["--config", config, "--no-question"], { env: {}, home: tmp, repoRoot: REPO }))).toEqual([
    { name: "deadlines", level: "ok", detail: "2 declared in 1 loop (1 start at a firing, 1 at a signed gate); within 1 minute to 400 days; a lapse notifies through a declared handoff and signs, publishes and closes nothing" },
  ]);
});
