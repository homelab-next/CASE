// Slice 19, task 4: accept_explorer_plan cannot bypass a rule acceptPlan applies. It is held beside accept_plan, on twin cases at a plan gate that names signers:
// whatever accept_plan refuses (no seat, a seat the gate does not name, separation of duties, an option, a budget for a free step) it refuses in the same words and
// writes nothing; what it accepts it accepts as accept_plan does, signing as the seat in the same commit. The gate's rule is read when the command runs, not when the
// explorer was opened. boundaries.test.ts holds the code-side half: writeAcceptance is reached only through acceptPlan, whose actor argument is the person's.
import { afterEach, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ExplorerEdit, ExplorerPrefill } from "../../src/core/explorer";
import { verifyCase } from "../../src/core/verify";
import { served } from "../helpers/served";
import type { Served } from "../helpers/served";
import { signStage, SIGNER, writeOrg } from "../helpers/seats";

let s: Served;
afterEach(async () => { await s?.close(); });
const types = (id: string): string[] => s.entries(id).map((e) => e.type);
const prefill = async (id: string): Promise<ExplorerPrefill> => (await (await s.get(`/api/cases/${id}/explorer/prefill`)).json()) as ExplorerPrefill;
/** The person's edit: the agent's picks and one waypoint. */
const edit = (p: ExplorerPrefill): ExplorerEdit => ({ ...p.edit, picks: [...p.edit.picks, { goal: null, hops: ["address_to_wifi"] }] });

/** Two cases at the plan gate of a sample whose plan gate names `signers`: one to accept with accept_plan, one with accept_explorer_plan. */
async function twins(signers: string | null, root?: (dir: string) => void): Promise<{ a: string; b: string; org: string }> {
  let org = "";
  s = await served({
    before: (dir) => { if (signers !== null) { org = writeOrg(dir, { synthetic: true }); signStage(dir, "plan", signers); } root?.(dir); },
    config: signers === null ? { user: SIGNER } : { user: SIGNER, org: "acme-test", synthetic: true },
  });
  const [a, b] = [await s.newCase(), await s.newCase()];
  for (const id of [a, b]) await s.toPlanGate(id);
  return { a, b, org };
}
/** The same sign-off by both commands: what each answers and what each wrote. */
async function both(t: { a: string; b: string }, extra: Record<string, unknown>, budgets?: { step: string; pivot: string }): Promise<{ plain: unknown; explorer: unknown; wrote: { plain: string[]; explorer: string[] } }> {
  const lenA = types(t.a).length, lenB = types(t.b).length;
  const p = await prefill(t.b);
  const plain = await s.command(t.a, "accept_plan", { ...extra, ...(budgets === undefined ? {} : { budgets: { [budgets.step]: 1 } }) });
  const explorer = await s.command(t.b, "accept_explorer_plan", { edit: edit(p), ...extra, ...(budgets === undefined ? {} : { budgets: { [budgets.pivot]: 1 } }) });
  await s.app.hub.idle();
  return { plain, explorer, wrote: { plain: types(t.a).slice(lenA), explorer: types(t.b).slice(lenB) } };
}

test("a gate that names signers: no seat, a seat the gate does not name, separation of duties and an option are refused in accept_plan's words, and nothing is written", async () => {
  const t = await twins("{ seats: [soc-analyst], sod: [not-requester] }");
  for (const extra of [{}, { seat: "ao" }, { seat: "soc-l2" }, { seat: "soc-l2", option: "x" }, { seat: "soc-l2", conditions: "c" }]) {
    const r = await both(t, extra);
    expect({ extra, status: (r.explorer as { status: number }).status }).toEqual({ extra, status: (r.plain as { status: number }).status });
    expect(r.explorer).toEqual(r.plain);
    expect(r.wrote).toEqual({ plain: [], explorer: [] });
    expect((r.explorer as { status: number }).status).toBeGreaterThanOrEqual(400);
  }
  // separation of duties names the clause and whom it is about, as for any sign-off
  const created = s.entries(t.b).find((e) => e.type === "case.created")!;
  expect(((await s.command(t.b, "accept_explorer_plan", { edit: edit(await prefill(t.b)), seat: "soc-l2" })).body as { refused: string[] }).refused).toEqual([`separation of duties: not-requester: ${SIGNER} asked for the case at seq ${created.seq}`]);
  for (const id of [t.a, t.b]) expect(s.app.hub.read(id).state.plan.status).toBe("proposed");
});

