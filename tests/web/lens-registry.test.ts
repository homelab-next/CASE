// A lens is one entry of the registry (src/web/lenses/index.ts): the shelf, the keys, the help card and the command bar all read it from there.
import { expect, test } from "bun:test";
import { parseCommand } from "../../src/web/commands";
import { keymap } from "../../src/web/keys";
import { LENSES } from "../../src/web/lenses";
import { page } from "../helpers/dom";

test("a lens added to the registry is on the shelf, has its key and answers the command bar", async () => {
  LENSES.push({ id: "dummy", key: "z", title: "Dummy", make: (ui) => ({ el: ui.h("div", { class: "lens lens-dummy" }, "a dummy"), update() {} }) });
  let p: Awaited<ReturnType<typeof page>> | null = null;
  try {
    expect(keymap().filter((b) => b.action === "lens_dummy").map((b) => b.keys)).toEqual([["z"]]);
    expect(parseCommand("open dummy", { cases: [], in_case: true, cards: [] })).toEqual({ kind: "lens", id: "dummy" });
    p = await page();
    const id = await p.s.newCase();
    p.win.location.hash = `#/case/${id}`;
    await p.settle();
    expect(p.q(".shelf [data-lens=dummy]").textContent).toBe("Dummy Z");
    p.q(".workarea").focus();
    p.press("z");
    await p.settle();
    expect(p.q(".lens-dummy").textContent).toBe("a dummy");
  } finally {
    LENSES.splice(LENSES.findIndex((l) => l.id === "dummy"), 1);
    await p?.close();
  }
});
