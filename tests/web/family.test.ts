import { afterEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { page } from "../helpers/dom";
import type { Page } from "../helpers/dom";
import { FAMILY_SCREENS, homeNote, modulesBanner, noDataBanner } from "../../src/family/wire";
import { FAMILY_TOKENS, TILE_MODULES, tokenInfo } from "../../src/family/tokens";
import { answerDoc, catalogueDoc, describeDoc, item, json, makeStub } from "../helpers/family-stub";
import type { Behaviours, Stub } from "../helpers/family-stub";

let p: Page | null = null;
const stubs: Stub[] = [];
afterEach(async () => { await p?.close(); p = null; for (const s of stubs.splice(0)) rmSync(s.dir, { recursive: true, force: true }); });

const EVIL = "<img src=x onerror=alert(1)><script>alert(2)</script><a href=\"https://evil.example/\">click</a>";
const hostile: Behaviours = {
  describe: { out: json(describeDoc({ vocab: { status: [{ word: "reviewed", tier: "checked", means: EVIL }], sections: [{ name: "summary", title: EVIL }, { name: "steps", title: "Steps" }] } })) },
  catalogue: { out: json(catalogueDoc([item("T1001", { title: EVIL, status: { windows: EVIL, linux: "reviewed" } }), item("T1002", { title: "Plan two" })])) },
  get: { out: json(answerDoc({ id: "T1001", title: EVIL, text: `${EVIL}\nhttps://evil.example/x\n‮`, section: "summary", platform: null, missing: [EVIL] }, { notes: [EVIL] })) },
};
async function open(over: Behaviours = hostile, data = true): Promise<Page> {
  const stub = makeStub(over);
  stubs.push(stub);
  p = await page({ config: { family: { modules: { hunt: { command: stub.command, ...(data ? { data: stub.dir } : {}) }, loadout: { command: ["/nonexistent/family-module-xyz"] } } } } });
  await p.settle();
  return p;
}
const wait = async (q: Page, selector: string): Promise<void> => {
  for (let i = 0; i < 100 && q.root.querySelector(selector) === null; i++) await Bun.sleep(30);
};
/** Waits until the Hunt tile's count has come (it reads "…" until the server answers). */
const tileCame = async (q: Page): Promise<void> => {
  for (let i = 0; i < 100 && q.q("[data-mode=hunt]").textContent!.endsWith("…"); i++) await Bun.sleep(30);
  await q.settle();
};
/** Elements that would only exist if a module's text had been taken as markup. */
const loose = (q: Page): string[] => ["img", "script", "iframe", "a", "style", "svg"].filter((t) => q.root.querySelector(t) !== null);

test("the page's list of screens is the server's list of tiles", () => {
  expect([...FAMILY_SCREENS]).toEqual(TILE_MODULES.map((m) => m.token));
});

test("Home: the Hunt tile counts the module's plans, and the Modules line says how many answer and what is not set up", async () => {
  const q = await open();
  await tileCame(q);
  expect(q.q("[data-mode=hunt]").textContent).toBe("Hunt2 plans");
  expect(q.q("[data-mode=hunt]").className).not.toContain("soon");
  expect(q.q("[data-line=modules]").textContent).toBe("Modules: 1 of 2 answering · 1 not answering");
  expect(q.all("[data-column=work] button").map((e) => e.textContent)).toEqual(["Work ticketssoon", "Investigate0 open", "Hunt2 plans", "Actorssoon"]);
  expect(q.all("[data-column=help] button").length).toBe(0);
});

test("the Hunt screen shows hostile text as text: no element, no link, nothing but characters, and every row opens by a button", async () => {
  const q = await open();
  q.click("[data-mode=hunt]");
  await wait(q, "[data-screen=family] table tbody tr");
  expect(q.win.location.hash).toBe("#/family/hunt");
  expect(q.q("h1").textContent).toBe("Hunt: which plan?");
  expect(q.q("[data-screen=family]").textContent).toContain(EVIL);
  expect(loose(q)).toEqual([]);
  expect(q.root.querySelectorAll("[onerror], [onclick] ").length).toBe(0);
  expect(q.all("[data-screen=family] tbody tr").map((r) => r.getAttribute("data-id"))).toEqual(["T1001", "T1002"]);
  expect(q.q("[aria-label='Open T1001']").tagName).toBe("BUTTON");
  expect(q.q("[aria-label=Filter]")).toBeTruthy();
  expect(q.q(".from").textContent).toContain("From HUNT 9.9.9");
  expect(q.q(".from").textContent).toContain("public content");
  expect(q.q(".from").textContent).toContain("read only");
  q.fill("[aria-label=Filter]", "two");
  expect(q.all("[data-screen=family] tbody tr").map((r) => r.getAttribute("data-id"))).toEqual(["T1002"]);
});

test("a plan opens to its text, preformatted, with the trust line first; a section and a platform are buttons, and the address says which", async () => {
  const q = await open();
  q.click("[data-mode=hunt]");
  await wait(q, "[data-screen=family] tbody tr");
  q.click("[aria-label='Open T1001']");
  await wait(q, "pre.bytes");
  expect(q.win.location.hash).toBe("#/family/hunt/T1001");
  expect(q.q("pre.bytes").textContent).toBe(`${EVIL}\nhttps://evil.example/x\n`);
  expect(q.q(".trust").textContent).toContain("status: reviewed (windows)");
  expect(loose(q)).toEqual([]);
  expect(q.all("[aria-label=Sections] button").map((b) => b.textContent)).toEqual([`${EVIL.slice(0, 80)}…`, "Steps"]);
  expect(q.all("[aria-label=Platforms] button").map((b) => b.textContent)).toEqual(["All platforms", "linux", "windows"]);
  q.click("[aria-label=Platforms] button:nth-child(3)");
  expect(q.win.location.hash).toBe("#/family/hunt/T1001/summary/windows");
  q.press("Escape");
  await q.settle();
});

test("with no data folder set the examples are shown under a banner on Home's line, the Modules screen, the list and the item", async () => {
  const q = await open(hostile, false);
  await tileCame(q);
  expect(q.q("[data-line=modules]").textContent).toContain("showing a shipped public library, no data folder of your own");
  q.click("[data-action=open-modules]");
  await wait(q, "[data-screen=modules] table");
  expect(q.q("[data-banner=examples]").textContent).toContain("public library they ship");
  expect(q.q("[data-module=hunt]").textContent).toContain("no folder set: its public library");
  q.win.location.hash = "#/family/hunt"; await wait(q, "[data-screen=family] tbody tr");
  expect(q.q("[data-banner=examples]").textContent).toContain("These are the plans that ship with HUNT, its public library. No data folder of your own is set.");
  expect(q.q("[data-banner=examples]").textContent).toContain("family.modules.hunt.data");
  q.win.location.hash = "#/family/hunt/T1001"; await wait(q, "pre.bytes");
  expect(q.q("[data-banner=examples]").textContent).toContain("its public library");
  expect(q.q("[data-banner=examples]").textContent).not.toContain("not your data");
});

test("the Modules screen says, for every module, whether CASE found it and why; one failing never empties another's row; Ask again reads again", async () => {
  const q = await open();
  q.win.location.hash = "#/modules"; await wait(q, "[data-screen=modules] tbody tr");
  const rows = q.all("[data-screen=modules] tbody tr").map((r) => r.textContent);
  expect(rows).toEqual([expect.stringContaining("HUNT9.9.91a folder is setanswering"), expect.stringContaining("LOADOUT")]);
  expect(rows[1]).toContain("not answering");
  expect(rows[1]).toContain("its command could not be started");
  expect(loose(q)).toEqual([]);
  expect(q.q("[data-screen=modules] table").getAttribute("aria-label")).toBe("Modules");
  q.click("[data-action=ask-again]");
  await wait(q, "[data-screen=modules] tbody tr");
  expect(q.all("[data-screen=modules] tbody tr").length).toBe(2);
});

test("a module that does not answer is said in two words on its tile and in a sentence of CASE's own on its screen", async () => {
  const q = await open({ describe: { out: "<script>alert(1)</script>" } });
  await tileCame(q);
  expect(q.q("[data-mode=hunt]").textContent).toBe("Huntnot readable");
  q.click("[data-mode=hunt]");
  await wait(q, "[data-state]");
  expect(q.q("[data-state]").textContent).toBe("HUNT: not readable. what it printed is not JSON");
  expect(loose(q)).toEqual([]);
});

test("an unconfigured module is not set up, with the key to add", async () => {
  p = await page();
  await p.settle();
  await tileCame(p);
  expect(p.q("[data-mode=hunt]").textContent).toBe("Huntnot set up");
  p.click("[data-mode=hunt]");
  await wait(p, "[data-state]");
  expect(p.q("[data-state]").textContent).toBe("HUNT: not set up. HUNT is not set up. Add it under family.modules.hunt in the configuration.");
});

test("only the analyst has these screens: a leader's address for them is Home", async () => {
  p = await page({ role: "leader", hash: "#/family/hunt" });
  await p.settle();
  expect(p.root.querySelector("[data-screen=home]")).not.toBeNull();
  expect(p.root.querySelector("[data-line=modules]")).toBeNull();
});

test("the banner's words depend on what CASE's table says the module ships: invented examples say they are not your data, a public library does not", () => {
  expect(noDataBanner("LOADOUT", "loadout", "examples")).toBe("These are the examples that ship with LOADOUT. They are not your data. To show your own, set a data folder under family.modules.loadout.data in the configuration.");
  expect(noDataBanner("HUNT", "hunt", "library")).toBe("These are the plans that ship with HUNT, its public library. No data folder of your own is set. To show your own, set a data folder under family.modules.hunt.data in the configuration.");
  expect(homeNote(true, false)).toBe("showing examples, not your data");
  expect(modulesBanner(true, true)).toContain("Those are not your data.");
  expect(tokenInfo("hunt")!.ships).toBe("library");
  expect(FAMILY_TOKENS.filter((t) => t.token !== "hunt").every((t) => t.ships === "examples")).toBe(true);
});
