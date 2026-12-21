// The ATT&CK techniques on a card: chips for the accepted tags, dashed chips with Accept and Reject for what an agent suggested, and a search to tag by id or name.
// One block, drawn by the card view, so the Orbit's detail panel (which draws the card view) shows the same.
import { ATTACK_VERSION, searchTechniques, techniqueOf } from "../../core/attack";
import type { CardState, CaseState } from "../../core/state";
import type { Ui } from "../ui";
import { TECH_WORDS } from "../explain";

const SHORT = 28;
const shortName = (name: string): string => (name.length > SHORT ? `${name.slice(0, SHORT)}…` : name);

/** The open tag proposals for a card, as a string that changes when they do (for a view's redraw check). */
export function tagProposalKey(state: Readonly<CaseState>, card: string): string {
  return Object.values(state.proposals).filter((p) => p.kind === "technique_tag" && p.status === "open" && p.card === card).map((p) => p.id).join(",");
}

export function techniqueBlock(ui: Ui, c: CardState, state: Readonly<CaseState>, o: { readonly: boolean; change: boolean; open: boolean }): HTMLElement | null {
  const { h } = ui;
  const accepted = c.techniques ?? [];
  const open = Object.values(state.proposals).filter((p) => p.kind === "technique_tag" && p.status === "open" && p.card === c.id);
  const canTag = o.open && o.change && !o.readonly;
  if (accepted.length === 0 && open.length === 0 && !canTag) return null;
  const label = (id: string): string => { const t = techniqueOf(id); return t === null ? id : `${id} ${shortName(t.name)}`; };
  const chips: HTMLElement[] = [];
  for (const t of accepted) {
    const known = techniqueOf(t.technique);
    const struck = known !== null && (known.deprecated || known.revoked);
    const note = `${known?.name ?? t.technique}: tagged against ATT&CK ${t.attack_version} by ${t.by}${t.attack_version !== ATTACK_VERSION ? ` (this workbench has ${ATTACK_VERSION})` : ""}${struck ? "; no longer current in ATT&CK" : ""}${known === null ? "; not in this workbench's data" : ""}`;
    chips.push(h("span", { class: `chip technique${struck ? " struck" : ""}`, title: note, data: { technique: t.technique } }, label(t.technique),
      canTag ? h("button", { type: "button", class: "chip-x", name: `Remove ${t.technique}`, title: "Remove this tag", data: { action: "untag" }, on: { click: () => { void ui.act("untag", { card: c.id, technique: t.technique, reason: "removed" }); } } }, "×") : null));
  }
  for (const p of open) {
    if (p.kind !== "technique_tag") continue;
    chips.push(h("span", { class: "chip technique proposed", title: `Suggested by ${p.by}: ${p.why}`, data: { technique: p.technique, proposal: p.id } }, label(p.technique), " ",
      h("span", { class: "muted" }, p.why), " ",
      h("button", { type: "button", data: { action: "accept-tag" }, disabled: o.readonly || !o.change, on: { click: () => { void ui.act("accept_proposal", { proposal: p.id }); } } }, "Accept"),
      h("button", { type: "button", data: { action: "reject-tag" }, disabled: o.readonly || !o.change, on: { click: () => { void ui.act("reject_proposal", { proposal: p.id, reason: "not this technique" }); } } }, "Reject")));
  }
  const block = h("div", { class: "techniques", data: { techniques: c.id } }, h("span", { class: "muted", title: TECH_WORDS.chips }, `ATT&CK ${ATTACK_VERSION}: `), chips.length === 0 ? h("span", { class: "muted" }, "no techniques yet") : chips);
  if (canTag) {
    const results = h("ul", { class: "tech-results", name: "Matching techniques" });
    const run = (q: string): void => {
      results.replaceChildren(...searchTechniques(q).map((t) => {
        const taken = accepted.some((a) => a.technique === t.id);
        const off = taken || t.revoked || t.deprecated;
        return h("li", null, h("button", { type: "button", data: { action: "tag", technique: t.id }, disabled: off, title: off ? (taken ? "Already on this card" : "No longer current in ATT&CK") : `Tag ${c.id} as ${t.id}`,
          on: { click: () => { void ui.act("tag", { card: c.id, technique: t.id }); } } }, `${t.id} ${t.name}`));
      }));
    };
    const box = h("input", { type: "search", name: "Find a technique", placeholder: "Tag a technique: id or name", on: { input: (e) => run((e.target as HTMLInputElement).value) } });
    block.append(h("div", { class: "tech-search" }, box, results));
  }
  return block;
}
