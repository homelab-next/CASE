// Slice 22, Task 4 (steps 2, 3, 4-6 as files): the org overlay synth/layouts/stack-org. The role matrix a baseline declares is PATH's ROLE_MATRIX (a drift test, also over the matrix the
// excess lookup carries); the controls load against the roles index and name lookups the built root has; the org file keeps the stack's seats and adds one owner seat a unit; the
// loops are what the roadmap says (#29 access-review, #53 connectivity-diagnose, #46 capability-rnd). Synthetic only; the setup is built under the session's scratchpad.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { ROLE_MATRIX, UNITS } from "pivot/synth/org/model";
import { TINY_PARAMS } from "pivot/synth/params";
import { baselineProblem, controlsProblem } from "../../src/core/criterion";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { orgOf, orgProblem } from "../../src/core/org";
import { loadCaseTypes } from "../../src/modules/case-types";
import { loadRegistry } from "../../src/modules/registry-record";
import { orgKinds } from "../../src/reference/roles";
import { buildSetup, CASE_TYPES_OF } from "../../src/synth/build";
import { BATCHES, BATCH_VARIANTS, batchesOf, CONTROL_TRUTH, DISCRIMINATE_MAX, withControlIds } from "../../src/synth/org-map";
import { SMALL } from "../helpers/org-small";
import type { Built } from "../../src/synth/build";
import { scratchDir } from "../helpers/scratch";

const REPO = join(import.meta.dir, "..", "..");
const OVERLAY = join(REPO, "synth", "layouts", "stack-org");
/** The file parsed; an absent file reads as an empty mapping, so a missing overlay fails an assertion about what it should hold. */
const yaml = (p: string): Record<string, unknown> => { try { return Bun.YAML.parse(readFileSync(p, "utf8")) as Record<string, unknown>; } catch { return {}; } };
const STORYLINES = join(REPO, "node_modules", "pivot", "synth");

let tmp: string;
let built: Built;
let registry: ReturnType<typeof loadRegistry>;
beforeAll(() => {
  tmp = scratchDir("org-overlay-");
  built = buildSetup(join(tmp, "o"), { params: SMALL, model: "scripted" }, null);
  registry = loadRegistry([{ path: join(built.dir, "root"), trusted: true, credentials: [] }]);
});
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

const flat = Object.entries(ROLE_MATRIX).flatMap(([role, ents]) => ents.map((e) => `${role}|${e}`));

test("drift: the role-matrix baseline is exactly PATH's ROLE_MATRIX, role|entitlement, and a valid baseline", () => {
  const body = yaml(join(OVERLAY, "context", "role-matrix.yaml"));
  expect(body.kind).toBe("baseline");
  expect(body.id).toBe("role-matrix");
  expect(baselineProblem(body)).toBeNull();
  const declared = body.declared as { kind: string; members: string[] }[];
  expect(declared.map((d) => d.kind)).toEqual(["role-entitlement"]);
  expect([...declared[0]!.members].sort()).toEqual([...flat].sort());
});

test("drift: the matrix the excess lookup carries is PATH's ROLE_MATRIX too", () => {
  const pivots = yaml(join(OVERLAY, "pivots-access.yaml")).pivots as { id: string; query: string }[];
  const q = pivots.find((p) => p.id === "entitlements_against_role")?.query ?? "";
  const values = q.slice(q.indexOf("values"), q.indexOf("), g as"));
  const pairs = [...values.matchAll(/\('([a-z-]+)',\s*'([a-z:-]+)'\)/g)].map((m) => `${m[1]}|${m[2]}`);
  expect(new Set(pairs)).toEqual(new Set(flat));
  expect(pairs.length).toBe(flat.length);
});

