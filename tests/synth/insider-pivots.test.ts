// Slice 23, task 4a (b): pivots over the person-level tables (badge swipes, file activity, the data inventory) and the org tables, in the insider overlay, so the planner can route an insider case.
// Every lookup is free and bound to one account or host over a window; one is aggregate-only and always answers (one row, zero counts when nothing happened), which is what a seeded plan on an
// account needs. The exercise register is read by no pivot (ruling R8). Built under the scratch folder, a small setup, never the default size; synthetic only.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { Workbench } from "../../src/core/workbench";
import type { Actor } from "../../src/core/types";
import { ConnectorPool } from "../../src/modules/connectors";
import { directSeeker } from "../../src/modules/direct-seeker";
import { Observables } from "../../src/modules/observables";
import { runPivot } from "../../src/modules/pivots";
import { loadRegistry } from "../../src/modules/registry-record";
import { Secrets } from "../../src/modules/secrets";
import { buildSetup } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { SMALL } from "../helpers/org-small";
import { scratchDir } from "../helpers/scratch";

const IDS = ["account_to_file_activity", "host_to_file_activity", "account_file_summary", "account_to_badge_days", "account_touched_stores"];
const SOURCES: Record<string, string> = {
  account_to_file_activity: "file-audit", host_to_file_activity: "file-audit", account_file_summary: "file-audit", account_to_badge_days: "badge", account_touched_stores: "person-data",
};
const human: Actor = { kind: "human", id: "analyst" };
const LIMITS = { max_weight: null, allow_unconfirmed: true, max_hops: 4 };

let tmp: string;
let built: Built;
let registry: ReturnType<typeof loadRegistry>;
let busy: { account: string; host: string };
beforeAll(() => {
  tmp = scratchDir("insider-pivots-");
  built = buildSetup(join(tmp, "i"), { params: { ...SMALL, insider: true }, model: "scripted" }, null);
  registry = loadRegistry([{ path: join(built.dir, "root"), trusted: true, credentials: [] }]);
  const db = new Database(join(built.dir, "lake.sqlite"), { readonly: true });
  try { busy = db.query("select account, host from file_access where dest_class <> 'internal' group by account, host order by count(*) desc, account limit 1").get() as { account: string; host: string }; } finally { db.close(); }
});
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

test("the insider overlay's pivots are in the built root: free, one source each, none of them the exercise register", () => {
  for (const id of IDS) {
    const p = registry.pivot(id);
    expect(p, id).not.toBeNull();
    expect({ id, weight: p!.weight, source: p!.source }).toEqual({ id, weight: 0, source: SOURCES[id] });
  }
  expect(registry.pivot("account_file_summary")).toMatchObject({ from: "account", to: "account", needs_window: true });
  expect(registry.pivot("account_to_file_activity")).toMatchObject({ from: "account", to: "host", yields: { host: "host" } });
  expect(registry.pivot("host_to_file_activity")).toMatchObject({ from: "host", to: "account", yields: { account: "account" } });
  expect(registry.pivot("account_touched_stores")).toMatchObject({ from: "account", to: "host", yields: { store: "host" } });
  const reads = registry.all("pivot").filter((p) => (p.body as { source?: string }).source === "exercise-register").map((p) => p.id);
  expect(reads).toEqual([]);
  expect(registry.problems.map((p) => p.error)).toEqual([]);
});

test("the planner is offered a route over the person-level tables from an account and from a host", () => {
  const seeker = directSeeker(registry as never);
  const offered = (have: string[], want: string): string[] => seeker.routes(have, want, LIMITS).map((r) => r.hops.map((h) => h.pivot).join(">"));
  expect(offered(["account"], "host")).toEqual(expect.arrayContaining(["account_to_file_activity", "account_touched_stores"]));
  expect(offered(["host"], "account")).toContain("host_to_file_activity");
  expect(offered(["account"], "account")).toEqual(expect.arrayContaining(["account_file_summary", "account_to_badge_days"]));
});

