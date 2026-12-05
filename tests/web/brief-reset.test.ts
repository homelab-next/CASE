import { expect, test } from "bun:test";
import { Window } from "happy-dom";
import type { Nav } from "../../src/web/app";
import { CaseStore } from "../../src/web/store";
import { makeBrief } from "../../src/web/views/brief";
import { testUi } from "../helpers/dom";

test("the custody check is asked again when the store drops what it held", async () => {
  const win = new Window({ url: "http://127.0.0.1:1/" });
  let asked = 0;
  const base = testUi(win);
  const api = { ...base.api, custody: async () => { asked += 1; return { ok: true, entries: 0, head: "h", line: "chain intact · 0 entries" }; }, links: async () => ({ out: [], in: [], awaiting: null }) };
  const store = new CaseStore("CASE-1");
  const brief = makeBrief(testUi(win, { api: api as never }), { store, nav: { go: () => {}, openLens: () => {} } as unknown as Nav });
  brief.update();
  expect(asked).toBe(1);
  store.reset();
  brief.update();
  expect(asked).toBe(2);
  brief.destroy?.();
  await win.happyDOM.close();
});