test("the controls load against the roles index, are the four the roadmap names (the first renamed) and the two control-state controls, and each names a free lookup of the built root", () => {
  const body = yaml(join(OVERLAY, "context", "access-controls.yaml"));
  expect(body.kind).toBe("controls");
  expect(controlsProblem(body, orgKinds().seatKinds)).toBeNull();
  const controls = body.controls as { id: string; owner_seat: string; test: Record<string, unknown> }[];
  expect(controls.map((c) => c.id)).toEqual(["leaver-holds-access", "excess-access", "orphan-account", "dormant-access", "mfa-exempt-unticketed", "admin-unused"]);
  const by = (id: string) => controls.find((c) => c.id === id)!.test;
  expect(by("leaver-holds-access")).toMatchObject({ rule: "no-rows", key: "pair" });
  expect(by("excess-access")).toMatchObject({ rule: "baseline", baseline: "role-matrix", kind: "role-entitlement", key: "pair" });
  expect(by("orphan-account")).toMatchObject({ rule: "no-rows", key: "pair" });
  expect(by("dormant-access")).toMatchObject({ rule: "max", column: "idle_days", agg: "max", max: 90, key: "pair" });
  expect(by("mfa-exempt-unticketed")).toMatchObject({ rule: "no-rows", key: "pair" });
  expect(by("admin-unused")).toMatchObject({ rule: "max", column: "idle_days", agg: "max", max: 90, key: "pair" });
  for (const c of controls) {
    const p = registry.pivot(c.test.pivot as string);
    expect(p, `${c.id}: ${String(c.test.pivot)}`).not.toBeNull();
    expect(p!.weight).toBe(0);
    expect(p!.from).toBe("source");
    expect(p!.to).toBe("source");
  }
  // no control id is a storyline id of PATH (an id an analyst sees must not say what a case will be found to be)
  const ids = new Set(["storylines", "storylines-stack", "storylines-stack-org"].flatMap((d) => readdirSync(join(STORYLINES, d)).filter((f) => f.endsWith(".yaml")).map((f) => f.replace(/\.yaml$/, ""))));
  expect(ids.size).toBeGreaterThan(30);
  for (const c of controls) expect(ids.has(c.id), c.id).toBe(false);
  // each control is mapped to PATH's truth by the one explicit table: a set of the access sets, or the planted control's own name
  expect(Object.keys(CONTROL_TRUTH).sort()).toEqual(controls.map((c) => c.id).sort());
  expect(CONTROL_TRUTH).toEqual({
    "leaver-holds-access": { set: "leaver-not-removed" }, "excess-access": { set: "excess" }, "orphan-account": { set: "orphan" }, "dormant-access": { set: "dormant" },
    "mfa-exempt-unticketed": { control: "mfa-gap" }, "admin-unused": { control: "stale-admin" },
  });
});

test("the candidate-detection controls load and name lookups of the built root", () => {
  const body = yaml(join(OVERLAY, "context", "capability-candidates.yaml"));
  expect(controlsProblem(body, orgKinds().seatKinds)).toBeNull();
  for (const c of body.controls as { id: string; test: { pivot: string } }[]) expect(registry.pivot(c.test.pivot), c.id).not.toBeNull();
});

test("the org file keeps every stack seat, team and persona, adds the three units and one owner seat each, and loads", () => {
  const stack = yaml(join(REPO, "synth", "layouts", "stack", "orgs", "acme.yaml"));
  const orgBody = yaml(join(OVERLAY, "orgs", "acme.yaml"));
  expect(orgProblem(orgBody, { synthetic: true, ...orgKinds() })).toBeNull();
  const org = orgOf(orgBody);
  for (const s of (stack.seats as { id: string }[])) expect(org.seats.some((x) => x.id === s.id), s.id).toBe(true);
  for (const p of (stack.personas as { id: string }[])) expect(org.personas.some((x) => x.id === p.id), p.id).toBe(true);
  expect(org.persons.map((p) => p.id)).toEqual(["synth-person"]);
  const kinds = new Set<string>();
  for (const unit of UNITS) {
    expect(org.units.some((u) => u.id === unit)).toBe(true);
    const seat = org.seats.find((s) => s.id === `owner-${unit}`)!;
    expect(seat, unit).toBeDefined();
    expect(org.teams.find((t) => t.id === seat.team)?.unit).toBe(unit);
    expect(seat.acts_as).toContain("requester");
    expect(seat.views).toEqual(["requester"]);
    const kind = seat.acts_as.filter((k) => k !== "requester");
    expect(kind).toHaveLength(1);
    kinds.add(kind[0]!);
    expect(org.personas.some((p) => p.seat === seat.id && p.id === `persona-owner-${unit}`)).toBe(true);
  }
  expect(kinds.size).toBe(UNITS.length);
  // the sealed hash of the org as a run binds it (slice 17's record): a change to the org file changes it, on purpose
  const hash = createHash("sha256").update(canonical(org as unknown as Json)).digest("hex");
  expect(hash).toBe("8beda2418418fc34088b752a3e84fc58e508519f1e8081146c4939a30dd04f9c");
});

test("the unit owner seats map to the units and teams of org_unit_assets in a built lake", () => {
  const org = orgOf(yaml(join(OVERLAY, "orgs", "acme.yaml")));
  const db = new Database(join(built.dir, "lake.sqlite"), { readonly: true });
  try {
    const rows = db.query("select distinct unit, owner_team from org_unit_assets").all() as { unit: string; owner_team: string }[];
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(org.seats.some((s) => s.id === `owner-${r.unit}`), r.unit).toBe(true);
      expect(org.teams.find((t) => t.id === r.owner_team)?.unit, r.owner_team).toBe(r.unit);
    }
    const people = db.query("select distinct unit, team from org_people").all() as { unit: string; team: string }[];
    for (const r of people) expect(org.teams.find((t) => t.id === r.team)?.unit).toBe(r.unit);
  } finally {
    db.close();
  }
});

