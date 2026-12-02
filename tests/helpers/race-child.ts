// A child process of the two-process action test: it opens a workbench of its own (its own data folder) on the one setup and the one shared action store, waits for the shared instant, and executes one prepared action (the connector made slow, as a lab one would be, so the
// window between its answer and the store's entry is wide). It prints the outcome as one JSON line. Synthetic data only.
import { join } from "node:path";
import { loadConfig } from "../../src/modules/config";
import { makeActionHost } from "../../src/modules/response/host";
import { Workbench } from "../../src/core/workbench";
import { executeAction } from "../../src/pipeline/actions";
import { analyst, reopenCase } from "./action-case";

const [configFile, home, caseDir, caseId, id, startAt] = process.argv.slice(2) as [string, string, string, string, string, string];
const config = loadConfig({ path: configFile, env: {}, home });
const wb = Workbench.open(join(home, `workbench-${process.pid}`), { synthetic: true, actions: config.actions.store, onError: () => {} });
const host = makeActionHost(config, wb)!;
const slow = { ...host, execute: async (...a: Parameters<typeof host.execute>) => { const r = await host.execute(...a); await Bun.sleep(300); return r; } };
const c = reopenCase(caseDir, caseId);
await Bun.sleep(Math.max(0, Number(startAt) - Date.now()));
let out: Record<string, unknown>;
try { out = { ...(await executeAction(c.session, slow, c.deps, { actor: analyst, id })) }; } catch (err) { out = { error: err instanceof Error ? err.message : String(err) }; }
console.log(JSON.stringify(out));
c.close();
wb.close();