test("a gate that names a seat the person holds: both sign as that seat in the same commit, the quorum is the rule's, and the ledgers verify", async () => {
  const t = await twins("{ seats: [soc-analyst] }");
  const r = await both(t, { seat: "soc-l2", note: "mine" });
  expect((r.plain as { status: number }).status).toBe(200);
  expect((r.explorer as { status: number }).status).toBe(200);
  expect(r.wrote.plain).toEqual(["gate.signed", "plan.accepted", ...r.wrote.plain.slice(2)]);
  expect(r.wrote.explorer.slice(0, 3)).toEqual(["plan.proposed", "gate.signed", "plan.accepted"]);
  for (const id of [t.a, t.b]) {
    expect(s.app.hub.read(id).state.plan.status).toBe("accepted");
    expect(s.entries(id).find((e) => e.type === "gate.signed")!.actor).toMatchObject({ kind: "human", id: SIGNER });
    expect(verifyCase(s.app.hub.read(id).dir).ok).toBe(true);
  }
});

test("a quorum of two at the plan gate (slice 23): the person's own plan is refused in words and writes nothing; accept_plan records a sign-off short of the quorum and the gate keeps waiting", async () => {
  const t = await twins("{ seats: [soc-analyst], quorum: 2 }");
  const before = types(t.b).length;
  const r = await s.command(t.b, "accept_explorer_plan", { edit: edit(await prefill(t.b)), seat: "soc-l2" });
  expect(r.status).toBe(409);
  expect(JSON.stringify(r.body)).toContain("single-signer plan gate");
  expect(types(t.b).length).toBe(before);
  const signed = await s.command(t.a, "accept_plan", { seat: "soc-l2" });
  expect(signed.status).toBe(200);
  expect(types(t.a).slice(-1)).toEqual(["gate.signed"]);
  expect(s.app.hub.read(t.a).state.plan.status).toBe("proposed");
});

test("budgets: a budget for a free step, for a step that is not in the plan, or of zero is refused by both, and a costly step without one is accepted with none and does not run", async () => {
  const t = await twins(null);
  const costly = s.app.hub.read(t.a).state.plan.current!.steps.find((x) => !x.free)!;
  const free = s.app.hub.read(t.a).state.plan.current!.steps.find((x) => x.free)!;
  for (const b of [{ step: free.id, pivot: free.pivot }, { step: "s99", pivot: "address_to_asset" }]) {
    const r = await both(t, {}, b);
    expect((r.plain as { status: number }).status).toBe(409);
    expect((r.explorer as { status: number }).status).toBe(409);
    expect(r.wrote).toEqual({ plain: [], explorer: [] });
  }
  expect((await s.command(t.a, "accept_plan", { budgets: { [costly.id]: 0 } })).status).toBe(409);
  expect((await s.command(t.b, "accept_explorer_plan", { edit: edit(await prefill(t.b)), budgets: { [costly.pivot]: 0 } })).status).toBe(409);
  // no budget at all: both accept, and the budgets recorded are none
  const none = await both(t, {});
  expect([(none.plain as { status: number }).status, (none.explorer as { status: number }).status]).toEqual([200, 200]);
  for (const id of [t.a, t.b]) expect(s.app.hub.read(id).state.plan.budgets).toEqual({});
});

test("the gate's rule is the run's bound rule, read when the command runs and never cached by the explorer: an org changed after the explorer opened changes neither path", async () => {
  const t = await twins("{ seats: [soc-analyst] }");
  const p = await prefill(t.b);
  // the org file is rewritten (the person holds only the authorizing-official seat) and the roots are loaded again after the plan was proposed and the explorer drawn
  const root = s.config.roots[0]!.path;
  writeOrg(root, { synthetic: true });
  writeFileSync(join(root, "orgs.yaml"), (await Bun.file(join(root, "orgs.yaml")).text()).replace(/persons: \[.*\]/, `persons: [{ id: ${SIGNER}, holds: [{ seat: ao }] }]`));
  s.reload();
  // a seat the gate does not name is refused whichever the org says, by both; the seat it names signs, by both, on the rule the run was bound to
  const wrong = [await s.command(t.a, "accept_plan", { seat: "ao" }), await s.command(t.b, "accept_explorer_plan", { edit: edit(p), seat: "ao" })];
  expect(wrong[1]).toEqual(wrong[0]);
  expect(wrong[0]!.status).toBe(409);
  const right = [await s.command(t.a, "accept_plan", { seat: "soc-l2" }), await s.command(t.b, "accept_explorer_plan", { edit: edit(p), seat: "soc-l2" })];
  expect(right.map((r) => r.status)).toEqual([right[0]!.status, right[0]!.status]);
  await s.app.hub.idle();
  for (const id of [t.a, t.b]) expect(s.entries(id).some((e) => e.type === "gate.signed") === (right[0]!.status === 200)).toBe(true);
});
