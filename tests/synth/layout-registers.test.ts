// Slice 21, Task 4: the stack layout's control loops (control-assessment #28, control-test #27, exception-review, remediation-verify #17) load clean in a built stack setup: their
// triggers parse, their controls and criterion stages are the registry's, their registers clauses name options of their decision gates, their seats are seat kinds of the roles
// index, the org has the assessor's persona, the case types are eighteen, and the generic overlay is byte-for-byte what it was. TINY_PARAMS, layout stack, built in a temporary
// folder removed by its exact path. #42 (conformance-check, reduced to one baseline control) is not built: the stack lake has no observed host key a baseline can be tested against.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TINY_PARAMS } from "pivot/synth/params";
import { compose } from "../../src/cli/compose";
import { controlsProblem } from "../../src/core/criterion";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import { loadRegistry } from "../../src/modules/registry-record";
import { registersProblem } from "../../src/core/registerguards";
import { triggerRefs } from "../../src/pipeline/triggers";
import { loadRoles } from "../../src/reference/roles";
import { buildSetup } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";

const REPO = join(import.meta.dir, "..", "..");
/** Set by the RED run only: the layouts folder of an earlier commit, to show these tests fail without the files. */
const LAYOUTS = process.env.REGISTERS_TEST_LAYOUTS;
let tmp: string;
let built: Built;
beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), "stack-registers-"));
  built = buildSetup(join(tmp, "setup"), { params: { ...TINY_PARAMS, layout: "stack" }, model: "scripted", ...(LAYOUTS === undefined ? {} : { layouts: LAYOUTS }) }, null);
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const yaml = (path: string): Record<string, any> => Bun.YAML.parse(readFileSync(join(REPO, path), "utf8")) as Record<string, any>;
const LOOPS = ["control-assessment", "control-test", "exception-review", "remediation-verify"];
const kinds = new Set(loadRoles().roles.map((r) => r.seat));
const stageOf = (loop: string, id: string): Record<string, any> | undefined => (yaml(`synth/layouts/stack/loops/${loop}.yaml`).stages as Record<string, any>[]).find((s) => s.id === id);

test("the four control loops load usable in a built stack setup, with their triggers", () => {
  const config = loadConfig({ path: built.config, env: {}, home: join(tmp, "home") });
  const registry = loadRegistry([{ path: config.roots[0]!.path, trusted: true, credentials: [] }]);
  expect(registry.problems).toEqual([]);
  const wb = Workbench.open(config.data_dir, { synthetic: config.synthetic, store: config.cases.store, memory: config.memory.store });
  const composed = compose(config, wb);
  const loops = composed.deps.loops!;
  try {
    for (const id of LOOPS) expect({ id, problems: loops.problems(id) }).toEqual({ id, problems: [] });
    expect(composed.problems.filter((p) => !p.includes("synth-run"))).toEqual([]);
  } finally {
    composed.close();
    wb.close();
  }
  const refs = triggerRefs(loops).filter((r) => LOOPS.includes(r.loop)).map((r) => `${r.loop}/${r.decl.id}`).sort();
  expect(refs).toEqual(["control-assessment/weekly", "control-test/asked", "exception-review/lapsed", "remediation-verify/claimed"]);
  const get = (loop: string) => triggerRefs(loops).find((r) => r.loop === loop)!.decl;
  expect(get("control-assessment")).toMatchObject({ schedule: { oncalendar: "Tue *-*-* 06:00:00", coalesce: true }, window: { last: "7d" }, link: { baseline: "previous" } });
  expect(get("control-test")).toMatchObject({ manual: true, window: { last: "7d" } });
  expect(get("exception-review")).toMatchObject({ event: "register.expiry", overlap: "allow" });
  expect(get("remediation-verify")).toMatchObject({ event: "register.claim", overlap: "allow" });
});

