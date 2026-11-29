// `bun run synth reviews` and `bun run synth sign` (slice 17). reviews: for each review loop of a synthetic setup, a case titled
// "[synthetic] <loop title>", asked for by the system owner's persona, its package (`<synth>/documents/<loop>.md`) added as the person's
// statements with addDocument, and its run started as the person and advanced to its decision gate; in a --scripted setup its agent stages
// run on the review script, which the build made from the packages alone. A loop that already has its review case gets none: running it
// twice is idempotent. sign: the person makes a persona of the bound org sign the gate a case waits at (Engine.simulateSign), and the run is
// advanced: a sign-off that completes the quorum publishes, marked simulated. Personas sign only here, in a synthetic setup.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { compose } from "../cli/compose";
import { hostsFor } from "../cli/improve";
import { Refused } from "../core/refused";
import type { CaseSession } from "../core/session";
import { blockers, latestDraft } from "../core/state";
import type { Marking } from "../core/types";
import { Workbench, WorkbenchLockedError } from "../core/workbench";
import type { Engine } from "../pipeline/engine";
import { addDocument } from "../pipeline/person";
import { currentSignOffs, ruleAtGate } from "../pipeline/signoff";
import { DOCUMENTS } from "./build";
import { PACKAGE_VERSION, REVIEW_SCRIPT, REVIEWS, reviewWindow } from "./review-script";
import type { Review } from "./review-script";
import { SYNTHETIC_PREFIX } from "./setup";
import type { SynthContext } from "./setup";

export { REVIEWS };
export type { Review };

/** The persona every review case is asked for by: the business's system owner, a requester who signs nothing. */
export const REQUESTER_PERSONA = "persona-sysowner";
/** The objective of a review case, the overlay's: the checks ask that a product state one. */
export const REVIEW_OBJECTIVE = "review-objective";
const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));
const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim();

/** What `synth sign` is given: the case, the persona, and the persona's choice at a decision gate. */
export interface SignOptions { case: string; persona: string; option?: string; conditions: string[]; expiry: string | null; note: string | null }

/** Opens the setup's workbench (synthetic, as its configuration says), composes it and hosts its engines; `fn` runs with them, then all is closed. */
async function withWorkbench(ctx: SynthContext, what: string, fn: (wb: Workbench, host: ReturnType<typeof hostsFor>, deps: ReturnType<typeof compose>["deps"]) => Promise<number>): Promise<number> {
  const { config, io } = ctx;
  let wb: Workbench | null = null;
  let composed: ReturnType<typeof compose> | null = null;
  let host: ReturnType<typeof hostsFor> | null = null;
  try {
    wb = Workbench.open(config.data_dir, { synthetic: config.synthetic, store: config.cases.store, max_case_bytes: config.cases.max_bytes, memory: config.memory.store, onError: (e) => io.error(`workbench: ${messageOf(e)}`) });
    composed = compose(config, wb);
    host = hostsFor(wb, composed.deps, (e) => io.error(`${what}: ${messageOf(e)}`));
    return await fn(wb, host, composed.deps);
  } catch (err) {
    if (err instanceof WorkbenchLockedError) {
      io.error(`${err.message}; stop the server or the command that holds it, then try again`);
      return 1;
    }
    throw err;
  } finally {
    try { host?.close(); } catch { /* closed */ }
    try { composed?.close(); } catch { /* the pool is already closed */ }
    try { wb?.close(); } catch (err) { io.error(`closing the workbench failed: ${messageOf(err)}`); }
  }
}

/** Where the run is, in words: at its decision gate (with its seats and quorum), or elsewhere and why. */
function whereIs(session: CaseSession): { atGate: boolean; line: string } {
  const s = session.state;
  const rule = ruleAtGate(s);
  if (s.run.status === "waiting" && s.run.waiting === "publish") {
    const draft = latestDraft(s);
    const b = draft === null ? ["there is no draft"] : blockers(s, draft.hash);
    if (b.length > 0) return { atGate: false, line: `at its decision gate, blocked: ${b.map(oneLine).join("; ")}` };
    const signed = currentSignOffs(s).length;
    return { atGate: true, line: rule === null ? "waiting at its publish gate" : `waiting at its decision gate (${rule.seats.join(" or ")}, quorum ${rule.quorum}; ${signed} of ${rule.quorum} signed)` };
  }
  if (s.run.status === "finished") return { atGate: false, line: `finished (${s.run.outcome ?? "no outcome"})` };
  const at = s.run.current !== null ? `stage ${s.run.current} (${s.run.status})` : s.run.status;
  return { atGate: false, line: `stopped at ${at}${s.run.pause_reason === null ? "" : `: ${oneLine(s.run.pause_reason)}`}` };
}

