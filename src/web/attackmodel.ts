// The ATT&CK lens's reading of a case, as plain data: the matrix's tactics as columns and, under each, the techniques this case has evidence for.
import { TACTICS, techniqueOf } from "../core/attack";
import type { CaseState } from "../core/state";

/** One technique in one column. `cards`: the kept or incoming cards a person tagged with it, each once. `proposed`: the open suggestions for it (an agent's, not yet a person's). */
export interface Cell { id: string; name: string; cards: string[]; proposed: string[]; struck: boolean; other_release: boolean }
export interface Column { id: string; name: string; cells: Cell[] }

/** The column for a technique the vendored data does not have (tagged against another release): shown, never dropped. */
export const UNLISTED = "unlisted";

/**
 * The matrix of a case. A technique that belongs to several tactics is in each of their columns; a card counts once for a technique however many columns
 * show it. A tactic with no cell is still a column. A technique with open proposals and no accepted tag is a cell with `cards` empty (drawn dashed).
 */
export function matrixOf(state: Readonly<CaseState>): Column[] {
  const accepted = new Map<string, Set<string>>();
  for (const c of Object.values(state.cards)) {
    if (c.place === "discarded") continue;
    for (const t of c.techniques ?? []) (accepted.get(t.technique) ?? accepted.set(t.technique, new Set()).get(t.technique)!).add(c.id);
  }
  const proposed = new Map<string, string[]>();
  for (const p of Object.values(state.proposals)) {
    if (p.kind !== "technique_tag" || p.status !== "open") continue;
    const card = Object.hasOwn(state.cards, p.card) ? state.cards[p.card]! : null;
    if (card === null || card.place === "discarded") continue;
    (proposed.get(p.technique) ?? proposed.set(p.technique, []).get(p.technique)!).push(p.card);
  }
  const cell = (id: string): Cell => {
    const t = techniqueOf(id);
    return { id, name: t?.name ?? "not in this ATT&CK release", cards: [...(accepted.get(id) ?? [])], proposed: proposed.get(id) ?? [], struck: t !== null && (t.deprecated || t.revoked), other_release: t === null };
  };
  const ids = [...new Set([...accepted.keys(), ...proposed.keys()])].sort();
  const columns: Column[] = TACTICS.map((t) => ({ id: t.shortname, name: t.name, cells: [] }));
  const unlisted: Cell[] = [];
  for (const id of ids) {
    const t = techniqueOf(id);
    if (t === null) { unlisted.push(cell(id)); continue; }
    for (const col of columns) if (t.tactics.includes(col.id)) col.cells.push(cell(id));
  }
  if (unlisted.length > 0) columns.push({ id: UNLISTED, name: "Not in this release", cells: unlisted });
  return columns;
}
