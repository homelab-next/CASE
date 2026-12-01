// The terms of a multi-signer plan gate (slice 23, task 4a): what each signer of the gate signs is the hash of the accepted steps (in the plan's order), their budgets and the scope record's
// hash (null when the loop requires none). The acceptance must carry the same terms every counted sign-off carries; verify recomputes it from the acceptance's own payload. Pure and browser-safe.
import { canonical } from "./canonical";
import type { Json } from "./canonical";
import { sha256Hex } from "./hash";

/** The sha256 of the canonical form of { steps, budgets, scope }: `scope` is the scope record's hash, or null. */
export const planTerms = (steps: readonly string[], budgets: Readonly<Record<string, number>>, scopeHash: string | null): string =>
  sha256Hex(canonical({ steps: [...steps], budgets: { ...budgets }, scope: scopeHash } as unknown as Json));
