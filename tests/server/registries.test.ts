// What a library adds to the workbench: one command, one route and one check, each behind the guard and the role check the built-in ones pass.
import { expect, test } from "bun:test";
import { check, CHECKS, registerChecks } from "../../src/core/verify-all";
import { COMMANDS, defineCommand } from "../../src/server/commands";
import { json, registerRoutes } from "../../src/server/routes";
import type { Custody } from "../../src/core/wire";
import { served } from "../helpers/served";

test("a registered command, route and check all run, behind the guard and the role check", async () => {
  let ran = 0;
  const removeRoute = registerRoutes({ method: "GET", path: /^\/api\/library\/hello$/, needs: { read: "reference" }, kind: "api", handle: () => json(200, { hello: true }) });
  const removeCheck = registerChecks(check("library", () => ({ ok: false }), () => ["library: BROKEN: said so"]));
  defineCommand("library_noop", { args: { type: "object", additionalProperties: false, properties: {} }, then: "nothing", perform: () => { ran += 1; } });
  const analyst = await served();
  const requester = await served({ role: "requester" });
  try {
    const id = await analyst.newCase();
    expect((await analyst.command(id, "library_noop")).status).toBe(200);
    expect(ran).toBe(1);
    expect(await (await analyst.get("/api/library/hello")).json()).toEqual({ hello: true });
    const custody = (await (await analyst.get(`/api/cases/${id}/custody`)).json()) as Custody;
    expect(custody.checks.map((c) => c.id)).toContain("library");
    expect((await requester.get("/api/library/hello")).status).toBe(403);
    expect((await requester.post(`/api/cases/${id}/commands`, { command: "library_noop" })).status).toBe(403);
    // the guard is before any of it
    expect((await analyst.app.handle(new Request(`${analyst.origin}/api/library/hello`, { headers: { host: "elsewhere.example.net" } }))).status).toBe(421);
    expect(ran).toBe(1);
    expect(() => registerChecks(check("gates", () => ({ ok: true }), () => []))).toThrow(/defined twice/);
  } finally {
    removeRoute();
    removeCheck();
    delete COMMANDS.library_noop;
    await analyst.close();
    await requester.close();
  }
  expect(CHECKS.map((c) => c.id)).not.toContain("library");
});
