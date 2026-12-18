import { ATTACK_VERSION } from "../../core/attack";
import type { Open } from "../app";
import { cardChip } from "../chips";
import { matrixOf } from "../attackmodel";
import type { Cell } from "../attackmodel";
import { TECH_WORDS } from "../explain";
import type { Ui, View } from "../ui";

/**
 * The ATT&CK lens: the tactics of the vendored matrix as columns, and under each only the techniques this case has evidence for. Read-only: tagging is done on a card.
 * A solid cell has tagged cards; a dashed one has only an agent's open suggestions. Clicking a cell lists its cards; clicking a card selects it, as the other lenses do.
 */
export function makeAttack(ui: Ui, open: Open, arg: string | null): View {
  const { h } = ui;
  const { store, nav } = open;
  let picked: string | null = arg;
  let seen: unknown = null;
  const matrix = h("div", { class: "attack-matrix", role: "group", name: "ATT&CK tactics" });
  const listing = h("div", { class: "attack-cards", name: "Cards for the technique" });
  const el = h("div", { class: "lens lens-attack", name: "ATT&CK" },
    h("p", { class: "muted" }, `Techniques with evidence in this case (ATT&CK ${ATTACK_VERSION}, Enterprise). `, TECH_WORDS.scope),
    h("p", { class: "muted attack-legend" }, TECH_WORDS.solid, " ", TECH_WORDS.dashed, " ", TECH_WORDS.empty),
    matrix, listing);

  const cellEl = (c: Cell): HTMLElement => {
    const dashed = c.cards.length === 0;
    const n = dashed ? c.proposed.length : c.cards.length;
    return h("button", { type: "button", class: `attack-cell${dashed ? " proposed" : ""}${c.struck ? " struck" : ""}${picked === c.id ? " picked" : ""}`, data: { technique: c.id, state: dashed ? "proposed" : "accepted" },
      title: `${c.id} ${c.name}: ${dashed ? `${n} suggested, none accepted` : `${n} ${n === 1 ? "card" : "cards"}`}`,
      on: { click: () => { picked = picked === c.id ? null : c.id; seen = null; update(); } } },
    h("span", { class: "tid" }, c.id), " ", h("span", { class: "tname" }, c.name), " ", h("span", { class: "tcount" }, String(n)));
  };

  function update(): void {
    const state = store.shown;
    if (seen === state) return;
    seen = state;
    const columns = matrixOf(state);
    matrix.replaceChildren(...columns.map((col) => h("section", { class: `attack-col${col.cells.length === 0 ? " thin" : ""}`, data: { tactic: col.id }, name: col.name },
      h("h3", null, col.name), col.cells.map(cellEl))));
    listing.replaceChildren();
    if (picked === null) return;
    const cell = columns.flatMap((c) => c.cells).find((c) => c.id === picked);
    if (cell === undefined) return;
    const ids = (list: string[]): HTMLElement[] => list.map((id) => cardChip(ui, id, (card) => nav.focusCard(card), false));
    listing.append(h("h3", null, `${cell.id} ${cell.name}`));
    if (cell.cards.length > 0) listing.append(h("p", null, "Tagged: ", ids(cell.cards)));
    if (cell.proposed.length > 0) listing.append(h("p", null, "Suggested, not yet accepted: ", cell.proposed.map((id) => cardChip(ui, id, (card) => nav.focusCard(card), true))));
  }
  return { el, update };
}
