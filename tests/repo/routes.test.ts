// Slice 18, Task 12: the stack overlay's triage routes are true to the NICE roles index. Each route is a loop of the roles index, and every seat kind a
// route reaches is the seat of a role that performs it; closing and merging reach nobody; every route of ROUTES is named.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROUTES } from "../../src/core/triage";
import { loadRoles } from "../../src/reference/roles";

const REPO = join(import.meta.dir, "..", "..");
const stage = Bun.YAML.parse(readFileSync(join(REPO, "synth", "layouts", "stack", "stages", "assemble-triage.yaml"), "utf8")) as { routes: Record<string, string[]> };
const roles = loadRoles().roles;

test("the overlay's routes name every route of ROUTES, once, and nothing else", () => {
  expect(Object.keys(stage.routes).sort()).toEqual([...ROUTES].sort());
});

test("close and merge reach no seat; hold may name soc-analyst", () => {
  expect(stage.routes.close).toEqual([]);
  expect(stage.routes.merge).toEqual([]);
  expect(stage.routes.hold!.every((k) => k === "soc-analyst")).toBe(true);
});

test("every seat kind of every other route is the seat of a role whose loops list that route", () => {
  for (const route of ROUTES.filter((r) => r !== "close" && r !== "merge" && r !== "hold")) {
    const kinds = stage.routes[route]!;
    expect({ route, empty: kinds.length === 0 }).toEqual({ route, empty: false });
    for (const kind of kinds) {
      const performers = roles.filter((r) => r.seat === kind && r.loops.some((l) => l.id === route));
      expect({ route, kind, roles: performers.length > 0 }).toEqual({ route, kind, roles: true });
    }
  }
});

test("every seat kind a route names is a seat kind of the roles index", () => {
  const kinds = new Set(roles.map((r) => r.seat));
  for (const [route, list] of Object.entries(stage.routes)) for (const k of list) expect({ route, k, known: kinds.has(k) }).toEqual({ route, k, known: true });
});