/** `bun run synth reviews`: one case per review loop that has none yet, each run to its decision gate. 0 when each reached it, else 1. */
export async function synthReviews(ctx: SynthContext, opts: { marking?: Marking } = {}): Promise<number> {
  const { config, io, human, dir, setup } = ctx;
  const marking = opts.marking ?? "TLP:GREEN";
  const texts = new Map<string, string>();
  for (const r of REVIEWS) {
    const file = join(dir, DOCUMENTS, `${r.document}.md`);
    try { texts.set(r.loop, readFileSync(file, "utf8")); } catch { io.error(`${file}: the package of ${r.loop} cannot be read; this setup was built before the review loops (rebuild it)`); return 1; }
  }
  return withWorkbench(ctx, "reviews", async (wb, host, deps) => {
    const have = wb.listCases().filter((c) => REVIEWS.some((r) => c.loop === r.loop && c.title === `${SYNTHETIC_PREFIX}${r.title}`));
    const wanted = REVIEWS.filter((r) => !have.some((c) => c.loop === r.loop));
    if (wanted.length === 0) {
      io.log(`no review case made: each review loop already has its case (${REVIEWS.map((r) => `${have.find((c) => c.loop === r.loop)!.id} for ${r.loop}`).join(", ")})`);
      return 0;
    }
    for (const r of wanted) {
      if (deps.loops === undefined || deps.loops.current(r.loop) === null) {
        io.error(`there is no usable loop ${r.loop}: ${deps.loops?.problems(r.loop).join("; ") || "it is not loaded"}`);
        return 1;
      }
    }
    const types = (deps.case_types ?? []).map((t) => t.id);
    let code = 0;
    for (const r of wanted) {
      const loop = deps.loops!.current(r.loop)!;
      const type = loop.manifest.case_type ?? null;
      if (type !== null && !types.includes(type)) { io.error(`${r.loop}: "${type}" is not a case type; one of ${types.join(", ")}`); code = 1; continue; }
      const session = wb.createCase(
        { title: `${SYNTHETIC_PREFIX}${r.title}`, asked: r.question, why: `synthetic review, seed ${setup.params.seed}`, starting: [], window: reviewWindow(setup.params), objective: REVIEW_OBJECTIVE, marking },
        human, { loop: r.loop, ...(type === null ? {} : { type }), ...(config.org === null ? {} : { requested_by: { persona: REQUESTER_PERSONA } }) },
      );
      const parts = addDocument(session, deps.runner, { actor: human, name: r.document, version: PACKAGE_VERSION, text: texts.get(r.loop)!, marking: null });
      const engine: Engine = host.engine(session.id);
      // a --scripted setup's stages name a script that is not shipped; a review case runs on the review script, made from its package alone
      if (setup.model === "scripted") {
        for (const st of loop.pipeline.stages.filter((x) => x.runs === "agent")) engine.setModel(st.id, { provider: "scripted", model: REVIEW_SCRIPT, effort: null }, human);
      }
      try {
        engine.start(human);
        await engine.advance();
      } catch (err) {
        if (!(err instanceof Refused)) throw err;
        io.error(`${session.id} for ${r.loop}: the run was refused: ${err.message}`);
        code = 1;
        continue;
      }
      const at = whereIs(session);
      const line = `made ${session.id} for ${r.loop} (synthetic): its package in ${parts.length} statements, ${at.line}`;
      if (at.atGate) io.log(line);
      else { io.error(line); code = 1; }
    }
    return code;
  });
}

/** `bun run synth sign`: a persona signs the gate the case waits at, and the run goes on; 0 when the sign-off was recorded. */
export async function synthSign(ctx: SynthContext, opts: SignOptions): Promise<number> {
  const { io, human } = ctx;
  return withWorkbench(ctx, "sign", async (wb, host) => {
    let session: CaseSession;
    try { session = wb.session(opts.case); } catch (err) { io.error(`${opts.case}: ${messageOf(err)}`); return 1; }
    const engine = host.engine(session.id);
    try {
      engine.simulateSign({
        actor: human, persona: opts.persona,
        ...(opts.option === undefined ? {} : { option: opts.option }),
        ...(opts.conditions.length === 0 ? {} : { conditions: opts.conditions }),
        ...(opts.expiry === null ? {} : { expiry: opts.expiry }),
        ...(opts.note === null ? {} : { note: opts.note }),
      });
    } catch (err) {
      if (!(err instanceof Refused)) throw err;
      io.error(`${session.id}: ${opts.persona} may not sign: ${err.message}`);
      return 1;
    }
    const signed = session.entries().filter((e) => e.type === "gate.signed").at(-1)!;
    const p = signed.payload as { seat: string; option?: string };
    const head = `${session.id}: ${opts.persona} signed as ${p.seat}${p.option === undefined ? "" : ` for ${p.option}`} (simulated, played by ${human.id})`;
    await engine.advance();
    const s = session.state;
    const published = session.entries().some((e) => e.type === "product.published" && e.seq > signed.seq);
    if (published) {
      const decision = session.entries().find((e) => e.type === "decision.recorded" && e.seq > signed.seq);
      const d = decision === undefined ? "" : `; decision ${(decision.payload as { option: string }).option}`;
      io.log(`${head}; published (simulated)${d}; the run is ${s.run.status}`);
    } else {
      io.log(`${head}; ${whereIs(session).line}`);
    }
    return 0;
  });
}
