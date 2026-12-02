// The way a synth form that works in a setup opens it: the workbench (synthetic, as its configuration says), its composition and its engines' host.
// Shared by the forms that make or read cases (reviews, sign, triage, queue); everything is closed again when the form is done.
import { compose } from "../cli/compose";
import { hostsFor } from "../cli/improve";
import { Workbench, WorkbenchLockedError } from "../core/workbench";
import { simOptions } from "./clock";
import type { SynthContext } from "./setup";

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** Opens the setup's workbench, composes it and hosts its engines; `fn` runs with them, then all is closed. A workbench another process holds is said, not thrown. */
export async function withWorkbench(ctx: SynthContext, what: string, fn: (wb: Workbench, host: ReturnType<typeof hostsFor>, deps: ReturnType<typeof compose>["deps"]) => Promise<number>): Promise<number> {
  const { config, io } = ctx;
  let wb: Workbench | null = null;
  let composed: ReturnType<typeof compose> | null = null;
  let host: ReturnType<typeof hostsFor> | null = null;
  try {
    wb = Workbench.open(config.data_dir, { synthetic: config.synthetic, store: config.cases.store, max_case_bytes: config.cases.max_bytes, memory: config.memory.store, actions: config.actions.store, ...simOptions(config), onError: (e) => io.error(`workbench: ${messageOf(e)}`) });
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
