// The action host (slice 25, task 4): what the execute stage's commands are handed (src/pipeline/actions.ts ActionHost). It owns the one connector (the simulator), the setup's action store (opened through the workbench) and the
// writer that enters an executed action in the store and re-makes the world lake. Built only for a synthetic setup that recorded effects; for any other setup there is no host, and no action path exists. This is the one place
// the world's writer is reached from outside the build, and it is on the effect fence's allow-list. It never signs, approves or decides: a person's command calls it.
import type { ActionEntry } from "../../core/actstore";
import type { Workbench } from "../../core/workbench";
import { completeExecutions } from "../../pipeline/actions";
import type { ActionHost } from "../../pipeline/actions";
import { setupOf, SynthRefused } from "../../synth/setup";
import type { Config } from "../config";
import { enterAction, reconcileWorld } from "../effects-world";
import { CONNECTORS } from "./connector";

/** The host of a configuration, or null when its setup is not a synthetic effects setup (nothing then acts). */
export function makeActionHost(config: Config, wb: Workbench): ActionHost | null {
  let dir: string;
  try {
    const s = setupOf(config);
    if (s.setup.params.effects !== true) return null;
    dir = s.dir;
  } catch (err) {
    if (err instanceof SynthRefused) return null;
    throw err;
  }
  const connector = CONNECTORS[0]!;
  if (connector.id !== "simulator" || !connector.simulated) throw new Error("the one connector is the simulator");
  const store = () => wb.actions;
  const ctx = (clock: unknown, kind: never, target: string) => ({ config, store: store(), clock, request: { kind, target } });
  return {
    head: () => store().head(),
    refusal: (clock, kind, target) => connector.refusal(ctx(clock, kind as never, target)),
    execute: async (clock, kind, target) => {
      const r = await connector.execute(ctx(clock, kind as never, target));
      return { result: r.result, reason: r.reason, before: r.before, after: r.after };
    },
    enter: (source, req) => {
      const made = enterAction(dir, store(), source, req);
      return { fresh: made.fresh };
    },
    entered: () => store().state.entries.map((e: ActionEntry) => ({ ...e.source, kind: e.kind, target: e.target })),
  };
}

/** What the runner is given in an effects setup: the store's head, for each lookup to record; nothing otherwise (the lookup entry is then as it always was). */
export function worldOf(config: Config, wb: Workbench): { world?: () => { seq: number; hash: string } } {
  const host = makeActionHost(config, wb);
  return host === null ? {} : { world: () => host.head() };
}

/** At start-up: the world lake is re-made from the whole store (a stop between an entry and its application is completed), and each loaded case's accepted executions the store has not entered are entered, once each by their source. */
export function reconcileHost(config: Config, wb: Workbench, host: ActionHost): void {
  let dir: string;
  try {
    const s = setupOf(config);
    if (s.setup.params.effects !== true) return;
    dir = s.dir;
  } catch (err) {
    if (err instanceof SynthRefused) return;
    throw err;
  }
  for (const c of wb.listCases()) completeExecutions(wb.session(c.id), host);
  reconcileWorld(dir, wb.actions);
}
