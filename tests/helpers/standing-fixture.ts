// Slice 20, Task 3: a simulated workbench, a weekly trigger, and cases it fired brought to their plan gate by hand (no model runs). Synthetic only.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import type { CaseSession } from "../../src/core/session";
import type { Actor, Draft, Plan, PlanStep, Product } from "../../src/core/types";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import type { Pipeline } from "../../src/pipeline/manifests";
import { standingHostOf } from "../../src/pipeline/standing";
import { fireTriggers } from "../../src/pipeline/triggers";
import type { TriggerRef } from "../../src/pipeline/triggers";

export const START = "2026-11-30T00:00:00.000Z";
export const person: Actor = { kind: "human", id: "alex" };
export const ENGINE: Actor = { kind: "system", id: "engine" };
export const agent: Actor = { kind: "agent", id: "planner", stage: "plan", profile: "investigation", model: "m", effort: null, where: "machine" };
const WINDOW = { from: null, to: null };
const STAGE = { id: "plan", title: "Plan", phase: null, runs: "agent" as const, gate: "plan" as const, reviews: false, model: null };
const step = (id: string, pivot: string, free: boolean, amount: number | null): PlanStep => ({
  id, subgoal: "g1", pivot, source: "src", from: { type: "address", value: "192.0.2.1" }, to: "verdict", window: WINDOW, needs_window: false, free, weight: free ? 0 : 5,
  estimate: amount === null ? null : { amount, unit: "lookups" }, empty_means: "not-seen", warnings: [],
});
/** s1 free (pivot free_hop); s2 costly, priced 3 (pivot verdict); s3 costly, priced 9 (pivot deep); s4 costly, unpriced (pivot verdict). */
export const PLAN = (id: string): Plan => ({
  id, goal: "what changed", window: WINDOW, subgoals: [{ id: "g1", title: "G", question: "Q?", steps: ["s1", "s2", "s3", "s4"] }],
  steps: [step("s1", "free_hop", true, null), step("s2", "verdict", false, 3), step("s3", "deep", false, 9), step("s4", "verdict", false, null)],
});
export const refs = (over: Partial<TriggerRef["decl"]> = {}): TriggerRef[] => [{ loop: "posture", decl: { id: "weekly", schedule: { oncalendar: "weekly" }, question: "What changed?", overlap: "allow", ...over } }];
export const product = (n: number): Product => ({ objective: "o", question: "q", marking: "TLP:GREEN", summary: `week ${n}`, key_findings: [], gaps_and_limits: "", alternatives: "", assessment: "a", sources: [], assumptions: [], change: "" } as unknown as Product);

export interface Env {
  dir: string; wb: Workbench; at(iso: string): void; now(): string;
  config: ReturnType<typeof loadConfig>;
  /** deps for acceptPlan: no gated stage, so no rule; the standing host over this workbench */
  deps(): { pipeline: Pipeline; config: ReturnType<typeof loadConfig>; standing: ReturnType<typeof standingHostOf> };
  /** Fires what is due at `iso` (one trigger, no cap beyond 16) and returns the new cases. */
  fire(iso: string, r?: TriggerRef[]): string[];
  /** Starts a run in the case and proposes PLAN: it now waits for a person at the plan gate. */
  toPlanGate(id: string): CaseSession;
  publish(id: string, n: number): void;
  close(): void;
}
export function env(): Env {
  const dir = mkdtempSync(join(tmpdir(), "standing-"));
  let clock = START;
  const wb = Workbench.open(join(dir, "wb"), { synthetic: true, sim_clock: { start: START }, now: () => clock, onError: () => {} });
  const config = loadConfig({ env: {}, home: dir, repoRoot: dir });
  return {
    dir, wb, config, at: (iso) => { clock = iso; }, now: () => clock,
    deps: () => ({ pipeline: { id: "default", hash: "h", stages: [] } as unknown as Pipeline, config, standing: standingHostOf(wb) }),
    fire(iso, r = refs()) { clock = iso; return fireTriggers(wb, r, { now: iso, since: START, cap: 16, source: null, mode: "sim" }).made.map((m) => m.case); },
    toPlanGate(id) {
      const s = wb.session(id);
      s.commit((_st, ids) => [{ type: "run.started", actor: person, payload: { run: ids.next("run"), pipeline: "default", pipeline_hash: "h", stages: [STAGE] } }]);
      s.commit((st) => [{ type: "gate.waiting", actor: ENGINE, run: st.run.id, payload: { gate: "plan" } }]);
      s.commit((_st, ids) => [{ type: "plan.proposed", actor: agent, payload: { plan: PLAN(ids.next("plan")) } }]);
      return s;
    },
    publish(id, n) {
      const s = wb.session(id);
      const p = product(n);
      const draft: Draft = { n: 1, hash: sha256Hex(canonical(p as unknown as Json)), author: ENGINE, product: p, reason: "r" };
      s.commit(() => [
        { type: "draft.revised", actor: draft.author, payload: { draft }, run: "run-1", stage: "publish" },
        { type: "product.published", actor: person, payload: { n: 1, draft_hash: draft.hash, head_hash: "h", dir: "published/1", bundle: s.blobs.put("{}") }, run: "run-1", stage: "publish" },
      ]);
    },
    close() { try { wb.close(); } catch { /* closed */ } rmSync(dir, { recursive: true, force: true }); },
  };
}


// ---------- deadlines (Part B) ----------
import type { DeadlineDecl } from "../../src/core/deadline";
import type { HandoffDecl } from "../../src/core/handoff";
export const DEADLINE: DeadlineDecl = { id: "report-due", starts: "fired", within: "2d", product: { kind: "assessment" } };
export const LATE: HandoffDecl = { id: "late", edge: "notify", owner_seat: "soc-lead", on_deadline: "report-due" };
/** A loops catalog that says what a loop declares: enough for `declsOf` and the deadline pass. */
export const stubLoops = (decl: { deadlines?: DeadlineDecl[]; handoffs?: HandoffDecl[] }) => {
  const loop = { manifest: { handoffs: decl.handoffs ?? [], deadlines: decl.deadlines ?? [], triggers: [] } };
  return { current: () => loop, atHash: () => loop, problems: () => [], list: () => [{ id: "posture", manifest: loop.manifest, loop, problems: [] }] } as never;
};
/** A person's signed publish gate in the case (the stage `publish`), as a signed gate leaves it. */
export function signPublish(s: CaseSession, stage = "publish"): number {
  return s.commit(() => [{ type: "gate.signed", actor: person, payload: { gate: "publish", stage, seat: "soc-l2", draft_hash: null, plan: null } }])[0]!.seq;
}
