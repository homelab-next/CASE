// What the page is given: CASE's own text-only shape. The page never receives a module's JSON; every string here has been through src/family/text.ts,
// every state is one of a closed list, and every tier is one of four words. Nothing here is a path, a URL, a command or a class name a module chose.

export type Tier = "none" | "draft" | "checked" | "proven";
export const TIERS: readonly Tier[] = ["none", "draft", "checked", "proven"];
export type Trouble = "not answering" | "too old" | "not known" | "not readable" | "refused";
export type ModuleState = "answering" | "not set up" | Trouble;

export interface FamilyModuleView {
  token: string; name: string; state: ModuleState; say: string | null;
  version: string | null; contract: number | null;
  /** "set" when the configuration names a data folder; "none" when it does not, and the module answers from the examples it ships. */
  data: "set" | "none";
  examples: boolean; tiles: string[];
  /** "was 0.0.9" when the version differs from the configured `seen`. */
  changed: string | null;
  /** The count the tile shows ("706 plans"), or null. */
  count: string | null;
}
export interface FamilyModulesView { read_at: string; modules: FamilyModuleView[]; answering: number; set_up: number; examples: boolean }

export interface FamilyCell { text: string; tier: Tier }
export interface FamilyRow { id: string; cells: FamilyCell[] }
export interface FamilyMeaning { word: string; tier: Tier; means: string }
export interface FamilyListView {
  token: string; name: string; title: string; unit: string; version: string; read_at: string;
  private: boolean; hash8: string | null; examples: boolean; whole: boolean;
  more: number; left_out: number; notes: string[];
  columns: string[]; rows: FamilyRow[]; meanings: FamilyMeaning[];
  /** Set when this is the last good answer shown because the module no longer answers: the time it was read. */
  from_memory: string | null;
}
export interface FamilyItemView {
  token: string; name: string; id: string; title: string; version: string; read_at: string;
  private: boolean; examples: boolean; whole: boolean; notes: string[];
  section: string; platform: string | null;
  sections: { name: string; title: string }[]; platforms: string[];
  trust_line: string; statuses: { platform: string; word: string; tier: Tier }[];
  plan_hash8: string | null; text: string; missing: string[];
}
export type Failed = { ok: false; token: string; name: string; state: Exclude<ModuleState, "answering">; say: string };
export type FamilyListAnswer = { ok: true; view: FamilyListView } | (Failed & { last_good: FamilyListView | null });
export type FamilyItemAnswer = { ok: true; view: FamilyItemView } | Failed;

/** The modules that have a screen in the page, and what a plain token is (a module, an item, a section or a platform in an address). tokens.ts's table of tiles is held to this list by a test. */
export const FAMILY_SCREENS: readonly string[] = ["hunt"];
export const isToken = (x: unknown): x is string => typeof x === "string" && /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,99}$/.test(x);
