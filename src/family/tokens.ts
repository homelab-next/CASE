// The modules of the family CASE knows by name, and what is true of each that the configuration may not say. A configured token this table
// does not hold is refused when the configuration is read; nothing is found by searching or guessed from the machine.

/** Where a module takes its data folder: HUNT and Strat2Task before the verb (`--data DIR describe`), the others after it. */
export type DataPlace = "before" | "after";

/** What a module answers from when no data folder is set: invented `examples` made to show how it works, or its own public `library` (HUNT's plans). CASE's knowledge of the module; no module says it in its output. */
export type Ships = "examples" | "library";
export interface FamilyToken { token: string; name: string; data: DataPlace; ships: Ships }

export const FAMILY_TOKENS: readonly FamilyToken[] = [
  { token: "hunt", name: "HUNT", data: "before", ships: "library" },
  { token: "s2t", name: "Strat2Task", data: "before", ships: "examples" },
  { token: "goals", name: "GOALS", data: "after", ships: "examples" },
  { token: "plans", name: "PLANS", data: "after", ships: "examples" },
  { token: "eval", name: "EVAL", data: "after", ships: "examples" },
  { token: "learn", name: "LEARN", data: "after", ships: "examples" },
  { token: "asq", name: "ASQ", data: "after", ships: "examples" },
  { token: "clear", name: "CLEAR", data: "after", ships: "examples" },
  { token: "harden", name: "HARDEN", data: "after", ships: "examples" },
  { token: "assess", name: "ASSESS", data: "after", ships: "examples" },
  { token: "detect", name: "DETECT", data: "after", ships: "examples" },
  { token: "dissect", name: "DISSECT", data: "after", ships: "examples" },
  { token: "loadout", name: "LOADOUT", data: "after", ships: "examples" },
  { token: "publish", name: "PUBLISH", data: "after", ships: "examples" },
];

export const tokenInfo = (token: string): FamilyToken | null => FAMILY_TOKENS.find((t) => t.token === token) ?? null;

/** One module as the configuration names it. `command` is one to eight words, run without a shell. */
export interface FamilyModuleConfig { command: string[]; cwd?: string; data?: string; seen?: string }

/** The modules that have a tile in this release: a token and the tile's mode id. */
export const TILE_MODULES: readonly { token: string; mode: string; unit: string }[] = [{ token: "hunt", mode: "hunt", unit: "plans" }];
