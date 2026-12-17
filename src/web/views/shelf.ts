import { syncList } from "../dom";
import type { LensId } from "../app";
import { LENSES } from "../lenses";
import type { LensDef } from "../lenses";
import type { Ui, View } from "../ui";

export type Dock = "bottom" | "right";

/** The shelf: one button per lens, reading its title and key letter, and the dock-side button. */
export function makeShelf(ui: Ui, on: { open(id: LensId): void; dock(): Dock; toggleDock(): void; current(): LensId | null; offered?(l: LensDef): boolean; /** True while the Orbit view shows: the dock-side button goes and the Legend button comes. */ orbit?(): boolean; legend?(): void }): View {
  const { h } = ui;
  const buttons = h("div", { class: "lens-buttons" });
  const side = h("button", { type: "button", class: "dock-side", title: "Dock the lens on the other side (V)", on: { click: () => on.toggleDock() } });
  const legend = h("button", { type: "button", class: "orbit-legend-btn", title: "What the shapes and colours mean (L)", on: { click: () => on.legend?.() } }, "Legend L");
  const el = h("footer", { class: "shelf", name: "Lenses" }, buttons, side, legend);
  return {
    el,
    update() {
      syncList(buttons, LENSES.filter((l) => on.offered?.(l) ?? true), (l) => l.id,
        (l) => h("button", { type: "button", class: "lens-button", data: { lens: l.id }, on: { click: () => on.open(l.id) } }, `${l.title} ${l.key.toUpperCase()}`),
        (b, l) => { b.classList.toggle("active", on.current() === l.id); });
      side.hidden = on.orbit?.() === true;
      legend.hidden = on.orbit?.() !== true;
      side.textContent = on.dock() === "bottom" ? "Dock right" : "Dock bottom";
    },
  };
}
