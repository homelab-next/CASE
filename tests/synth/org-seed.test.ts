// Slice 22, Task 4 (step 7): seeding an org setup. Every route the seed script plans is one the org setup's route finder (the direct seeker, which its configuration names) offers for the type the plan wants:
// without it an org catalogue's free lookups crowd a paid seed route out of the five routes for a task that starts from an account or a host. A stack setup's script is the one it always was. Synthetic only.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { directSeeker } from "../../src/modules/direct-seeker";
import { loadRegistry } from "../../src/modules/registry-record";
import { buildSetup } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { SMALL } from "../helpers/org-small";
import { scratchDir } from "../helpers/scratch";

const LIMITS = { max_weight: null, allow_unconfirmed: true, max_hops: 4 };
let tmp: string;
let org: Built;
beforeAll(() => {
  tmp = scratchDir("org-seed-");
  org = buildSetup(join(tmp, "o"), { params: SMALL, model: "scripted" }, null);
});
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

test("every seeded task of an org setup has its seed route offered by the setup's route finder for the want its script gives", () => {
  const registry = loadRegistry([{ path: join(org.dir, "root"), trusted: true, credentials: [] }]);
  const seeker = directSeeker(registry as never);
  const script = Bun.YAML.parse(readFileSync(join(org.dir, "root", "scripts", "synth-seed.yaml"), "utf8")) as { turns: { actor: string; when: string[]; reply: { content?: string } }[] };
  let checked = 0;
  for (const t of script.turns) {
    if (t.actor !== "planner" || t.reply.content === undefined) continue;
    const plan = JSON.parse(t.reply.content) as { subgoals: { have: { type: string }[]; want: string; route: string[] }[] };
    for (const sg of plan.subgoals) {
      const offered = seeker.routes(sg.have.map((h) => h.type), sg.want, LIMITS).some((r) => r.hops.length === sg.route.length && r.hops.every((h, i) => h.pivot === sg.route[i]));
      expect({ route: sg.route.join(), want: sg.want, offered }).toEqual({ route: sg.route.join(), want: sg.want, offered: true });
      checked++;
    }
  }
  expect(checked).toBeGreaterThan(30);
});
