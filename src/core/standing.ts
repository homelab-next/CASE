// A standing budget (slice 20), pure and browser-safe: a person, at a plan gate of a trigger's case, grants a bounded budget that later runs of the same trigger
// may draw on at THEIR plan gates. It only supplies the budget a person would type there: nothing spends unattended, the plan gate is still passed by a person (a
// persona in a synthetic setup), and a draw needs the person's own acceptance. Bounded in steps (pivot ids), amount per step, uses and expiry; revocable by a person.
import { isNum, isObj, isStr, isStrList } from "./state/guards";

export const STANDING_MAX_USES = 52;
export const STANDING_MAX_DAYS = 400;
export const STANDING_DEFAULT_STEP_MAX = 5;
export const DAY_MS = 86_400_000;

/** In the grantor's ledger, a person's, in the commit that accepts the plan. `plan_seq` is the seq of that plan.accepted. */
export interface GrantedPayload { id: string; loop: string; trigger: string; steps: string[]; per_step: number; total: number; uses: number; until: string; plan_seq: number }
export interface GrantRef { case: string; id: string; hash: string }
/** In a new case's first commit, by the engine: the open grant of its loop and trigger it may draw on, and the grant's terms (so a draw is judged with the grantor's case not loaded). */
export interface BoundPayload { grant: GrantRef; terms: GrantedPayload }
/** In the drawing case, in the commit that accepts its plan: what the grant paid, by step. */
export interface DrewPayload { grant: GrantRef; plan: string; steps: Record<string, number>; uses_after: number }
/** In the grant's case, by the engine: a draw of its grant, mirrored (idempotent). `head` is the drawing case's standing.drew entry. */
export interface SettledPayload { id: string; case: string; plan: string; amount: number; head: { seq: number; hash: string } }
/** In the grant's case, by a person. */
export interface RevokedPayload { id: string; reason: string }

const isRef = (x: unknown): x is GrantRef => isObj(x) && isStr(x.case) && x.case !== "" && isStr(x.id) && x.id !== "" && isStr(x.hash) && /^[0-9a-f]{64}$/.test(x.hash);
export const isGranted = (x: unknown): x is GrantedPayload =>
  isObj(x) && isStr(x.id) && x.id !== "" && isStr(x.loop) && x.loop !== "" && isStr(x.trigger) && x.trigger !== "" && isStrList(x.steps) && x.steps.length > 0
  && isNum(x.per_step) && x.per_step > 0 && isNum(x.total) && x.total >= x.per_step && isNum(x.uses) && Number.isInteger(x.uses) && x.uses >= 1 && x.uses <= STANDING_MAX_USES && isStr(x.until) && x.until !== "" && Number.isInteger(x.plan_seq);
export const isBound = (x: unknown): x is BoundPayload => isObj(x) && isRef(x.grant) && isGranted(x.terms);
export const isDrew = (x: unknown): x is DrewPayload =>
  isObj(x) && isRef(x.grant) && isStr(x.plan) && x.plan !== "" && isObj(x.steps) && Object.values(x.steps).every((v) => isNum(v) && v > 0) && Object.keys(x.steps).length > 0 && isNum(x.uses_after) && Number.isInteger(x.uses_after) && x.uses_after >= 1;
export const isSettled = (x: unknown): x is SettledPayload =>
  isObj(x) && isStr(x.id) && isStr(x.case) && x.case !== "" && isStr(x.plan) && isNum(x.amount) && x.amount > 0 && isObj(x.head) && Number.isInteger(x.head.seq) && isStr(x.head.hash);
export const isRevoked = (x: unknown): x is RevokedPayload => isObj(x) && isStr(x.id) && x.id !== "" && isStr(x.reason);

/** Why a grant's terms are out of bounds at `at` (the grant's own time), or null. `stepMax` is `limits.standing_step_max`. */
export function grantProblem(g: Pick<GrantedPayload, "per_step" | "total" | "uses" | "until" | "steps">, at: string, stepMax: number): string | null {
  if (!(g.per_step > 0)) return "a standing budget's amount per step must be above zero";
  if (typeof g.total !== "number" || !Number.isFinite(g.total) || !(g.total > 0)) return "a standing budget needs a total amount above zero, the most all its draws may add up to";
  if (g.total < g.per_step) return `a standing budget's total (${g.total}) is below its amount per step (${g.per_step})`;
  if (g.per_step > stepMax) return `a standing budget allows at most ${stepMax} per step (limits.standing_step_max); this asks ${g.per_step}`;
  if (!Number.isInteger(g.uses) || g.uses < 1 || g.uses > STANDING_MAX_USES) return `a standing budget has 1 to ${STANDING_MAX_USES} uses; this asks ${g.uses}`;
  if (g.steps.length === 0) return "a standing budget names at least one step";
  const until = Date.parse(g.until), start = Date.parse(at);
  if (Number.isNaN(until)) return "a standing budget's end must be a time";
  if (until <= start) return "a standing budget must end after it is granted";
  if (until > start + STANDING_MAX_DAYS * DAY_MS) return `a standing budget lasts at most ${STANDING_MAX_DAYS} days`;
  return null;
}
