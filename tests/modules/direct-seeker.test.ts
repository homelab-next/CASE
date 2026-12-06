// Slice 22, Task 4 (step 7): the direct seeker, for an org setup. The route finder offers five routes, cheapest first, and an org catalogue's free lookups crowd a paid lookup out of the five for a start from an
// account or a host; the direct seeker offers those five and, besides, every single lookup that goes from a held type to the wanted one (at most sixteen), so a direct lookup is never hidden. An org setup's
// configuration names it; a setup without the org names none, so its seeker is the cheapest. Synthetic only.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { cheapestSeeker } from "pivot/plan/seeker";
import { offeredSeeker } from "../../src/modules/route-types";
import { TINY_PARAMS } from "pivot/synth/params";
import { loadRegistry } from "../../src/modules/registry-record";
import * as direct from "../../src/modules/direct-seeker";
import { buildSetup } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { scratchDir } from "../helpers/scratch";

const LIMITS = { max_weight: null, allow_unconfirmed: true, max_hops: 4 };
let tmp: string;
let org: Built;
let stack: Built;
beforeAll(() => {
  tmp = scratchDir("direct-seeker-");
  org = buildSetup(join(tmp, "o"), { params: { ...TINY_PARAMS, layout: "stack", org: true }, model: "scripted" }, null);
  stack = buildSetup(join(tmp, "s"), { params: { ...TINY_PARAMS, layout: "stack" }, model: "scripted" }, null);
});
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

const seekerOf = (b: Built, kind: "cheapest" | "direct") => {
  const registry = loadRegistry([{ path: join(b.dir, "root"), trusted: true, credentials: [] }]);
  return kind === "cheapest" ? offeredSeeker(registry as never) : (direct as unknown as { directSeeker: (r: never) => ReturnType<typeof cheapestSeeker> }).directSeeker(registry as never);
};
const ids = (rs: { hops: { pivot: string }[] }[]): string[] => rs.map((r) => r.hops.map((h) => h.pivot).join(">"));

test("in an org catalogue the cheapest seeker hides a paid direct lookup behind free chains; the direct seeker offers it, after the five", () => {
  const cheap = ids(seekerOf(org, "cheapest").routes(["host"], "address", LIMITS));
  const wide = ids(seekerOf(org, "direct").routes(["host"], "address", LIMITS));
  expect(cheap).not.toContain("host_to_firewall_blocks");
  expect(wide.slice(0, cheap.length)).toEqual(cheap);
  expect(wide).toContain("host_to_firewall_blocks");
  expect(wide.length).toBeLessThanOrEqual(5 + 16);
  expect(new Set(wide).size).toBe(wide.length);
});

test("where the five already hold every direct lookup, the direct seeker gives the same five", () => {
  const cheap = ids(seekerOf(stack, "cheapest").routes(["address"], "host", LIMITS));
  const wide = ids(seekerOf(stack, "direct").routes(["address"], "host", LIMITS));
  expect(wide.slice(0, cheap.length)).toEqual(cheap);
});

test("an org setup's configuration names the direct seeker, and a setup without the org names none", () => {
  expect(readFileSync(join(org.dir, "config.yaml"), "utf8")).toContain("seeker: direct");
  expect(readFileSync(join(stack.dir, "config.yaml"), "utf8")).not.toContain("seeker");
});