async function run(pivot: string, value: string): Promise<{ status: string; rows: number; columns: string[]; data: unknown[][] }> {
  const dir = scratchDir("insider-run-");
  const observables = new Observables(registry.types());
  const pool = new ConnectorPool({ secrets: new Secrets({}, null), observables });
  const wb = Workbench.open(join(dir, "wb"), { onError: () => {} });
  try {
    const s = wb.createCase({ title: "t", asked: "a", why: "w", starting: [], window: { from: "2026-10-01T00:00:00.000Z", to: "2026-10-29T00:00:00.000Z" }, objective: null, marking: "TLP:AMBER" }, human);
    const r = await runPivot(s, { registry, pool, observables } as never, { pivot, value, window: { from: "2026-10-01T00:00:00.000Z", to: "2026-10-29T00:00:00.000Z" }, why: "a lookup", actor: human });
    if (r.status !== "done") return { status: r.status === "refused" ? `refused: ${r.reasons.join("; ")}` : r.status === "failed" ? `failed: ${r.error}` : r.status, rows: -1, columns: [], data: [] };
    return { status: "done", rows: r.rows, columns: r.columns, data: r.data };
  } finally {
    pool.closeAll();
    wb.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

test("each lookup runs against the built lake through the runner and answers for an account or host that has activity", async () => {
  mkdirSync(tmp, { recursive: true });
  for (const [pivot, value] of [["account_to_file_activity", busy.account], ["account_file_summary", busy.account], ["account_touched_stores", busy.account], ["host_to_file_activity", busy.host]] as const) {
    const r = await run(pivot, value);
    expect({ pivot, status: r.status, answered: r.rows > 0 }).toEqual({ pivot, status: "done", answered: true });
  }
  // a lookup of the badge: any account that swiped
  const db = new Database(join(built.dir, "lake.sqlite"), { readonly: true });
  const swiper = (db.query("select account from badge_events group by account order by count(*) desc, account limit 1").get() as { account: string }).account;
  db.close();
  expect((await run("account_to_badge_days", swiper)).rows).toBeGreaterThan(0);
});

test("the summary is aggregate-only and always answers: an account with no activity gets one row of zeros, and no row names a file", async () => {
  const none = await run("account_file_summary", "n.nobody");
  expect(none).toMatchObject({ status: "done", rows: 1 });
  expect(none.columns).toEqual(["account", "actions", "outside", "records", "shares"]);
  expect(none.data[0]).toEqual(["n.nobody", 0, 0, 0, 0]);
  const some = await run("account_file_summary", busy.account);
  expect(some.rows).toBe(1);
  expect(some.data[0]![1] as number).toBeGreaterThan(0);
});

test("the stores an account touched carry the data inventory's class, categories and record count, joined in the lookup", async () => {
  const r = await run("account_touched_stores", busy.account);
  expect(r.columns).toEqual(["store", "share", "data_class", "pii_categories", "inventory_records", "records_touched", "first_seen", "last_seen", "actions"]);
});

test("drift: the joined source declares the file-activity audit's and the data inventory's tables exactly as PATH does, over the same lake file, AMBER with the insider label", () => {
  const PATH_SOURCES = join(import.meta.dir, "..", "..", "node_modules", "pivot", "synth", "catalogue-stack-org-insider", "sources");
  const yaml = (f: string): { tables: { name: string; time_column: unknown; columns: unknown[] }[]; marking: string; compartment: string[]; location: string; connector: string } =>
    Bun.YAML.parse(readFileSync(f, "utf8")) as never;
  const ours = yaml(join(import.meta.dir, "..", "..", "synth", "layouts", "stack-insider", "sources", "person-data.yaml"));
  const theirs = [yaml(join(PATH_SOURCES, "file-audit.yaml")), yaml(join(PATH_SOURCES, "data-inventory.yaml"))];
  expect(ours.tables.map((t) => t.name)).toEqual(["file_access", "data_inventory"]);
  for (const [i, t] of ours.tables.entries()) expect(t, t.name).toEqual(theirs[i]!.tables[0]!);
  expect({ marking: ours.marking, compartment: ours.compartment, location: ours.location, connector: ours.connector }).toEqual({ marking: "TLP:AMBER", compartment: ["insider"], location: theirs[0]!.location, connector: theirs[0]!.connector });
});
