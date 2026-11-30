// The criterion (slice 21), pure and recomputable: the controls a loop declares (a file of `controls`, each with one compare rule as its test), run in code over the
// stored results of the accepted profile steps, and a deviation waived (never hidden) by an active exception of the register snapshot a run was bound to. No model states
// a verdict: every item is `measured`, from the same rules compare runs, and carries its `control`. A waiver is a mark on an item whose verdict stays `deviate`; it is
// never given to a conform, an unknown or a `stated` item. verify runs the same code over the same recorded inputs.
import { compareRows, compareRulesProblem } from "./compare";
import type { BaselineInput, CompareResult, CompareRule, RowsOf } from "./compare";
import { isInstant } from "./clock";
import type { CrCoverage, CrItem } from "./envelope";
import { ID_PATTERN } from "./org";
import type { Snapshot } from "./register";
import { isObj, isStr } from "./state/guards";
import { isCount } from "./state/shapes";

export const CONTROLS_MAX = 24;
export const BASELINE_MEMBERS_MAX = 500;
export const BASELINE_KINDS_MAX = 8;
export const SEVERITIES = ["low", "medium", "high", "critical"] as const;
const HASH = /^[0-9a-f]{64}$/;

export interface ControlDecl { id: string; title: string; owner_seat: string; severity: (typeof SEVERITIES)[number]; test: CompareRule }
export interface ControlsInput { id: string; hash: string; controls: ControlDecl[] }
/** What a criterion item adds to a CR item: the control it tests, and, on a deviation an exception covers, the entry. */
export interface Waiver { entry: string; expiry: string }
export type CriterionItem = CrItem & { control: string; waived?: Waiver };

const CONTROL_KEYS = ["id", "title", "owner_seat", "severity", "test"];
const FILE_KEYS = ["kind", "id", "title", "about", "version", "controls", "declared"];

/** Why a `controls` file cannot be used, or null. `seatKinds` (the roles index's seats), when the caller has it, holds every owner seat to a seat kind. */
export function controlsProblem(body: unknown, seatKinds: ReadonlySet<string> | null): string | null {
  if (!isObj(body)) return "a controls file is a mapping";
  const stray = Object.keys(body).find((k) => !FILE_KEYS.includes(k) || k === "declared");
  if (stray !== undefined) return `a controls file has an unknown key "${stray}"`;
  if (!Array.isArray(body.controls)) return "a controls file lists its controls";
  if (body.controls.length > CONTROLS_MAX) return `a controls file holds at most ${CONTROLS_MAX} controls`;
  const seen = new Set<string>();
  for (const c of body.controls) {
    if (!isObj(c)) return "each control is a mapping";
    const at = `control ${isStr(c.id) ? c.id : "?"}`;
    if (!isStr(c.id) || !ID_PATTERN.test(c.id)) return `a control's id matches ${ID_PATTERN.source}`;
    const extra = Object.keys(c).find((k) => !CONTROL_KEYS.includes(k));
    if (extra !== undefined) return `${at} has an unknown key "${extra}"`;
    if (seen.has(c.id)) return `${at} is declared twice`;
    seen.add(c.id);
    if (!isStr(c.title) || c.title.trim() === "") return `${at} needs a title`;
    if (!isStr(c.owner_seat) || c.owner_seat === "") return `${at} needs owner_seat, the seat kind that owns it`;
    if (seatKinds !== null && !seatKinds.has(c.owner_seat)) return `${at}: owner seat "${c.owner_seat}" is not a seat kind (the roles index's seats)`;
    if (!(SEVERITIES as readonly unknown[]).includes(c.severity)) return `${at}: severity is one of ${SEVERITIES.join(", ")}`;
    const bad = compareRulesProblem([c.test]);
    if (bad !== null) return `${at}: test is not usable: ${bad}`;
  }
  return null;
}

/** Why a `baseline` file cannot be used (at most 500 members in all, none empty or twice in a kind), or null. */
export function baselineProblem(body: unknown): string | null {
  if (!isObj(body)) return "a baseline file is a mapping";
  const stray = Object.keys(body).find((k) => !FILE_KEYS.includes(k) || k === "controls");
  if (stray !== undefined) return `a baseline file has an unknown key "${stray}"`;
  if (!Array.isArray(body.declared)) return "a baseline file lists what it declares";
  if (body.declared.length > BASELINE_KINDS_MAX) return `a baseline declares at most ${BASELINE_KINDS_MAX} kinds`;
  let total = 0;
  const kinds = new Set<string>();
  for (const d of body.declared) {
    if (!isObj(d) || Object.keys(d).sort().join() !== "kind,members" || !isStr(d.kind) || d.kind === "" || !Array.isArray(d.members)) return "a baseline declares { kind, members[] }";
    if (kinds.has(d.kind)) return `a baseline declares kind ${d.kind} twice`;
    kinds.add(d.kind);
    const set = new Set<string>();
    for (const m of d.members) {
      if (!isStr(m) || m === "") return `kind ${d.kind}: members are non-empty text`;
      if (set.has(m)) return `kind ${d.kind} lists a member twice (${m})`;
      set.add(m);
    }
    total += d.members.length;
  }
  return total > BASELINE_MEMBERS_MAX ? `a baseline holds at most ${BASELINE_MEMBERS_MAX} members; this one has ${total}` : null;
}

