// Slice 22's bug, found in slice 23 (controller ruling C10): the connectivity loop's assessment states a `category` (propose_facts), but the org setup's product schema did not admit it, so the
// published product failed the schema check. A tiny org setup (and an insider one, which keeps every org field) is built under the scratch folder; the product a connectivity case publishes is
// checked against the schema in its root, the same one the checks stage is given. A category outside the closed list is still refused. Synthetic only.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { TINY_PARAMS } from "pivot/synth/params";
import { CATEGORIES } from "../../src/core/envelope";
import { buildSetup } from "../../src/synth/build";
import { scratchDir } from "../helpers/scratch";

let tmp: string;
const schemas: Record<string, unknown> = {};
const CHECK = join(import.meta.dir, "..", "..", "sample", "checks", "01-schema.ts");
/** The schema check the loops run on a draft (sample/checks/01-schema.ts), given the setup's product schema: its findings. */
function findings(schema: unknown, product: unknown): { where: string; message: string }[] {
  const p = Bun.spawnSync([process.execPath, CHECK], { stdin: new TextEncoder().encode(JSON.stringify({ draft: { product }, schema })), stdout: "pipe", stderr: "pipe" });
  return (JSON.parse(p.stdout.toString()) as { findings: { where: string; message: string }[] }).findings;
}

beforeAll(() => {
  tmp = scratchDir("org-category-");
  for (const [name, extra] of [["org", {}], ["insider", { insider: true as const }]] as const) {
    const built = buildSetup(join(tmp, name), { params: { ...TINY_PARAMS, layout: "stack" as const, org: true as const, ...extra }, model: "scripted" }, null);
    const file = Bun.YAML.parse(readFileSync(join(built.dir, "root", "context", "schemas", "product.yaml"), "utf8")) as { schema: unknown };
    schemas[name] = file.schema;
  }
}, 300_000);
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

const product = (category: string): Record<string, unknown> => ({
  objective: "o", question: "q", marking: "TLP:AMBER", summary: "s", key_findings: [], gaps_and_limits: "g", alternatives: "a", assessment: "a", sources: [], assumptions: [], change: "c",
  verdict: "benign", entities: [], window: { from: "2026-10-01T00:00:00.000Z", to: "2026-10-02T00:00:00.000Z", cites: [] }, category,
});

for (const name of ["org", "insider"]) {
  test(`the ${name} setup's product schema admits a connectivity assessment's category, every one of the closed list, and refuses another`, () => {
    for (const c of CATEGORIES) expect({ c, findings: findings(schemas[name], product(c)) }).toEqual({ c, findings: [] });
    expect(findings(schemas[name], product("planetary")).length).toBeGreaterThan(0);
  });
}
