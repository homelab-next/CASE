import { afterEach, expect, test } from "bun:test";
import { findChrome, launch } from "../helpers/chrome";
import { served } from "../helpers/served";

// The Orbit view in a real browser: it fits a 1366 by 768 screen without scrolling the page, no label sits on another label or on a circle, a card is kept by
// the key and by a drag onto a lane, and the page's own policy is in force throughout.
const chrome = findChrome();
const NONE = "browser run skipped: no Chromium found (set WORKBENCH_CHROME)";
const closers: (() => Promise<void> | void)[] = [];
afterEach(async () => { while (closers.length > 0) await closers.pop()!(); });

async function theOrbit(path: string): Promise<void> {
  const s = await served({ listen: true });
  closers.push(() => s.close());
  const id = await s.newCase();
  await s.toPublishGate(id);
  const browser = await launch(path);
  closers.push(() => browser.close());
  const tab = await browser.tab(`${s.origin}/#/case/${id}`);
  await tab.viewport(1366, 768);
  await tab.waitFor(`document.querySelector("[data-screen=case]") !== null`);
  await tab.waitFor(`document.querySelector(".view-toggle button[data-view=orbit]") !== null`);
  await tab.click(".view-toggle button[data-view=orbit]");
  await tab.waitFor(`document.querySelectorAll("g.node.kind-incoming").length === 6`);

  // no page scroll at 1366 by 768, and the Orbit sits inside the window
  expect(await tab.evaluate<boolean>(`document.documentElement.scrollHeight <= window.innerHeight + 1 && document.documentElement.scrollWidth <= window.innerWidth + 1`)).toBe(true);
  const stage = await tab.evaluate<{ w: number; h: number }>(`(() => { const r = document.querySelector(".orbit-stage").getBoundingClientRect(); return { w: r.width, h: r.height }; })()`);
  expect(stage.w).toBeGreaterThan(400);
  expect(stage.h).toBeGreaterThan(400);

  // open both lanes' cards and a card: still no label on a label, none on a circle
  await tab.evaluate(`document.querySelector('g.node[data-key="c1"]').dispatchEvent(new MouseEvent("click", { bubbles: true }))`);
  await tab.evaluate(`document.querySelector('g.node[data-key="c1"]').dispatchEvent(new MouseEvent("click", { bubbles: true }))`);
  await tab.waitFor(`document.getAnimations().length === 0`);                // measured where the nodes have come to rest
  const overlaps = await tab.evaluate<string[]>(`(() => {
    const labels = [...document.querySelectorAll("svg.orbit-svg text.label, svg.orbit-svg text.hub-label")].map((t) => ({ t: t.textContent, r: t.getBoundingClientRect() })).filter((x) => x.r.width > 0);
    const circles = [...document.querySelectorAll("svg.orbit-svg g.node circle.body")].map((c) => c.getBoundingClientRect());
    const hit = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
    const out = [];
    for (let i = 0; i < labels.length; i++) {
      for (let j = i + 1; j < labels.length; j++) if (hit(labels[i].r, labels[j].r)) out.push("label " + labels[i].t + " / " + labels[j].t);
      for (const c of circles) if (hit(labels[i].r, c)) out.push("circle under " + labels[i].t);
    }
    return out;
  })()`);
  expect(overlaps).toEqual([]);

  // the key keeps the selected card, and a drag onto a lane keeps another
  await tab.click(".orbit-row[data-key=c1]");
  await tab.press("Space");
  await tab.waitFor(`document.querySelectorAll("g.node.kind-incoming").length === 5`);
  expect(s.app.hub.read(id).state.cards.c1).toMatchObject({ place: "lane", lane: "l1" });
  await tab.drag("g.node.kind-incoming circle.body", "g.node[data-key=l2] circle.body");
  await tab.waitFor(`document.querySelectorAll("g.node.kind-incoming").length === 4`);
  expect(Object.values(s.app.hub.read(id).state.cards).filter((c) => c.place === "lane" && c.lane === "l2").length).toBe(1);

  expect(tab.requests().filter((u) => !u.startsWith(s.origin))).toEqual([]);
  expect(tab.problems()).toEqual([]);
}

if (chrome === null) {
  if (process.env.WORKBENCH_REQUIRE_BROWSER === "1") test("the Orbit view in a browser", () => { throw new Error(NONE); });
  else test.skip("the Orbit view in a browser", () => {});
} else {
  test("the Orbit view in a browser", async () => { await theOrbit(chrome); }, 120_000);
}