/** The waiver an active exception of `snapshot` gives (control, entity) at `instant`, or null: the same control, the entity among the entry's entities, its expiry after the instant. */
export function waiverOf(snapshot: Snapshot | null, control: string, entity: string, instant: string): Waiver | null {
  if (snapshot === null) return null;
  const at = Date.parse(instant);
  for (const e of snapshot.entries) {
    if (e.register !== "exceptions" || (e.op !== "grant" && e.op !== "renew")) continue;
    if (e.body.subject.control !== control || !e.body.subject.entities.includes(entity)) continue;
    if (e.body.expiry === null || !(at < Date.parse(e.body.expiry))) continue;
    return { entry: e.id, expiry: e.body.expiry };
  }
  return null;
}

/** What the criterion read, recorded in one blob the card names: the controls (by hash), the baseline, the register snapshot the run was bound to, the window and each result. */
export interface CriterionInputs {
  format: 1; controls: ControlsInput; baseline: BaselineInput | null; register: { version: string; snapshot: Snapshot } | null; window: { from: string; to: string }; results: CompareResult[];
}
const isControl = (c: unknown): boolean => isObj(c) && Object.keys(c).sort().join() === CONTROL_KEYS.slice().sort().join() && controlsProblem({ controls: [c] }, null) === null;
const isResult = (r: unknown): boolean =>
  isObj(r) && ["card", "step", "pivot", "blob"].every((k) => isStr(r[k]) && r[k] !== "") && (r.partial === undefined || isStr(r.partial)) && (r.limit === undefined || (isCount(r.limit) && r.limit >= 1))
  && Object.keys(r).every((k) => ["card", "step", "pivot", "blob", "partial", "limit"].includes(k));
const isBaseline = (b: unknown): boolean =>
  isObj(b) && Object.keys(b).sort().join() === "declared,hash,id" && isStr(b.id) && isStr(b.hash) && HASH.test(b.hash) && baselineProblem({ declared: b.declared }) === null;

export function isCriterionInputs(x: unknown): x is CriterionInputs {
  if (!isObj(x) || Object.keys(x).sort().join() !== "baseline,controls,format,register,results,window" || x.format !== 1) return false;
  const c = x.controls, w = x.window, r = x.register;
  if (!isObj(c) || Object.keys(c).sort().join() !== "controls,hash,id" || !isStr(c.id) || !isStr(c.hash) || !HASH.test(c.hash) || !Array.isArray(c.controls) || c.controls.length > CONTROLS_MAX || !c.controls.every(isControl)) return false;
  if (!isObj(w) || Object.keys(w).sort().join() !== "from,to" || !isInstant(w.from) || !isInstant(w.to)) return false;
  if (!(x.baseline === null || isBaseline(x.baseline))) return false;
  if (!(r === null || (isObj(r) && Object.keys(r).sort().join() === "snapshot,version" && isStr(r.version) && HASH.test(r.version) && isObj(r.snapshot) && r.snapshot.format === 1 && Array.isArray(r.snapshot.entries)))) return false;
  return Array.isArray(x.results) && x.results.every(isResult);
}

const lt = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
/**
 * The criterion's items: for each control, its test run as a compare rule over the recorded results, each item tagged with the control; a deviate item with an active
 * exception of the snapshot at its instant (its interval's end, else the window's end) is marked `waived`, its verdict untouched. `coverage` counts controls: checked
 * is those with a measured item that is not unknown. Throws what compareRows throws for a rule or window it cannot read.
 */
export function criterionRows(inputs: CriterionInputs, rowsOf: RowsOf): { items: CriterionItem[]; coverage: CrCoverage; waived: number } {
  const items: CriterionItem[] = [];
  let checked = 0;
  for (const control of inputs.controls.controls) {
    const made = compareRows({ format: 1, rules: [control.test], declared: [], window: inputs.window, results: inputs.results, ...(inputs.baseline === null ? {} : { baseline: inputs.baseline }) }, rowsOf);
    if (made.items.some((i) => i.verdict !== "unknown")) checked++;
    for (const i of made.items) {
      const waiver = i.verdict === "deviate" && i.basis === "measured" ? waiverOf(inputs.register?.snapshot ?? null, control.id, i.entity, i.interval?.to ?? inputs.window.to) : null;
      items.push({ ...i, control: control.id, ...(waiver === null ? {} : { waived: waiver }) });
    }
  }
  items.sort((a, b) => lt(a.control, b.control) || lt(a.entity, b.entity) || lt(a.cause, b.cause) || lt(a.check, b.check) || lt(a.observed, b.observed));
  return { items, coverage: { checked, in_scope: inputs.controls.controls.length }, waived: items.filter((i) => i.waived !== undefined).length };
}
