// `synth clock run --until ISO` and `synth clock fire <loop> <trigger>` (slice 20): the simulated month, driven by code. `run` walks the clock forward from instant to
// instant (the next occurrence of any loaded schedule, the next event, or the end), and at each one ticks: due triggers make their cases and each case runs to its FIRST
// gate. It passes no gate: every case waits there for the person (or a persona, in a synthetic setup). `fire` fires a manual trigger at the clock's now.
import { occurrences } from "../core/trigger";
import { fireManual, tickCases, triggerRefs } from "../pipeline/triggers";
import type { EventSource, FiringRef } from "../pipeline/triggers";
import { composeSources, registerClaimSource, registerExpirySource } from "../pipeline/register-events";
import { actionFollowupSource, alertItemSource, hrLeaveSource, readClaims } from "./events";
import { parseInstant, readClock, writeClock } from "./clock";
import { SynthRefused } from "./setup";
import type { SynthContext } from "./setup";
import { readIndex, recordTruth } from "./tasks";
import { readTriageTruth } from "./triage";
import { withWorkbench } from "./workbench";

const ENGINE_NOTE = "no gate is passed: each case waits at its first gate";

/** The first instant after `now` and up to `until` at which any trigger is next due: a schedule's next occurrence, an event's time; `until` when none. */
function nextInstant(refs: readonly FiringRef[], source: EventSource | null, now: string, until: string, dues: readonly string[] = []): string {
  let next = until;
  // a deadline clock's due time passes at the second after it, so a lapse is seen when it happens and not at the next trigger
  for (const d of dues) { const t = new Date(Date.parse(d) + 1000).toISOString(); if (t > now && t < next) next = t; }
  for (const r of refs) {
    const first = r.decl.schedule === undefined ? undefined : occurrences(r.decl.schedule.oncalendar, now, until)[0];
    if (first !== undefined && first < next) next = first;
    if (r.decl.event !== undefined && source !== null) {
      const e = source.due(r.decl.event, now, until)[0];
      if (e !== undefined && e.at < next) next = e.at;
    }
  }
  return next;
}

/** The due times of every deadline a loaded case started and has neither met nor lapsed. */
function openDues(wb: Parameters<Parameters<typeof withWorkbench>[2]>[0]): string[] {
  const out: string[] = [];
  for (const c of wb.listCases()) {
    const d = wb.session(c.id).state.deadline;
    for (const s of d?.started ?? []) if (!d!.met.some((x) => x.id === s.id) && !d!.lapsed.some((x) => x.id === s.id)) out.push(s.due);
  }
  return out;
}

export async function synthClockRun(ctx: SynthContext, opts: { until: string }): Promise<number> {
  const { dir, io, config } = ctx;
  const clock = readClock(dir);
  if (clock === null) throw new SynthRefused("no simulated clock: run `synth clock start --at <date>` in a fresh setup first");
  const until = parseInstant(opts.until);
  if (until === null) throw new SynthRefused(`--until wants YYYY-MM-DD or YYYY-MM-DDTHH:MM:SSZ, not ${opts.until}`);
  if (until < clock.now) throw new SynthRefused(`the clock goes forward only: now is ${clock.now}, not ${until}`);
  let code = 0;
  await withWorkbench(ctx, "clock run", async (wb, host, deps) => {
    const refs = triggerRefs(deps.loops);
    const index = readIndex(config);
    const taken = new Set(index.cases.map((c) => c.storyline));
    // the alert.item queue (a stack setup's), then the register events (slice 21): an expiry from the store, a claim from the setup's public claims file; each is a pure
    // function of what it reads and the clock, and none writes anything
    const source = composeSources(ctx.setup.params.layout === "stack" ? alertItemSource(dir, taken) : null, registerExpirySource(() => wb.registerState()), registerClaimSource(() => wb.registerState(), () => readClaims(dir)), ...(ctx.setup.params.org === true ? [hrLeaveSource(dir)] : []), ...(ctx.setup.params.effects === true ? [actionFollowupSource(() => wb.actions.state.entries)] : []));
    let now = clock.now;
    const waiting = new Set<string>();
    const said = new Set<string>();
    for (;;) {
      // a request a person's gate signed is entered in the register store before the events are asked: the store is what an expiry and a claim read (a mirror, never a write of its own)
      for (const x of wb.reconcileRegisters().refused) if (!said.has(`${x.case}#${x.request}`)) { said.add(`${x.case}#${x.request}`); io.error(`register request ${x.request} of ${x.case} refused: ${x.reason}`); code = 1; }
      const at = nextInstant(refs, source, now, until, openDues(wb));
      if (at > now) { writeClock(dir, { ...clock, now: at }); now = at; }
      const r = await tickCases(wb, deps, (id) => host.engine(id), { now, since: clock.start, cap: config.loops.max_fired_per_tick, source, mode: "sim" });
      for (const m of r.made) {
        const s = wb.session(m.case);
        const f = s.state.trigger?.fired;
        // an alert.item case is scored like the others: its item's truth is written beside it, by the setup's own reader, never read here
        if (f?.kind === "event") {
          const truth = readTriageTruth(dir, f.occurrence);
          if (typeof truth !== "string") { recordTruth(config, truth, s, "trigger"); taken.add(f.occurrence); }
        }
        io.log(`fired ${m.id} -> ${m.case}${f !== undefined && f !== null && f.coalesced > 0 ? ` (folded ${f.coalesced} missed)` : ""}`);
      }
      for (const d of r.deadlines?.started ?? []) io.log(`deadline ${d} started`);
      for (const d of r.deadlines?.met ?? []) io.log(`deadline ${d} met`);
      for (const d of r.deadlines?.lapsed ?? []) io.log(`deadline ${d} lapsed: nothing is signed or published, the declared handoffs notify`);
      for (const k of r.skipped) io.log(`skipped ${k}: the previous run is still open`);
      for (const x of r.refused) { io.error(`refused ${x.id}: ${x.reason}`); code = 1; }
      for (const x of r.held ?? []) if (!said.has(x)) { said.add(x); io.log(`held ${x}: its register event waits`); }
      for (const m of r.made) {
        const st = wb.session(m.case).state;
        if (st.run.status !== "none" && !waiting.has(m.case)) { waiting.add(m.case); io.log(`${m.case} waits at its ${st.run.waiting ?? st.run.status} gate`); }
      }
      if (now >= until) break;
    }
    io.log(`simulated clock at ${now}; ${ENGINE_NOTE}`);
    return code;
  });
  return code;
}

export async function synthClockFire(ctx: SynthContext, which: { loop: string; trigger: string }): Promise<number> {
  const { dir, io } = ctx;
  const clock = readClock(dir);
  if (clock === null) throw new SynthRefused("no simulated clock: run `synth clock start --at <date>` in a fresh setup first");
  let code = 0;
  await withWorkbench(ctx, "clock fire", async (wb, host, deps) => {
    const refs = triggerRefs(deps.loops);
    let made;
    try {
      made = fireManual(wb, refs, which, { now: clock.now, mode: "sim" }).made;
    } catch (err) {
      if (!(err instanceof TypeError)) throw err;
      io.error(err.message);
      code = 1;
      return 1;
    }
    for (const m of made) {
      const e = host.engine(m.case);
      e.start({ kind: "system", id: "engine" });
      await e.advance();
      io.log(`fired ${m.id} -> ${m.case}; it waits at its first gate`);
    }
    if (made.length === 0) io.log("nothing fired: this instant was fired already");
    return 0;
  });
  return code;
}
