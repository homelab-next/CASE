// Which loop the queue counts, which pivot a loop's plan must run, which lookups an intake stage reads, and the names of the improve loop and
// the builder's profile are said by the loop and stage manifests or the configuration, not by code.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TINY_PARAMS } from "pivot/synth/params";
import { compose } from "../../src/cli/compose";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import { isQueueLoop, parseLoop, planFirstOf } from "../../src/pipeline/loops";
import { INTAKE_LOOKUPS, intakeLookups } from "../../src/pipeline/manifests";
import { loopPlanProblem } from "../../src/pipeline/plans";
import { queueCaseOf, queuedBy } from "../../src/server/queue";
import { buildSetup } from "../../src/synth/build";

let tmp: string;
beforeAll(() => { tmp = mkdtempSync(join(tmpdir(), "loop-names-")); });
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

test("a loop written before the fields is read as it was held: the triage loops by their names, nothing else", () => {
  expect([isQueueLoop({ id: "intake-triage" }), isQueueLoop({ id: "intake-triage-flow" }), isQueueLoop({ id: "investigation" })]).toEqual([true, false, false]);
  expect([planFirstOf({ id: "intake-triage" }), planFirstOf({ id: "intake-triage-flow" }), planFirstOf({ id: "investigation" })]).toEqual(["alert_to_details", "alert_to_details", null]);
  expect(isQueueLoop({ id: "intake-triage", queue: false })).toBe(false);
  expect(intakeLookups({})).toEqual(INTAKE_LOOKUPS);
  expect(intakeLookups({ intake: { register: "a", rows: "b" } })).toEqual({ register: "a", rows: "b" });
});

test("the triage loop renamed in a built setup keeps its place in the queue and its plan rule", () => {
  mkdirSync(join(tmp, "home"));
  const built = buildSetup(join(tmp, "stack"), { params: { ...TINY_PARAMS, layout: "stack" }, model: "scripted" }, null);
  const loops = join(built.dir, "root", "loops");
  const text = readFileSync(join(loops, "intake-triage.yaml"), "utf8").replace(/^id: intake-triage$/m, "id: alert-desk\nqueue: true\nplan_runs_first: alert_to_details");
  writeFileSync(join(loops, "alert-desk.yaml"), text);
  rmSync(join(loops, "intake-triage.yaml"));
  // the flow variant is left out: it names its own files
  for (const f of readdirSync(loops)) if (f === "intake-triage-flow.yaml") rmSync(join(loops, f));
  const config = loadConfig({ env: {}, home: join(tmp, "home"), repoRoot: tmp, path: join(built.dir, "config.yaml") });
  const wb = Workbench.open(config.data_dir, { onError: () => {} });
  const composed = compose(config, wb);
  try {
    const manifest = composed.deps.loops!.current("alert-desk")?.manifest;
    expect(manifest).toBeDefined();
    expect([isQueueLoop(manifest!), planFirstOf(manifest!)]).toEqual([true, "alert_to_details"]);
    expect(loopPlanProblem(planFirstOf(manifest!), { steps: [{ pivot: "address_to_asset" }] }, composed.deps.runner.registry)).toContain("alert_to_details");
    const session = wb.createCase({ title: "t", asked: "alert group q-20261101-0001 ", why: "w", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:GREEN" },
      { kind: "human", id: "analyst" }, { loop: "alert-desk", type: manifest!.case_type! });
    expect(queueCaseOf(session, "", null, queuedBy(composed.deps.loops))?.row.item).toBe("q-20261101-0001");
  } finally { composed.close(); wb.close(); }
}, 120_000);

test("the improve loop and the builder's profile are named by the configuration", () => {
  const plain = loadConfig({ env: {}, home: tmp, repoRoot: tmp });
  expect([plain.loops.improve, plain.builder.profile]).toEqual(["improve", "loop-builder"]);
  const file = join(tmp, "named.yaml");
  writeFileSync(file, "loops: { improve: better }\nbuilder: { profile: helper }\n");
  const named = loadConfig({ env: {}, home: tmp, repoRoot: tmp, path: file });
  expect([named.loops.improve, named.builder.profile]).toEqual(["better", "helper"]);
});

test("a loop file may say both, and an intake stage its two lookups", () => {
  const parsed = parseLoop({ kind: "loop", id: "desk", title: "Desk", hash: "h", root: "", path: "desk.yaml", dir: ".", text: null,
    body: { kind: "loop", id: "desk", title: "Desk", version: 1, profile: "p", entry: "a", stages: ["a"], queue: true, plan_runs_first: "x_to_y" } } as never);
  expect(parsed).toMatchObject({ queue: true, plan_runs_first: "x_to_y" });
});