test("the case types of the org overlay are the org list", () => {
  const types = loadCaseTypes(registry);
  expect(types.problems).toEqual([]);
  expect(types.types.map((t) => t.id)).toEqual([...CASE_TYPES_OF.org]);
});

test("loop access-review (#29): weekly and on an HR leave, the access controls over the role matrix, a conformance report at the assessor's gate, a request per deviating control to the unit's owner", () => {
  const loop = (registry.get("loop", "access-review")?.body ?? {}) as Record<string, unknown>;
  expect(loop.case_type).toBe("access-review");
  const triggers = loop.triggers as { id: string; schedule?: { oncalendar: string }; event?: string }[];
  expect(triggers.map((t) => [t.id, t.schedule?.oncalendar ?? null, t.event ?? null])).toEqual([["weekly", "Tue *-*-* 06:00:00", null], ["leave", null, "hr.leave"]]);
  expect(loop.register_reads).toEqual(["exceptions", "poam"]);
  const stages = (loop.stages as (string | { id: string; signers?: { seats: string[] } })[]);
  expect(stages.map((s) => (typeof s === "string" ? s : s.id))).toEqual(["profile-access", "research", "criterion-access", "assemble-controls", "checks", "publish"]);
  expect((stages.find((s) => typeof s !== "string" && s.id === "publish") as { signers: { seats: string[] } }).signers.seats).toEqual(["assessor"]);
  const crit = registry.get("stage", "criterion-access")!.body as { criterion: Record<string, string> };
  expect(crit.criterion).toEqual({ controls: "access-controls", baseline: "role-matrix" });
  const handoffs = loop.handoffs as { id: string; edge: string; loop: string; fan_out: { per: string; cap: number }; signers: { seats_from: string; sod: string[] } }[];
  expect(handoffs).toHaveLength(1);
  expect(handoffs[0]).toMatchObject({ edge: "request", loop: "access-action", fan_out: { per: "controls", cap: 12 }, signers: { seats_from: "owner", sod: ["not-requester"] } });
});

test("loop connectivity-diagnose (#53): a manual start, a plan gate, an assessment that states a category, a publish gate for a SOC analyst", () => {
  const loop = (registry.get("loop", "connectivity-diagnose")?.body ?? {}) as Record<string, unknown>;
  expect(loop.case_type).toBe("connectivity-issue");
  expect((loop.triggers as { manual?: true }[]).map((t) => t.manual)).toEqual([true]);
  const stages = (loop.stages as (string | { id: string })[]).map((s) => (typeof s === "string" ? s : s.id));
  expect(stages).toEqual(expect.arrayContaining(["frame", "plan", "research", "assemble-connectivity", "checks", "publish"]));
  const assemble = registry.get("stage", "assemble-connectivity")!.body as { tools: string[] };
  expect(assemble.tools).toContain("propose_facts");
  const pub = (loop.stages as { id: string; signers?: { seats: string[] } }[]).find((s) => typeof s !== "string" && s.id === "publish")!;
  expect(pub.signers!.seats).toEqual(["soc-analyst"]);
});

test("loop capability-rnd (#46): a manual start, a plan gate, a candidate detection tested in code, a conformance report published by a person", () => {
  const loop = (registry.get("loop", "capability-rnd")?.body ?? {}) as Record<string, unknown>;
  expect(loop.case_type).toBe("capability-test");
  expect((loop.triggers as { manual?: true }[]).map((t) => t.manual)).toEqual([true]);
  const crit = registry.get("stage", "criterion-candidate")!.body as { criterion: Record<string, string>; role: string };
  expect(crit.role).toBe("criterion");
  expect(crit.criterion).toEqual({ controls: "capability-candidates" });
  const prof = registry.get("stage", "profile-candidate")!.body as { gate: string };
  expect(prof.gate).toBe("plan");
});

