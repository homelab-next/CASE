// The modules of the family CASE knows by name, and what is true of each that the configuration may not say. A configured token this table
// does not hold is refused when the configuration is read; nothing is found by searching or guessed from the machine.

/** Where a module takes its data folder: HUNT and Strat2Task before the verb (`--data DIR describe`), the others after it. */
export type DataPlace = "before" | "after";

export interface FamilyToken { token: string; name: string; data: DataPlace }

export const FAMILY_TOKENS: readonly FamilyToken[] = [
  { token: "hunt", name: "HUNT", data: "before" },
  { token: "s2t", name: "Strat2Task", data: "before" },
  { token: "goals", name: "GOALS", data: "after" },
  { token: "plans", name: "PLANS", data: "after" },
  { token: "eval", name: "EVAL", data: "after" },
  { token: "learn", name: "LEARN", data: "after" },
  { token: "asq", name: "ASQ", data: "after" },
  { token: "clear", name: "CLEAR", data: "after" },
  { token: "harden", name: "HARDEN", data: "after" },
  { token: "assess", name: "ASSESS", data: "after" },
  { token: "detect", name: "DETECT", data: "after" },
  { token: "dissect", name: "DISSECT", data: "after" },
  { token: "loadout", name: "LOADOUT", data: "after" },
  { token: "publish", name: "PUBLISH", data: "after" },
];

export const tokenInfo = (token: string): FamilyToken | null => FAMILY_TOKENS.find((t) => t.token === token) ?? null;

/** One module as the configuration names it. `command` is one to eight words, run without a shell. */
export interface FamilyModuleConfig { command: string[]; cwd?: string; data?: string; seen?: string }

/** The modules that have a tile in this release: a token and the tile's mode id. */
export const TILE_MODULES: readonly { token: string; mode: string; unit: string }[] = [{ token: "hunt", mode: "hunt", unit: "plans" }];