test("each loop's seats are seat kinds of the roles index, and its decision gate's options and registers clauses fit", () => {
  for (const [loop, stage] of [["control-assessment", "publish"], ["control-test", "publish"], ["exception-review", "decide"], ["remediation-verify", "publish"]] as const) {
    const seats = stageOf(loop, stage)!.signers.seats as string[];
    for (const seat of seats) expect({ loop, seat, known: kinds.has(seat) }).toEqual({ loop, seat, known: true });
  }
  expect(stageOf("control-assessment", "publish")!.signers.seats).toEqual(["assessor"]);
  expect(stageOf("remediation-verify", "publish")!.signers).toEqual({ seats: ["assessor"], quorum: 1, sod: ["not-requester"] });
  expect(stageOf("exception-review", "decide")!.signers.sod).toEqual(["not-author", "not-requester"]);
  const handoff = (yaml("synth/layouts/stack/loops/control-assessment.yaml").handoffs as Record<string, any>[])[0]!;
  expect(handoff).toMatchObject({ edge: "request", loop: "exception-review", fan_out: { per: "controls", cap: 6 }, signers: { seats: ["security-manager"], sod: ["not-requester"] } });
  for (const loop of ["exception-review", "remediation-verify"]) {
    const m = yaml(`synth/layouts/stack/loops/${loop}.yaml`);
    const gate = (m.stages as Record<string, any>[]).find((s) => s.gate === "publish")!;
    expect(registersProblem(m.registers, gate.decision.options)).toBeNull();
  }
  expect((yaml("synth/layouts/stack/loops/exception-review.yaml").registers as { op: string; on_option: string }[]).map((r) => `${r.on_option}:${r.op}`)).toEqual(["accept:grant", "renew:renew", "revoke:revoke", "mitigate:open"]);
  expect((yaml("synth/layouts/stack/loops/remediation-verify.yaml").registers as { op: string; on_option: string; basis: string }[]).map((r) => `${r.on_option}:${r.op}:${r.basis}`))
    .toEqual(["accept-verification:close:measured", "accept-verification:reject:measured", "close-by-attestation:close:attested"]);
});

test("the controls files parse, name seat kinds, and the critical-findings control reads the host lookup the layout adds; control-assessment reads both registers", () => {
  for (const f of ["stack-controls", "control-test-controls"]) {
    const body = yaml(`synth/layouts/stack/context/${f}.yaml`);
    expect(body.kind).toBe("controls");
    expect(controlsProblem(body, kinds)).toBeNull();
  }
  const controls = yaml("synth/layouts/stack/context/stack-controls.yaml").controls as { id: string; test: Record<string, string> }[];
  expect(controls.map((c) => c.id)).toEqual(["sensor-coverage", "critical-findings"]);
  expect(controls[1]!.test).toMatchObject({ rule: "no-rows", pivot: "vm_critical_hosts", key: "host" });
  expect(yaml("synth/layouts/stack/loops/control-assessment.yaml").register_reads).toEqual(["exceptions", "poam"]);
  expect(yaml("synth/layouts/stack/loops/remediation-verify.yaml").register_reads).toEqual(["poam"]);
  expect(existsSync(join(REPO, "synth/layouts/stack/loops/conformance-check.yaml"))).toBe(false);
});

test("the stack's product schema admits a criterion item's control and waived; the generic overlay's does not", () => {
  const item = (path: string) => ((yaml(path).schema as Record<string, any>).properties.items.items.properties) as Record<string, unknown>;
  const stack = item("synth/layouts/stack/context/schemas/product.yaml");
  expect(Object.keys(stack)).toContain("control");
  expect(stack.waived).toMatchObject({ type: "object", required: ["entry", "expiry"] });
  expect(Object.keys(item("synth/root/context/schemas/product.yaml"))).not.toContain("control");
});

test("a stack setup has eighteen case types and the org has the assessor's persona; the generic overlay and the generic org are as they were", () => {
  const types = (yaml("synth/layouts/stack/case-types.yaml").types as { id: string }[]).map((t) => t.id);
  expect(types).toHaveLength(18);
  expect(types).toContain("control-assessment");
  const personas = (yaml("synth/layouts/stack/orgs/acme.yaml").personas as { id: string; seat: string }[]);
  expect(personas).toContainEqual({ id: "persona-assessor", seat: "assessor" });
  expect((yaml("synth/root/orgs/acme.yaml").personas as { id: string }[]).some((p) => p.id === "persona-assessor")).toBe(false);
  const walk = (d: string, base = d): string[] => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p, base) : [p.slice(base.length + 1)]; }).sort();
  const root = join(REPO, "synth", "root");
  const h = createHash("sha256");
  for (const f of walk(root)) { h.update(`${f}\0`); h.update(readFileSync(join(root, f))); h.update("\0"); }
  expect(walk(root)).toHaveLength(17);
  expect(h.digest("hex")).toBe("66caa07394b642e77650a15d75f503d645261b187ec27bc877e61c13ca383ff4");
});

test("the built setup holds the layout's files, and the generic overlay's loop risk-decision is left as it is beside the stack's exception-review", () => {
  const root = join(built.dir, "root");
  for (const f of ["loops/control-assessment.yaml", "loops/exception-review.yaml", "loops/remediation-verify.yaml", "loops/control-test.yaml", "context/stack-controls.yaml", "pivots-controls.yaml"]) expect({ f, there: existsSync(join(root, f)) }).toEqual({ f, there: true });
  const risk = Bun.YAML.parse(readFileSync(join(root, "loops", "risk-decision.yaml"), "utf8")) as Record<string, any>;
  expect(risk.registers).toBeUndefined();
  expect((risk.stages as Record<string, any>[]).find((x) => x.id === "decide")!.decision.options.map((o: { id: string }) => o.id)).toEqual(["accept", "mitigate", "transfer", "avoid"]);
});
