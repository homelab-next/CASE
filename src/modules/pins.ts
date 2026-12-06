import { canonical } from "../core/canonical";
import type { Json } from "../core/canonical";
import { sha256Hex } from "../core/hash";
import type { PlanStep } from "../core/types";
import type { Registry } from "./registry";

/**
 * Whether `recorded`, a pivot hash a ledger holds, is of the pivot as it is loaded now. Since PATH 0.17 a pivot's hash is its own item's;
 * a record made before then holds its file's, which still stands for it while that file's bytes are the same.
 */
export function samePivot(registry: Pick<Registry, "get">, pivot: { id: string; hash: string }, recorded: string | null): boolean {
  return recorded !== null && (recorded === pivot.hash || recorded === registry.get("pivot", pivot.id)?.hash);
}

type HashOf = (registry: Registry, id: string) => string | null;
const itemHash: HashOf = (registry, id) => registry.pivot(id)?.hash ?? null;
/** The rule before PATH 0.17: the pivot's file. */
const fileHash: HashOf = (registry, id) => (registry.pivot(id) === null ? null : registry.get("pivot", id)?.hash ?? null);

/** [pivot id, pivot hash, inventory id | null, inventory hash | null]; null when the pivot, or the inventory it names, is not loaded. */
function pivotPin(registry: Registry, id: string, hashOf: HashOf): Json[] | null {
  const p = registry.pivot(id);
  const hash = hashOf(registry, id);
  if (p === null || hash === null) return null;
  if (p.inventory === null) return [id, hash, null, null];
  const inv = registry.inventory(p.inventory);
  return inv === null ? null : [id, hash, inv.id, inv.hash];
}

/** sha256Hex(canonical(x)). Playbook step: x = [playbook hash, ...steps.map(s => [s.pivot, pivot hash, inventory id | null, inventory hash | null])].
 *  Route step: x = [pivot id, pivot hash, inventory id | null, inventory hash | null]. Null when the playbook or a pivot is not loaded. */
export function stepPins(registry: Registry, step: Pick<PlanStep, "pivot" | "playbook">, hashOf: HashOf = itemHash): string | null {
  if (step.playbook !== undefined) {
    const p = registry.playbook(step.playbook.id);
    if (p === null) return null;
    const pins: Json[] = [p.hash];
    for (const s of p.steps) {
      const pin = pivotPin(registry, s.pivot, hashOf);
      if (pin === null) return null;
      pins.push(pin);
    }
    return sha256Hex(canonical(pins));
  }
  const pin = pivotPin(registry, step.pivot, hashOf);
  return pin === null ? null : sha256Hex(canonical(pin));
}

/** Whether a plan step's recorded pins are of what is loaded now, by today's rule or the one a plan accepted before PATH 0.17 was pinned by. */
export function pinsHold(registry: Registry, step: Pick<PlanStep, "pivot" | "playbook">, recorded: string): boolean {
  const now = stepPins(registry, step);
  return now !== null && (now === recorded || stepPins(registry, step, fileHash) === recorded);
}
