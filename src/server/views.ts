import { isPlainObject } from "../core/canonical";
import { latestSignOffs, qualifies, seatsHeld, smallOrg, sodFailures, sodVerdict, SOD_CLAUSES } from "../core/org";
import type { EffectiveRule, Org, SignOff, Signer } from "../core/org";
import type { CaseSession } from "../core/session";
import { sodContextOf } from "../core/state";
import type { CaseState } from "../core/state";
import type { Marking, ModelChoice } from "../core/types";
import type { GateView, InventoryView, Me, ModelView, PivotView, PlaybookView, Reference, SourceView } from "../core/wire";
import { boundOrg, currentSignOffs, failureText, ruleAtGate } from "../pipeline/signoff";
import { termsOf } from "../agents/draft";
import { STAGE_TOOL_NAMES } from "../agents/tools";
import { scrub } from "../agents/tools/kit";
import { mayGo } from "../agents/pack";
import { pivotWeight } from "../modules/manifests";
import { fromText, maxLookups, whenText } from "../modules/playbooks";
import type { EngineDeps } from "../pipeline/engine";
import { SEND_BACK_CAP } from "../pipeline/next";
import { CANDIDATES_MAX, REPEATS_MAX, TASKS_MAX } from "../core/state";

/** Text that came from a source, a manifest or an exception, safe to send. */
export function shown(deps: EngineDeps, text: string): string {
  return scrub(deps.runner.registry, text);
}

const sentence = (id: string): string => (id === "" ? id : id[0]!.toUpperCase() + id.slice(1).replace(/[_-]+/g, " "));

/** What may be asked, from the registry. A source is described without its location, credential, user, folder or root. */
export function referenceOf(deps: EngineDeps): Reference {
  const { registry } = deps.runner;
  const sources: SourceView[] = registry.sources().map((x) => ({
    id: x.id, title: shown(deps, x.title), connector: x.connector, marking: x.marking, where: x.where, confirmed: x.confirmed, adhoc: x.adhoc,
    cost: { weight: x.cost.weight, unit: x.cost.unit }, quality: shown(deps, x.quality),
  }));
  const pivots: PivotView[] = registry.pivots().map((p) => {
    const source = registry.source(p.source);
    const weight = source === null ? (p.weight ?? 0) : pivotWeight(p, source);
    return { id: p.id, title: shown(deps, p.title), from: p.from, to: p.to, source: p.source, free: weight === 0, weight, needs_window: p.needs_window, empty_means: p.empty_means, inventory: p.inventory };
  });
  const objectives = registry.all("objective").map((m) => {
    const list = Array.isArray(m.body.measures) ? (m.body.measures as unknown[]) : [];
    const measures = list.flatMap((x) => (isPlainObject(x) && typeof x.id === "string" && (x.kind === "mop" || x.kind === "moe") && typeof x.title === "string"
      ? [{ id: x.id, kind: x.kind as "mop" | "moe", title: shown(deps, x.title) }] : []));
    return { id: m.id, title: shown(deps, typeof m.body.title === "string" ? m.body.title : m.id), measures };
  });
  const phases: Reference["phases"] = [];
  for (const stage of deps.pipeline.stages) {
    if (stage.phase !== null && !phases.some((p) => p.id === stage.phase)) phases.push({ id: stage.phase, title: sentence(stage.phase) });
  }
  const playbooks: PlaybookView[] = registry.playbooks().map((p) => ({
    id: p.id, title: shown(deps, p.title), about: shown(deps, p.about), inputs: p.inputs.map((i) => ({ name: i.name, type: i.type })),
    steps: p.steps.map((s) => ({ id: s.id, pivot: s.pivot, from: fromText(s), when: whenText(s), max_values: s.max_values })),
    end: [...p.end], free: registry.costlyPivots(p).length === 0, max_lookups: maxLookups(p),
  }));
  const inventories: InventoryView[] = registry.inventories().map((i) => ({
    id: i.id, title: shown(deps, i.title), holds: i.holds, scope: shown(deps, i.scope), complete: i.complete,
  }));
  return {
    types: registry.types().map((t) => ({ id: t.id, title: shown(deps, t.title) })), sources, pivots, objectives, phases,
    profile: { id: deps.profile.id, title: shown(deps, deps.profile.title) }, send_back_cap: SEND_BACK_CAP, playbooks, inventories,
    likelihood: likelihoodTerms(deps),
    stage_tools: [...STAGE_TOOL_NAMES], stage_models: stageModels(deps),
    case_types: [...(deps.case_types ?? [])].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map((t) => ({ id: t.id, title: shown(deps, t.title), about: shown(deps, t.about) })),
    improve: {
      max_tasks: Math.min(deps.config.improve.max_tasks, TASKS_MAX), max_candidates: Math.min(deps.config.improve.max_candidates, CANDIDATES_MAX),
      max_repeats: Math.min(deps.config.improve.max_repeats, REPEATS_MAX),
    },
  };
}

/** Every model and fast model a stage of a usable loop (or of the default pipeline) names, once each, sorted by provider, model and effort with `<`. */
function stageModels(deps: EngineDeps): ModelChoice[] {
  const seen = new Map<string, ModelChoice>();
  const stages = [...deps.pipeline.stages, ...(deps.loops?.list() ?? []).flatMap((x) => x.loop?.pipeline.stages ?? [])];
  for (const st of stages) {
    for (const m of [st.model, st.fast_model ?? null]) {
      if (m === null) continue;
      const choice: ModelChoice = { provider: m.provider, model: m.model, effort: m.effort ?? null };
      seen.set(JSON.stringify([choice.provider, choice.model, choice.effort]), choice);
    }
  }
  const lt = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  return [...seen.entries()].sort((a, b) => lt(a[0], b[0])).map(([, m]) => m);
}

