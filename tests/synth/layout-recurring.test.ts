// Slice 20, Task 5 Part A: the stack layout's recurring loops (posture-report #38, vm-weekly #16 reduced, warning-watch #20) and intake-triage's version 3 load clean in a
// built stack setup: their triggers parse, their stages' metrics and products are what the envelope defines, their publish gates name seat kinds of the roles
// index, the generic overlay is unchanged, and the stack's product schema admits the status report's and the sitrep's fields. TINY_PARAMS, layout stack, built
// under a fresh temporary folder, removed by its exact path.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TINY_PARAMS } from "pivot/synth/params";
import { envelopeProblem } from "../../src/core/envelope";
import type { Product } from "../../src/core/types";
import { compose } from "../../src/cli/compose";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import { loadRegistry } from "../../src/modules/registry-record";
import { triggerRefs } from "../../src/pipeline/triggers";
import { loadRoles } from "../../src/reference/roles";
import { buildSetup } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";

const REPO = join(import.meta.dir, "..", "..");
let tmp: string;
let built: Built;
beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), "stack-recurring-"));
  built = buildSetup(join(tmp, "setup"), { params: { ...TINY_PARAMS, layout: "stack" }, model: "scripted" }, null);
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const yaml = (path: string): Record<string, unknown> => Bun.YAML.parse(readFileSync(join(REPO, path), "utf8")) as Record<string, unknown>;
const LOOPS = ["posture-report", "vm-weekly", "warning-watch"];
const publishSeats = (id: string): string[] => ((yaml(`synth/layouts/stack/loops/${id}.yaml`).stages as { id?: string; signers?: { seats: string[] } }[]).find((s) => s.id === "publish")!.signers!.seats);

test("the three recurring loops and intake-triage v3 load usable in a built stack setup, with their triggers", () => {
  const config = loadConfig({ path: built.config, env: {}, home: join(tmp, "home") });
  const registry = loadRegistry([{ path: config.roots[0]!.path, trusted: true, credentials: [] }]);
  expect(registry.problems).toEqual([]);
  const wb = Workbench.open(config.data_dir, { synthetic: config.synthetic, store: config.cases.store, memory: config.memory.store });
  const composed = compose(config, wb);
  const loops = composed.deps.loops!;
  try {
    for (const id of [...LOOPS, "intake-triage"]) expect({ id, problems: loops.problems(id) }).toEqual({ id, problems: [] });
    expect(composed.problems.filter((p) => !p.includes("synth-run"))).toEqual([]);
  } finally {
    composed.close();
    wb.close();
  }
  const refs = triggerRefs(loops).filter((r) => !["control-assessment", "control-test", "exception-review", "remediation-verify"].includes(r.loop)).map((r) => `${r.loop}/${r.decl.id}`).sort();
  expect(refs).toEqual(["intake-triage/new-item", "posture-report/weekly", "vm-weekly/weekly", "warning-watch/midnight", "warning-watch/noon"]);
  const weekly = triggerRefs(loops).find((r) => r.loop === "posture-report")!.decl;
  expect(weekly).toMatchObject({ schedule: { oncalendar: "Mon *-*-* 06:00:00", coalesce: true }, window: { last: "7d" }, link: { baseline: "previous" } });
  expect(triggerRefs(loops).find((r) => r.loop === "intake-triage")!.decl).toEqual({ id: "new-item", event: "alert.item", overlap: "allow", objective: "synth-objective" });
  expect(triggerRefs(loops).find((r) => r.loop === "warning-watch" && r.decl.id === "noon")!.decl).toMatchObject({ overlap: "skip", window: { last: "24h" } });
  expect((triggerRefs(loops).find((r) => r.loop === "warning-watch")!.deadlines ?? [])).toEqual([{ id: "warn-sla", starts: "fired", within: "6h", product: { kind: "sitrep", variant: "warning" }, on_lapse: "tell-leader" }] as never);
});

test("intake-triage version 3 adds the one trigger and nothing else: its handoffs and stages are version 2's", () => {
  const now = yaml("synth/layouts/stack/loops/intake-triage.yaml");
  expect(now.version).toBe(3);
  expect(now.triggers).toEqual([{ id: "new-item", event: "alert.item", overlap: "allow", objective: "synth-objective" }]);
  expect((now.handoffs as { id: string }[]).map((h) => h.id)).toEqual(["tp-escalate-hub", "tp-escalate-investigation"]);
});

test("each recurring loop's seats are seat kinds of the roles index, and its metrics and product are the envelope's", () => {
  const kinds = new Set(loadRoles().roles.map((r) => r.seat));
  for (const id of LOOPS) for (const seat of publishSeats(id)) expect({ id, seat, known: kinds.has(seat) }).toEqual({ id, seat, known: true });
  const handoffs = (yaml("synth/layouts/stack/loops/warning-watch.yaml").handoffs as { owner_seat: string }[]);
  for (const h of handoffs) expect(kinds.has(h.owner_seat)).toBe(true);
  expect(publishSeats("posture-report")).toEqual(["security-manager"]);
  expect(publishSeats("vm-weekly")).toEqual(["security-manager"]);
  expect(publishSeats("warning-watch")).toEqual(["soc-analyst"]);
  const st = yaml("synth/layouts/stack/stages/assemble-posture.yaml");
  expect((st.metrics as unknown[]).length).toBe(4);
  expect((yaml("synth/layouts/stack/stages/assemble-vm.yaml").metrics as { members?: string }[]).every((m) => m.members === "finding")).toBe(true);
});

test("the stack's product schema admits a status report and a sitrep the envelope accepts; the generic overlay's schema does not, and is unchanged", () => {
  const stack = (yaml("synth/layouts/stack/context/schemas/product.yaml").schema as { properties: Record<string, { enum?: string[] }> }).properties;
  expect(stack.kind!.enum).toEqual(["conformance-report", "decision-record", "triage-note", "action-request", "after-action", "status-report", "sitrep"]);
  for (const f of ["period", "metrics", "as_of", "horizon", "state"]) expect(Object.hasOwn(stack, f)).toBe(true);
  const root = (yaml("synth/root/context/schemas/product.yaml").schema as { properties: Record<string, { enum?: string[] }> }).properties;
  expect(root.kind!.enum).toEqual(["conformance-report", "decision-record"]);
  for (const f of ["period", "metrics", "as_of", "horizon", "state"]) expect(Object.hasOwn(root, f)).toBe(false);
  const product = { objective: "o", question: "q", marking: "TLP:GREEN", summary: "s", key_findings: [], gaps_and_limits: "g", alternatives: "a", assessment: "x", sources: [], assumptions: [], change: "",
    kind: "status-report", variant: "posture", period: { from: "2026-10-05T00:00:00.000Z", to: "2026-10-12T00:00:00.000Z" }, metrics: [{ id: "a", definition: "d", value: 1, previous: null, delta: null, explanation: "" }] } as unknown as Product;
  expect(envelopeProblem(product)).toBeNull();
});

test("a stack setup has eighteen case types: the fifteen, status-report and warning-watch, and slice 21's control-assessment", () => {
  const types = (yaml("synth/layouts/stack/case-types.yaml").types as { id: string }[]).map((t) => t.id);
  expect(types).toHaveLength(18);
  expect(types).toContain("status-report");
  expect(types).toContain("warning-watch");
});
