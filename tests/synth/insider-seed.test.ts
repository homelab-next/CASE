// Slice 23, task 4a (b): seeding the insider storylines works. A small insider setup is built by the person's own commands (spawned with a clean environment), its task cases are made and every one
// is seeded (a free lookup on a seed route, a product that judges nothing); none stops at its plan. Every route the seed script plans is one the setup's route finder offers for the want the script gives,
// and an account's seed route in an insider setup is a person-level lookup that always answers. Under the scratch folder; a small setup, never the default size; synthetic only.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { directSeeker } from "../../src/modules/direct-seeker";
import { loadRegistry } from "../../src/modules/registry-record";
import { cleanEnv } from "../helpers/clean-env";
import { scratchDir } from "../helpers/scratch";

const REPO = join(import.meta.dir, "..", "..");
const ARGS = ["--seed", "15", "--start", "2026-10-01", "--days", "28", "--users", "40", "--hosts", "40", "--sites", "2", "--volume", "0.05", "--scale", "50000", "--layout", "stack", "--org", "--insider"];
const LIMITS = { max_weight: null, allow_unconfirmed: true, max_hops: 4 };

let tmp: string;
let home: string;
let dir: string;
const said: Record<string, { code: number; out: string }> = {};
function synth(args: string[]): { code: number; out: string } {
  const p = Bun.spawnSync([process.execPath, "run", "synth", ...args], { cwd: REPO, env: cleanEnv(home), stdout: "pipe", stderr: "pipe", timeout: 240_000 });
  return { code: p.exitCode ?? -1, out: `${p.stdout.toString()}${p.stderr.toString()}` };
}
beforeAll(() => {
  tmp = scratchDir("insider-seed-");
  home = join(tmp, "home");
  mkdirSync(home);
  dir = join(tmp, "setup");
  said.build = synth(["build", dir, "--scripted", ...ARGS]);
  if (said.build.code !== 0) throw new Error(`the build failed: ${said.build.out.slice(-600)}`);
  const cfg = join(dir, "config.yaml");
  said.tasks = synth(["tasks", "--config", cfg]);
  said.seed = synth(["seed-tasks", "--config", cfg]);
}, 900_000);
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

test("every task case of an insider setup is seeded: the command succeeds and no case stops at its plan", () => {
  expect({ code: said.tasks!.code, out: said.tasks!.code === 0 ? "" : said.tasks!.out.slice(-600) }).toEqual({ code: 0, out: "" });
  const stopped = said.seed!.out.split("\n").filter((l) => /stopped at stage|paused/.test(l));
  expect(stopped).toEqual([]);
  expect(said.seed!.code).toBe(0);
  expect(said.seed!.out.split("\n").filter((l) => l.startsWith("seeded ")).length).toBeGreaterThan(30);
});

test("every route the seed script plans is offered by the setup's route finder for the want the script gives, and an account's seed route is a person-level lookup", () => {
  const registry = loadRegistry([{ path: join(dir, "root"), trusted: true, credentials: [] }]);
  const seeker = directSeeker(registry as never);
  const script = Bun.YAML.parse(readFileSync(join(dir, "root", "scripts", "synth-seed.yaml"), "utf8")) as { turns: { actor: string; reply: { content?: string } }[] };
  let checked = 0;
  const accountRoutes = new Set<string>();
  for (const t of script.turns) {
    if (t.actor !== "planner" || t.reply.content === undefined) continue;
    const plan = JSON.parse(t.reply.content) as { subgoals: { have: { type: string }[]; want: string; route: string[] }[] };
    for (const sg of plan.subgoals) {
      const offered = seeker.routes(sg.have.map((h) => h.type), sg.want, LIMITS).some((r) => r.hops.length === sg.route.length && r.hops.every((h, i) => h.pivot === sg.route[i]));
      expect({ route: sg.route.join(), want: sg.want, offered }).toEqual({ route: sg.route.join(), want: sg.want, offered: true });
      if (sg.have[0]!.type === "account") accountRoutes.add(sg.route.join());
      checked++;
    }
  }
  expect(checked).toBeGreaterThan(30);
  // the HR lookup answers only when the account has HR events in the window, so it is no seed route of an account in an insider setup
  expect([...accountRoutes]).not.toContain("account_to_hr_events");
  expect([...accountRoutes]).toContain("account_file_summary");
});
