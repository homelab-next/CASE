// Slice 19 in a real browser: the explorer over the sample's plan at the gate. The person adds a domain start and an account start (each with a value) and a
// host goal, finds paths, adds a route for the new goal, gives the costly step its budget, and accepts the edited plan in one click.
// The Steps list then shows the plan the person made; one human plan.proposed and one plan.accepted are in the ledger; nothing was accepted before the click.
import { afterEach, expect, test } from "bun:test";
import { findChrome, launch } from "../helpers/chrome";
import { served } from "../helpers/served";
import { verifyCase } from "../../src/core/verify";

const chrome = findChrome();
const NONE = "browser run skipped: no Chromium found (set WORKBENCH_CHROME)";
const closers: (() => Promise<void> | void)[] = [];
afterEach(async () => { while (closers.length > 0) await closers.pop()!(); });

async function theExplorer(path: string): Promise<void> {
  const s = await served({ listen: true });
  closers.push(() => s.close());
  const id = await s.newCase();
  await s.toPlanGate(id);
  const types = (): string[] => s.entries(id).map((e) => e.type);
  const before = types();
  const browser = await launch(path);
  closers.push(() => browser.close());
  const tab = await browser.tab(`${s.origin}/#/case/${id}`);
  const ready = (selector: string): Promise<void> => tab.waitFor(`document.querySelector(${JSON.stringify(selector)}) !== null`);
  const choose = (selector: string, value: string): Promise<unknown> =>
    tab.evaluate(`(() => { const s = document.querySelector(${JSON.stringify(selector)}); s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  const typeInto = async (selector: string, what: string): Promise<void> => { await tab.click(selector); await tab.type(what); };

  await tab.waitFor(`document.querySelector(".next-thing") !== null`);
  await tab.click(".next-thing");
  await ready(".lens-steps .plan");
  await tab.click("[data-action=explorer]");
  await ready(".explorer-panel .pick.agent");
  // pre-filled from the agent's plan: its starts and picks are marked as the agent's, and nothing is accepted by opening it
  expect(await tab.evaluate<number>(`document.querySelectorAll(".explorer-panel .ref-row[data-role=starts]").length`)).toBe(1);
  expect(await tab.evaluate<number>(`document.querySelectorAll(".explorer-panel .pick[data-by=agent]").length`)).toBeGreaterThan(0);
  expect(types()).toEqual(before);

  // two more starts, each with a value, and a goal
  for (const [what, value] of [["domain", "evil.example.org"], ["account", "j.doe"]] as const) {
    await tab.click(".explorer-panel [data-action=add-start]");
    await choose(`.explorer-panel .ref-row[data-role=starts] select[aria-label=Start]`, `type:${what}`);
    await ready(`.explorer-panel [aria-label='Value for start ${what}']`);
    await typeInto(`.explorer-panel [aria-label='Value for start ${what}']`, value);
  }
  await tab.click(".explorer-panel [data-action=add-goal]");
  await choose(`.explorer-panel .ref-row[data-role=goals] select[aria-label=Goal]`, "type:host");
  await tab.click(".explorer-panel [data-action=find]");
  // a path for the new goal, and a single hop of the domain's as a waypoint
  await ready(".explorer-panel .route");
  await tab.waitFor(`[...document.querySelectorAll(".explorer-panel .route")].some((r) => r.textContent.includes("address_to_wifi"))`);
  await tab.evaluate(`(() => { const r = [...document.querySelectorAll(".explorer-panel .route")].find((x) => x.querySelector(".route-hops").textContent.trim() === "address_to_wifi" && x.querySelector(".route-goals").textContent.includes("host")); r.querySelector("[data-action=add-route]").click(); })()`);
  await tab.waitFor(`document.querySelectorAll(".explorer-panel .pick[data-by=you]").length >= 1`);
  await tab.waitFor(`document.querySelector(".explorer-panel [data-action=accept-explorer]") !== null`);
  // the costly hop wants a budget, and the accept button waits for it; nothing is accepted before the click
  await ready(".explorer-panel [aria-label='Budget for address_to_verdict']");
  expect(await tab.evaluate<boolean>(`document.querySelector(".explorer-panel [data-action=accept-explorer]").disabled`)).toBe(true);
  await typeInto(".explorer-panel [aria-label='Budget for address_to_verdict']", "1");
  await tab.waitFor(`!document.querySelector(".explorer-panel [data-action=accept-explorer]").disabled`);
  expect(types()).toEqual(before);
  await tab.click(".explorer-panel [data-action=accept-explorer]");
  await tab.waitFor(`document.querySelector(".explorer-panel") === null`);
  await s.app.hub.idle();

  // one commit by the person: their plan and its acceptance; the Steps list shows the plan they made
  const added = s.entries(id).slice(before.length);
  expect(added.slice(0, 2).map((e) => e.type)).toEqual(["plan.proposed", "plan.accepted"]);
  expect(added.slice(0, 2).every((e) => e.actor.kind === "human")).toBe(true);
  expect(types().filter((t) => t === "plan.accepted")).toHaveLength(1);
  const plan = s.app.hub.read(id).state.plan.current!;
  expect(plan.explorer).toBeDefined();
  expect(plan.steps.some((x) => x.pivot === "address_to_wifi")).toBe(true);
  expect(s.app.hub.read(id).state.plan.budgets).toEqual({ [plan.steps.find((x) => x.pivot === "address_to_verdict")!.id]: 1 });
  await tab.waitFor(`document.querySelector("[data-step=${plan.steps.at(-1)!.id}]") !== null`);
  for (const step of plan.steps) expect(await tab.evaluate<boolean>(`document.querySelector("[data-step=${step.id}]") !== null`)).toBe(true);
  expect(s.app.hub.read(id).state.skipped).toEqual([]);
  expect(verifyCase(s.app.hub.read(id).dir).ok).toBe(true);
}

if (chrome === null) {
  if (process.env.WORKBENCH_REQUIRE_BROWSER === "1") {
    test("the explorer at the plan gate in a browser", () => { throw new Error(NONE); });
  } else {
    console.log(NONE);
    test.skip("the explorer at the plan gate in a browser", () => {});
  }
} else {
  test("the explorer at the plan gate in a browser", async () => { await theExplorer(chrome); }, 120_000);
}
