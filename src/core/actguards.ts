// The action store's two entries (slice 25), pure: the exact shape of `action.opened` and `action.entered`, the action id (`A-` and four digits), and the canonical spelling of a target.
// Nothing here reads a clock, a file or a hash. An action is written by the workbench alone, in a synthetic effects setup, from the `action.executed` a person's command made in a case.
import { isInstant } from "./clock";
import { ACTION_LIMITS, isEffectAction } from "./effect-kinds";
import type { EffectAction } from "./effect-kinds";
import { ID_PATTERN } from "./org";
import { isBool, isObj, isStr } from "./state/guards";
import { isCount } from "./state/shapes";

export const ACTION_ID = /^A-[0-9]{4}$/;
/** A target is the exact name the public inventory holds: 1 to 64 printable ASCII characters, no space. Whether it is a member of the inventory is the connector's check. */
export const TARGET_SPELLING = /^[\x21-\x7e]{1,64}$/;
const HASH = /^[0-9a-f]{64}$/;
const CASE_ID = /^[A-Za-z0-9._-]{1,64}$/;

export const actionIdOf = (n: number): string => `A-${String(n).padStart(4, "0")}`;
export const isActionId = (x: unknown): x is string => isStr(x) && ACTION_ID.test(x);
export const isTarget = (x: unknown): x is string => isStr(x) && TARGET_SPELLING.test(x) && x.length <= ACTION_LIMITS.target_chars;

export interface OpenedPayload { synthetic: boolean }
/** In the store, by the workbench: one executed action, with the source entry (the case's `action.executed`: case, seq, hash) it comes from, and the person who executed it. */
export interface EnteredPayload { id: string; case: string; seq: number; hash: string; kind: EffectAction; target: string; at: string; n: number; actor: string }

const KEYS = ["id", "case", "seq", "hash", "kind", "target", "at", "n", "actor"];
const exact = (x: Record<string, unknown>, keys: readonly string[]): boolean => {
  const have = Object.keys(x);
  return have.length === keys.length && keys.every((k) => Object.hasOwn(x, k));
};

export const isOpened = (x: unknown): x is OpenedPayload => isObj(x) && exact(x, ["synthetic"]) && isBool(x.synthetic);
export const isEntered = (x: unknown): x is EnteredPayload =>
  isObj(x) && exact(x, KEYS) && isActionId(x.id) && isStr(x.case) && CASE_ID.test(x.case) && isCount(x.seq) && x.seq >= 1 && isStr(x.hash) && HASH.test(x.hash)
  && isEffectAction(x.kind) && isTarget(x.target) && isInstant(x.at) && isCount(x.n) && x.n >= 1 && x.id === actionIdOf(x.n) && isStr(x.actor) && ID_PATTERN.test(x.actor);
