import type { CaseState } from "../../core/state";
import { knownValues } from "../derive";
import type { CaseStore } from "../store";
import type { Ui } from "../ui";
import type { CardEnv } from "./card";

/** What a card's actions send, as one set both the work area's lanes and the Orbit view use: the same commands, the same toasts, the same Undo. */
export type CardCommands = Pick<CardEnv, "known" | "readonly" | "keep" | "move" | "discard" | "sendBack" | "pin"> & {
  /** Says what was done, with an Undo for the entry it wrote; says nothing when the command was refused (its toast has been shown). */
  done(message: string, result: { seq: number } | null): void;
};

export function makeCardCommands(ui: Ui, store: CaseStore): CardCommands {
  let knownCache: { cards: unknown; lanes: unknown; meta: unknown; values: Set<string>; version: number } | null = null;
  const known = (): { values: Set<string>; version: number } => {
    const s = store.shown;
    if (knownCache !== null && knownCache.cards === s.cards && knownCache.lanes === s.lanes && knownCache.meta === s.meta) return knownCache;
    const values = knownValues(s);
    const same = knownCache !== null && knownCache.values.size === values.size && [...values].every((v) => knownCache!.values.has(v));
    knownCache = { cards: s.cards, lanes: s.lanes, meta: s.meta, values: same ? knownCache!.values : values, version: (knownCache?.version ?? 0) + (same ? 0 : 1) };
    return knownCache;
  };
  const undo = (target: number): { label: string; act(): void } => ({ label: "Undo", act: () => { void ui.send("undo", { target }, "that action can no longer be undone", store.id); } });
  const laneTitle = (s: CaseState, id: string | null): string => s.lanes.find((l) => l.id === id)?.title ?? "Kept";
  const done = (message: string, r: { seq: number } | null): void => { if (r !== null) ui.toast(message, undo(r.seq)); };
  return {
    known, done,
    readonly: () => store.at !== null,
    keep: (card) => { const to = laneTitle(store.live, store.live.target); void ui.send("keep", { card }).then((r) => done(`Kept in ${to}`, r)); },
    move: (card, lane) => {
      const to = store.live.lanes.find((l) => l.id === lane);
      if (to === undefined) return;
      void ui.send("move", { card, lane, index: to.cards.length }).then((r) => done(`Moved to ${to.title}`, r));
    },
    discard: (card) => { void ui.send("discard", { card }).then((r) => done("Discarded", r)); },
    sendBack: (card) => { void ui.send("send_back", { card }).then((r) => done("Back in Incoming", r)); },
    pin: (card, pinned) => { void ui.send("pin", { card, pinned }); },
  };
}
