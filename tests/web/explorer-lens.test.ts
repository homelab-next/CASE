// Slice 19, task 3: the explorer's entry in the Steps lens, over the real server in happy-dom. A person at the plan gate may open it; it is not
// offered when the gate has passed or while replaying; Apply sends the edit and the lens repaints from the fold with the new plan.
import { afterEach, expect, test } from "bun:test";
import { page } from "../helpers/dom";
import type { Page } from "../helpers/dom";

let p: Page;
afterEach(async () => {
  try { expect(p.s.app.hub.read("CASE-1").state.skipped).toEqual([]); } finally { await p.close(); }
});
async function atGate(): Promise<Page> {
  p = await page();
  const id = await p.s.newCase();
  await p.s.toPlanGate(id);
  p.win.location.hash = `#/case/${id}`;
  await p.settle();
  p.press("s");
  return p;
}
const state = () => p.s.app.hub.read("CASE-1").state;
const types = (): string[] => p.s.entries("CASE-1").map((e) => e.type);
/** The clicks reach the server, the server's entries reach the page, and the page paints them: a few turns. */
const settled = async (): Promise<void> => { await p.settle(); await p.settle(); await p.settle(); };
const opened = async (): Promise<void> => {
  p.click("[data-action=explorer]");
  for (let i = 0; i < 20 && p.all(".explorer-panel").length === 0; i++) await new Promise((r) => setTimeout(r, 10));
};

test("at the plan gate a person may open the explorer above today's accept controls, which are unchanged; it opens pre-filled from the agent's plan", async () => {
  await atGate();
  expect(p.all(".explorer-panel").length).toBe(0);
  const before = p.q("[data-action=accept_plan]").textContent;
  await opened();
  expect(p.all(".explorer-panel").length).toBe(1);
  // above the plan, and the accept controls are where they were
  const order = [...p.q(".lens-steps").children].map((c) => c.className.split(" ")[0]);
  expect(order.indexOf("explorer-panel")).toBeLessThan(order.indexOf("plan"));
  expect(p.q("[data-action=accept_plan]").textContent).toBe(before);
  expect(p.all(".explorer-panel .picks li.pick").map((e) => e.dataset.by)).toEqual(["agent", "agent"]);
  expect(p.all(".explorer-panel .start-value").map((i) => (i as HTMLInputElement).value)).toEqual(["198.51.100.77"]);
  expect(p.q(".explorer-panel .plan-summary").textContent).toContain("need a budget");
  // opening it again closes it
  p.click("[data-action=explorer]");
  expect(p.all(".explorer-panel").length).toBe(0);
});

test("Propose only: the person's plan is proposed in their name; the lens shows the new plan with its columns and gate tags, and the explorer closes", async () => {
  await atGate();
  await opened();
  // a goal the agent did not choose: pick the host node on the graph, set it as a goal, find its route and add it
  p.click(".explorer-panel [data-key='type:host']");
  p.click(".explorer-panel [data-action=type-goal]");
  p.click(".explorer-panel [data-action=find]");
  for (let i = 0; i < 20 && p.all(".explorer-panel .route").length === 0; i++) await new Promise((r) => setTimeout(r, 10));
  const route = p.all(".explorer-panel .route").find((r) => r.textContent!.includes("address_to_wifi"))!;
  p.click(route.querySelector("[data-action=add-route]")!);
  expect(p.all(".explorer-panel .picks li.pick").map((e) => e.dataset.by)).toEqual(["agent", "agent", "you"]);
  const len = p.s.entries("CASE-1").length;
  p.click(".explorer-panel [data-action=propose-explorer]");
  await settled();
  expect(types().slice(len)).toEqual(["plan.proposed"]);
  const plan = state().plan.current!;
  expect(plan.explorer?.basis).toBe("plan-1");
  expect(plan.steps.map((s) => s.pivot)).toContain("address_to_wifi");
  expect(state().plan.status).toBe("proposed");
  expect(p.all(".explorer-panel").length).toBe(0);
  expect(p.all("[data-step]").length).toBe(plan.steps.length);
  // via: the columns a step reads and finds, and a gate tag on the costly one
  const costly = plan.steps.find((s) => !s.free)!;
  expect(p.q(`[data-step=${costly.id}] .via`).textContent).toContain("reads");
  expect(p.q(`[data-step=${costly.id}] .gate-tag`).textContent).toBe("gate: costly");
  expect(p.all("[data-step] .via").length).toBe(plan.steps.length);
});

test("Accept edited plan: the edit and its acceptance in one commit, after a budget is given for the costly hop", async () => {
  await atGate();
  await opened();
  const accept = (): HTMLButtonElement => p.q(".explorer-panel [data-action=accept-explorer]") as HTMLButtonElement;
  expect(accept().disabled).toBe(true);
  p.fill(".explorer-panel .budget-row input", "2");
  expect(accept().disabled).toBe(false);
  const len = p.s.entries("CASE-1").length;
  p.click(accept());
  await settled();
  expect(types().slice(len).slice(0, 2)).toEqual(["plan.proposed", "plan.accepted"]);
  expect(state().plan.status).toBe("accepted");
  expect(p.all(".explorer-panel").length).toBe(0);
  expect(p.all("[data-action=explorer]").length).toBe(0);
});

test("the explorer cannot be opened while replaying, and is gone once the gate has passed", async () => {
  await atGate();
  const store = p.store()!;
  store.goTo(store.live.seq);
  await p.settle();
  expect((p.q("[data-action=explorer]") as HTMLButtonElement).disabled).toBe(true);
  store.goTo(null);
  await p.settle();
  expect((p.q("[data-action=explorer]") as HTMLButtonElement).disabled).toBe(false);
});
