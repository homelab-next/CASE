// Slice 17: a gate's signers as the person sees them. The panel reads GET /api/cases/:id/gate and /api/me and computes nothing: the rule's
// seats and quorum, the sign-offs so far, the seats the person may sign as, the clauses that stop them, and in a synthetic setup "Sign as persona".
import { afterEach, expect, test } from "bun:test";
import { page } from "../helpers/dom";
import type { Page } from "../helpers/dom";
import { signStage, SIGNER, writeOrg } from "../helpers/seats";

let p: Page | null = null;
afterEach(async () => {
  if (p === null) return;
  try { expect(p.s.app.hub.read("CASE-1").state.skipped).toEqual([]); } finally { await p.close(); p = null; }
});

/** The sample under org acme-test (synthetic or real), its gates naming signers, run as synth-person, at the gate `at` with its lens open. */
async function seated(opts: { publish?: string; plan?: string; synthetic: boolean; at: "plan" | "publish" }): Promise<Page> {
  p = await page({
    before: (root) => {
      writeOrg(root, { synthetic: opts.synthetic });
      if (opts.publish !== undefined) signStage(root, "publish", opts.publish);
      if (opts.plan !== undefined) signStage(root, "plan", opts.plan);
    },
    config: { user: SIGNER, org: "acme-test", synthetic: opts.synthetic },
  });
  expect(p.s.problems).toEqual([]);
  const id = await p.s.newCase();
  if (opts.at === "plan") await p.s.toPlanGate(id); else await p.s.toPublishGate(id);
  p.win.location.hash = `#/case/${id}`;
  await settled();
  p.press(opts.at === "plan" ? "s" : "r");
  await settled();
  return p;
}
const settled = async (): Promise<void> => { for (let i = 0; i < 4; i++) await p!.settle(); };
const entries = () => p!.s.entries("CASE-1");

test("a waiting rule shows its seats and quorum, the sign-offs so far and the seats the person may sign as", async () => {
  await seated({ publish: "{ seats: [soc-analyst], quorum: 2 }", synthetic: true, at: "publish" });
  const panel = p!.q(".lens-narrative .seats-panel");
  expect(panel.querySelector(".seats-rule")!.textContent).toBe("Signed by soc-analyst · quorum 2 · 2 more needed");
  expect(panel.querySelector(".seats-signoffs")!.textContent).toBe("No sign-offs yet.");
  const seat = panel.querySelector("select[aria-label='Sign as seat']") as HTMLSelectElement;
  expect([...seat.options].map((o) => o.value)).toEqual(["soc-l2"]);
  expect(p!.q("[data-action=approve]").textContent).toBe(`Sign draft ${p!.s.app.hub.read("CASE-1").state.drafts.at(-1)!.n} as soc-l2`);
  p!.fill("[aria-label='Note with the sign-off']", "read it twice");
  p!.click("[data-action=approve]");
  await settled();
  expect(entries().at(-1)!).toMatchObject({ type: "gate.signed", actor: { kind: "human", id: SIGNER }, payload: { seat: "soc-l2", note: "read it twice" } });
  expect(p!.toasts()).toContain("your sign-off as soc-l2 is recorded; the gate needs 1 more signer");
  expect(p!.q(".seats-panel .seats-rule").textContent).toBe("Signed by soc-analyst · quorum 2 · 1 more needed");
  expect(p!.q(".seats-panel .seats-signoffs").textContent).toContain(`${SIGNER} as soc-l2`);
});

test("a person a clause stops sees the clause and whom it is about, and cannot press Approve", async () => {
  await seated({ publish: "{ seats: [soc-analyst], quorum: 1, sod: [not-requester] }", synthetic: false, at: "publish" });
  const created = entries().find((e) => e.type === "case.created")!;
  expect(p!.q(".seats-panel .seats-rule").textContent).toBe("Signed by soc-analyst · quorum 1 · not-requester · 1 more needed");
  expect(p!.q(".seats-panel .seats-clauses").textContent).toContain(`not-requester: ${SIGNER} asked for the case at seq ${created.seq}`);
  const approve = p!.q("[data-action=approve]") as HTMLButtonElement;
  expect(approve.disabled).toBe(true);
  expect(approve.title).toContain("not-requester");
  // a real setup: no persona may be made to sign
  expect(p!.all("[data-action=sign-as-persona]").length).toBe(0);
});

test("in a synthetic setup a persona is made to sign; its sign-off shows the simulated badge, and the publication it completes says so", async () => {
  await seated({ publish: "{ seats: [soc-analyst], quorum: 2 }", synthetic: true, at: "publish" });
  const who = p!.q("select[aria-label='Persona to sign']") as HTMLSelectElement;
  expect([...who.options].map((o) => [o.value, o.disabled])).toEqual([["persona-pod", false], ["persona-ao", true]]);
  who.value = "persona-pod";
  who.dispatchEvent(new p!.win.Event("change", { bubbles: true }) as unknown as Event);
  p!.click("[data-action=sign-as-persona]");
  await settled();
  expect(entries().at(-1)!).toMatchObject({ type: "gate.signed", actor: { kind: "persona", id: "persona-pod", seat: "pod" }, payload: { simulated: true, played_by: SIGNER } });
  const row = p!.q(".seats-signoffs [data-signer='persona-pod']");
  expect(row.textContent).toContain("persona persona-pod (pod) as pod");
  expect(row.querySelector(".tag-simulated")!.textContent).toBe("simulated");
  p!.click("[data-action=approve]");
  await settled();
  expect(p!.s.app.hub.read("CASE-1").state.run).toMatchObject({ status: "finished", outcome: "published" });
  expect(p!.q(".draft-head .tag-simulated").textContent).toBe("simulated");
});

test("the top bar names the org and the seats the person holds; the small-org default says nothing new", async () => {
  await seated({ publish: "{ seats: [soc-analyst], quorum: 1 }", synthetic: true, at: "publish" });
  expect(p!.q(".topbar .org-seats").textContent).toBe(`${SIGNER} · Acme (test) · synthetic · seats soc-l2, ao`);
  await p!.close();
  p = await page();
  await p.s.newCase();
  await settled();
  expect(p.all(".topbar .org-seats").length).toBe(0);
});

test("a plan gate with a rule is accepted as a seat with a note", async () => {
  await seated({ plan: "{ seats: [soc-analyst] }", synthetic: false, at: "plan" });
  expect(p!.q(".lens-steps .seats-panel .seats-rule").textContent).toBe("Signed by soc-analyst · quorum 1 · 1 more needed");
  p!.fill("[aria-label='Note with the sign-off']", "free steps first");
  p!.click("[data-action=free]");
  await settled();
  const signed = entries().find((e) => e.type === "gate.signed")!;
  expect(signed).toMatchObject({ actor: { kind: "human", id: SIGNER }, payload: { gate: "plan", seat: "soc-l2", note: "free steps first" } });
});