test("the access view's two tables are PATH's own declarations (the same columns), over the same lake file, AMBER, modelled", () => {
  const view = yaml(join(OVERLAY, "sources", "org-access.yaml")) as { id: string; marking: string; location: string; connector: string; purpose: string; quality: string; tables: { name: string; time_column: unknown; columns: unknown[] }[] };
  expect([view.id, view.marking, view.connector, view.location]).toEqual(["org-access", "TLP:AMBER", "fakeathena", "../../lake.sqlite"]);
  expect(view.purpose).toContain("Modelled");
  expect(view.quality).toContain("Modelled");
  const theirs = (file: string, table: string) => (yaml(join(STORYLINES, "catalogue-stack-org", "sources", file)).tables as { name: string; time_column: unknown; columns: unknown[] }[]).find((t) => t.name === table)!;
  for (const [file, table] of [["entitlements.yaml", "org_entitlements"], ["org-hr.yaml", "org_people"]] as const) {
    const ours = view.tables.find((t) => t.name === table)!;
    expect(ours.columns, table).toEqual(theirs(file, table).columns);
    expect(ours.time_column).toBeNull();
  }
  const tickets = view.tables.find((t) => t.name === "helpdesk_tickets")!;
  expect(tickets.columns).toEqual((yaml(join(STORYLINES, "catalogue-stack-org", "sources", "helpdesk.yaml")).tables as { name: string; columns: unknown[] }[]).find((t) => t.name === "helpdesk_tickets")!.columns);
  expect(tickets.time_column).toBeNull();
  expect(view.tables.map((t) => t.name)).toEqual(["org_entitlements", "org_people", "helpdesk_tickets"]);
  // the excess lookup leaves out a grant a ticket resolved as granted (so what it finds has no cover on record)
  const pivots = yaml(join(OVERLAY, "pivots-access.yaml")).pivots as { id: string; query: string }[];
  expect(pivots.find((p) => p.id === "entitlements_against_role")!.query).toContain("helpdesk_tickets");
});

test("the 16-variant batch cap is held in code: a batch is at most 16, a capability case at most 4 batches (64 variants), one over is refused", () => {
  expect([BATCH_VARIANTS, BATCHES, DISCRIMINATE_MAX]).toEqual([16, 4, 64]);
  const keys = (n: number): string[] => Array.from({ length: n }, (_, i) => `v-${String(i + 1).padStart(3, "0")}`);
  expect(batchesOf(keys(16)).map((b) => b.length)).toEqual([16]);
  expect(batchesOf(keys(17)).map((b) => b.length)).toEqual([16, 1]);
  expect(batchesOf(keys(64)).map((b) => b.length)).toEqual([16, 16, 16, 16]);
  expect(batchesOf(keys(0))).toEqual([]);
  expect(() => batchesOf(keys(65))).toThrow("at most 64 variants");
});

test("a storyline's known answer selects a control by the control's own id, never by PATH's storyline-shaped name", () => {
  const part = (select: string | undefined, scorer = "metric") => ({ id: "deviations", scorer, field: "items", weight: 60, truth: 3, tolerance: 0, ...(select === undefined ? {} : { select }) });
  expect(withControlIds([part("mfa-gap"), part("stale-admin"), part("alerts-total"), part(undefined), part("mfa-gap", "set")])).toEqual([part("mfa-exempt-unticketed"), part("admin-unused"), part("alerts-total"), part(undefined), part("mfa-gap", "set")]);
  for (const id of ["mfa-gap", "stale-admin"]) expect(JSON.stringify(withControlIds([part(id)]))).not.toContain(id);
});

test("0.25.0: the org overlay's intake-triage is the stack's with one more handoff, a request to the owner of the unit the note names; the built root's product schema is the stack's with the note's unit (made at build, so no overlay file repeats the schema)", () => {
  const stack = yaml(join(REPO, "synth", "layouts", "stack", "loops", "intake-triage.yaml"));
  const org = yaml(join(OVERLAY, "loops", "intake-triage.yaml"));
  expect(org.id).toBe("intake-triage");
  expect(org.version).toBe(Number(stack.version) + 1);
  const mine = org.handoffs as { id: string }[];
  expect(mine.slice(0, 2)).toEqual(stack.handoffs as { id: string }[]);
  expect(mine).toHaveLength(3);
  expect(mine[2]).toMatchObject({ id: "tp-escalate-unit-owner", edge: "request", loop: "access-action", on_product: { kind: "triage-note" }, when: { disposition: "tp-escalate" }, signers: { seats_from: "unit", sod: ["not-requester"] } });
  const { handoffs: _a, version: _b, ...restOrg } = org;
  const { handoffs: _c, version: _d, ...restStack } = stack;
  expect(restOrg).toEqual(restStack);
  const sch = (p: string) => (yaml(p).schema as { properties: Record<string, unknown> });
  const sOrg = sch(join(built.dir, "root", "context", "schemas", "product.yaml"));
  const sStack = sch(join(REPO, "synth", "layouts", "stack", "context", "schemas", "product.yaml"));
  expect(sOrg.properties.unit).toEqual({ type: "string", pattern: "^[a-z0-9][a-z0-9-]{0,31}$" });
  // slice 23 (ruling C10): and a connectivity assessment's category, which slice 22 left out
  expect(Object.keys(sOrg.properties.category as { enum: string[] }).sort()).toEqual(["enum", "type"]);
  const { unit: _u, category: _k, ...others } = sOrg.properties;
  expect(others).toEqual(sStack.properties);
  expect(registry.problems).toEqual([]);
  expect(registry.get("loop", "intake-triage")!.body.version).toBe(Number(stack.version) + 1);
});
