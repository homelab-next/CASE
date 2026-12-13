import { afterEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { findChrome, launch } from "../helpers/chrome";
import { served } from "../helpers/served";
import { answerDoc, catalogueDoc, describeDoc, item, json, makeStub } from "../helpers/family-stub";
import type { Stub } from "../helpers/family-stub";

// The Hunt tile and the Modules screen in a real browser, over the real server and a hostile module stand-in: markup in every string is characters on
// the screen, no element, no link, no request outside the server's own origin, and nothing the page's policy blocks.
const chrome = findChrome();
const NONE = "browser run skipped: no Chromium found (set WORKBENCH_CHROME)";
const closers: (() => Promise<void> | void)[] = [];
afterEach(async () => { while (closers.length > 0) await closers.pop()!(); });
const EVIL = "<img src=x onerror=alert(1)><script>alert(2)</script><a href=\"https://evil.example/\">go</a>";

async function theFamily(path: string): Promise<void> {
  const stub: Stub = makeStub({
    describe: { out: json(describeDoc({ title: EVIL })) },
    catalogue: { out: json(catalogueDoc([item("T1001", { title: EVIL, status: { windows: EVIL } }), item("T1002")])) },
    get: { out: json(answerDoc({ id: "T1001", title: EVIL, text: `${EVIL}\n<style>*{display:none}</style>`, section: "summary", platform: null, missing: [] })) },
  });
  closers.push(() => { rmSync(stub.dir, { recursive: true, force: true }); });
  const s = await served({ listen: true, config: { family: { modules: { hunt: { command: stub.command, data: stub.dir } } } } });
  closers.push(() => s.close());
  const browser = await launch(path);
  closers.push(() => browser.close());
  const tab = await browser.tab(`${s.origin}/`);
  const text = (selector: string): Promise<string> => tab.evaluate<string>(`(document.querySelector(${JSON.stringify(selector)})?.textContent ?? "")`);
  const loose = (): Promise<number> => tab.evaluate<number>(`document.querySelectorAll("main img, main script, main iframe, main a, main style, main svg, [onerror], [onclick]").length`);

  await tab.waitFor(`(document.querySelector("[data-mode=hunt]")?.textContent ?? "").endsWith("2 plans")`);
  expect(await text("[data-line=modules]")).toBe("Modules: 1 of 1 answering");
  await tab.click("[data-mode=hunt]");
  await tab.waitFor(`document.querySelectorAll("[data-screen=family] tbody tr").length === 2`);
  expect(await text("[data-screen=family] tbody tr td:nth-child(2)")).toBe(EVIL);
  // at 1400 px no chip is taller than one line and no heading or chip breaks inside a word
  expect(await tab.evaluate<number>(`innerWidth`)).toBe(1400);
  expect(await tab.evaluate<string[]>(`[...document.querySelectorAll("[data-screen=family] .tag, [data-screen=family] .chip, [data-screen=family] th")].filter((e) => e.getClientRects().length > 1 || e.getBoundingClientRect().height > parseFloat(getComputedStyle(e).lineHeight || "30") * 1.6).map((e) => e.textContent)`)).toEqual([]);
  // an id stays on one line, however narrow its column would like to be
  expect(await tab.evaluate<string[]>(`[...document.querySelectorAll("[data-screen=family] tbody td:first-child .link-button")].filter((e) => e.getClientRects().length > 1).map((e) => e.textContent)`)).toEqual([]);
  expect(await loose()).toBe(0);
  await tab.click("[aria-label='Open T1001']");
  await tab.waitFor(`document.querySelector("pre.bytes") !== null`);
  expect(await text("pre.bytes")).toBe(`${EVIL}\n<style>*{display:none}</style>`);
  expect(await loose()).toBe(0);
  // the stylesheet in the module's text did not apply: the page is still shown
  expect(await tab.evaluate<boolean>(`getComputedStyle(document.querySelector("pre.bytes")).display !== "none" && getComputedStyle(document.querySelector("main")).display !== "none"`)).toBe(true);
  await tab.evaluate(`location.hash = "#/modules"`);
  await tab.waitFor(`document.querySelectorAll("[data-screen=modules] tbody tr").length === 1`);
  expect(await loose()).toBe(0);
  expect(tab.requests().filter((u) => !u.startsWith(s.origin))).toEqual([]);
  expect(tab.problems()).toEqual([]);
  expect(s.wb.listCases()).toEqual([]);
}

const NAME = "the Hunt tile, its list and a plan, and the Modules screen draw a hostile module's text as text under the page's policy, and ask for nothing outside the server";
if (chrome === null) {
  if (process.env.WORKBENCH_REQUIRE_BROWSER === "1") test(NAME, () => { throw new Error(NONE); });
  else test.skip(NAME, () => {});
} else {
  test(NAME, async () => { await theFamily(chrome); }, 120_000);
}