/** The profile standard's likelihood terms, in the standard's order (least likely first); [] when it lists none. */
function likelihoodTerms(deps: EngineDeps): string[] {
  const standard = deps.profile.standard === null ? null : deps.registry.get("standard", deps.profile.standard);
  return (termsOf(standard?.body ?? null)?.likelihood ?? []).map((t) => shown(deps, t));
}

/** How long a provider may take to list its models before it is given up on. Tests may change it. */
export const LIMITS = { modelListMs: 5000 };

/** Every model every provider lists, each marked allowed or not for this marking under the policy. A provider that cannot list, or takes more than LIMITS.modelListMs, is left out; `onSlow` hears of the slow ones. */
export async function modelsFor(deps: EngineDeps, marking: Marking, onSlow?: (provider: string) => void): Promise<ModelView[]> {
  const lists = await Promise.all(deps.providers.all().map(async (provider) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const slow = new Promise<never>((_, reject) => { timer = setTimeout(() => { onSlow?.(provider.id); reject(new Error("slow")); }, LIMITS.modelListMs); });
      slow.catch(() => undefined);
      return (await Promise.race([provider.models(), slow])).map((m): ModelView => {
        const allowed = mayGo(marking, provider.where, deps.config.marking_policy);
        return {
          provider: provider.id, model: m.id, where: provider.where, efforts: m.efforts, context: m.context, allowed,
          reason: allowed ? null : `${marking} may not go to a ${provider.where} model`,
        };
      });
    } catch {
      return [];
    } finally {
      clearTimeout(timer);
    }
  }));
  return lists.flat();
}

// ---------- seats (slice 17) ----------

/** Who the person is in the org the configuration names: the org, and the seats they hold at `at`. With none, the small-org default's seat. */
export function meInOrg(deps: EngineDeps, user: string, at: string): Pick<Me, "org" | "seats"> {
  const loaded = deps.org ?? null;
  const org: Org = loaded?.org ?? smallOrg(user);
  return {
    org: loaded === null ? null : { id: org.id, title: shown(deps, org.title), synthetic: org.synthetic },
    seats: seatsHeld(org, { person: user }, at).map((s) => s.id),
  };
}

/** How many more signers the gate the run waits at needs: at a decision gate, for the option most of them name. 0 at a gate with no rule. */
export function neededAt(state: Readonly<CaseState>): number {
  const rule = ruleAtGate(state);
  if (rule === null) return 0;
  return Math.max(0, rule.quorum - agreeing(rule, latestSignOffs(currentSignOffs(state))));
}
function agreeing(rule: EffectiveRule, latest: readonly SignOff[]): number {
  if (rule.options === null) return latest.length;
  return Math.max(0, ...rule.options.map((o) => latest.filter((s) => s.option === o.id).length));
}

const EMPTY_LISTS = { signoffs: [], needed: 0, may_sign: [], clauses: [], by_policy: [], personas: [] };

/**
 * The gate the run waits at, as `user` may sign it at `at`: the rule, the sign-offs that count, the seats they may sign as, the clauses they
 * fail (with the same words the sign-off's refusal gives) and, in a synthetic setup under a synthetic bound org, each persona and whether it
 * may sign. Reads the session and the bound org; computes from the same functions the sign-off checks with.
 */
export function gateView(session: CaseSession, deps: EngineDeps, user: string, at: string): GateView {
  const state = session.state;
  const gate = state.run.status === "waiting" ? state.run.waiting : null;
  const rule = ruleAtGate(state);
  if (rule === null) return { gate, rule: null, ...EMPTY_LISTS };
  const bound = boundOrg(session);
  const org = bound ?? smallOrg(user);
  const me: Signer = { person: user };
  const entries = session.entries();
  const ctx = sodContextOf(entries, state.seq + 1);
  const failures = sodFailures(org, rule, me, at, ctx);
  const signoffs = latestSignOffs(currentSignOffs(state)) as ReturnType<typeof currentSignOffs>;
  const synthetic = deps.synthetic === true && bound !== null && bound.synthetic && state.org.bound?.synthetic === true;
  return {
    gate, rule,
    signoffs: signoffs.map((x) => ({
      seq: x.seq, ts: x.ts, seat: x.seat, signer: x.signer,
      ...(x.option !== undefined ? { option: x.option } : {}), ...(x.conditions !== undefined ? { conditions: [...x.conditions] } : {}),
      ...(x.expiry !== undefined && x.expiry !== null ? { expiry: x.expiry } : {}), ...(x.note !== undefined ? { note: shown(deps, x.note) } : {}),
      ...(x.simulated === true ? { simulated: true as const } : {}), ...(x.played_by !== undefined ? { played_by: x.played_by } : {}),
      ...(x.by_policy !== undefined ? { by_policy: [...x.by_policy] } : {}),
    })),
    needed: neededAt(state),
    may_sign: seatsHeld(org, me, at).filter((s) => qualifies(org, rule, me, s.id, at) === null).map((s) => s.id),
    clauses: failures.map((f) => ({ clause: f.clause, about: f.about, text: shown(deps, failureText(entries, f, me)) })),
    by_policy: org.policy.single_signer_sod ? SOD_CLAUSES.filter((c) => failures.some((f) => f.clause === c)) : [],
    personas: !synthetic ? [] : org.personas.map((p) => {
      const who: Signer = { persona: p.id };
      const seat = qualifies(org, rule, who, p.seat, at);
      const sod = seat === null ? sodVerdict(org, rule, who, at, ctx) : null;
      const why = seat ?? (sod !== null && "problem" in sod ? sod.problem : null);
      return { id: p.id, seat: p.seat, may_sign: why === null, why: why === null ? null : shown(deps, why) };
    }),
  };
}
