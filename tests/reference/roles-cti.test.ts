// CTI flow, task 5: the roles index lists the CTI rollup as built for the CTI role it fits (PD-WRL-006, Threat Analysis), and every built loop has its manifest.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { loadNice } from "../../src/reference/nice";
import { coverage, loadRoles, loopManifestExists, parseRoles, ROLES_FILE } from "../../src/reference/roles";

test("cti-rollup is built for Threat Analysis, and no other role", () => {
  const index = loadRoles();
  const holders = index.roles.filter((r) => r.loops.some((l) => l.id === "cti-rollup"));
  expect(holders.map((r) => [r.id, r.title])).toEqual([["PD-WRL-006", "Threat Analysis"]]);
  expect(holders[0]!.loops.find((l) => l.id === "cti-rollup")).toEqual({ id: "cti-rollup", status: "built", slice: null });
  expect(coverage(index).find((r) => r.id === "PD-WRL-006")!.built).toContain("cti-rollup");
});

test("every built loop of the index has its manifest, and one that does not is refused", () => {
  const index = loadRoles();
  const exists = loopManifestExists();
  const built = index.roles.flatMap((r) => r.loops).filter((l) => l.status === "built").map((l) => l.id);
  expect(built.filter((id) => !exists(id))).toEqual([]);
  expect(built).toContain("cti-rollup");
  const raw = Bun.YAML.parse(readFileSync(ROLES_FILE, "utf8"));
  expect(() => parseRoles(raw, loadNice(), (id) => id !== "cti-rollup" && exists(id))).toThrow("loop cti-rollup is built, but no loop manifest has that id");
});
