// Slice 25, task 4: the server's commands of an action. Over HTTP: a workbench with no simulator (not an effects setup) refuses each with a sentence and writes nothing; a requester view may not; the arguments are exact (no extra
// key, a number is no id). Through the command table with a host: a person requests, approves (a persona only with the person who made it act) and executes, in their own name.
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { Engine } from "../../src/pipeline/engine";
import { COMMANDS } from "../../src/server/commands";
import "../../src/server/app";
import { served } from "../helpers/served";
import type { Served } from "../helpers/served";
import { actionCase, analyst, colleague, HOST } from "../helpers/action-case";
import { scratchDir } from "../helpers/scratch";

let s: Served | undefined;
let tmp: string;
beforeAll(() => { tmp = scratchDir("actions-routes-"); });
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });
afterEach(async () => { await s?.close(); s = undefined; });

test("the three commands exist; a workbench that is no synthetic effects setup refuses each with a sentence and writes nothing", async () => {
  expect(["action_request", "action_approve", "action_execute"].every((c) => Object.hasOwn(COMMANDS, c))).toBe(true);
  s = await served();
  const id = await s.newCase();
  const before = s.entries(id).length;
  for (const [name, args] of [["action_request", { kind: "isolate_host", target: HOST, reason: "r" }], ["action_approve", { id: "A-0001", seat: "commander" }], ["action_execute", { id: "A-0001" }]] as const) {
    const r = await s.command(id, name, args);
    expect(r.status, name).toBe(409);
    expect(JSON.stringify(r.body), name).toMatch(/no simulator|no request|not a synthetic|no action/);
  }
  expect(s.entries(id).length).toBe(before);
});

test("the arguments are exact: an extra key, a number for an id, a missing field are refused before any command runs", async () => {
  s = await served();
  const id = await s.newCase();
  for (const [name, args] of [["action_request", { kind: "isolate_host", target: HOST, reason: "r", note: "x" }], ["action_request", { kind: "isolate_host", target: 5, reason: "r" }], ["action_approve", { id: 1, seat: "commander" }], ["action_execute", {}], ["action_execute", { id: "A-0001", value: "x" }], ["action_approve", { id: "A-0001", seat: "commander", as_persona: 7 }]] as const) {
    expect((await s.command(id, name, args as never)).status, JSON.stringify([name, args])).toBe(400);
  }
});

test("a requester view may not request, approve or execute an action", async () => {
  s = await served({ role: "requester" });
  const id = s.app.hub.create({ title: "T", asked: "A", why: "W", starting: [], window: { from: "2026-11-17T00:00:00.000Z", to: "2026-11-24T00:00:00.000Z" }, objective: null, marking: "TLP:GREEN" }, { kind: "human", id: "x" }).id;
  for (const name of ["action_request", "action_approve", "action_execute"]) expect((await s.command(id, name, {})).status, name).toBe(403);
});

test("with a host, the commands write the person's own entries; a persona's approval is recorded simulated with the person who made it act", async () => {
  const c = actionCase(tmp, "cmd");
  const deps = { ...c.deps, actions: c.host, synthetic: true } as never;
  const engine = new Engine(c.session, deps);
  const ctx = (actor: unknown) => ({ session: c.session, deps, actor, engine }) as never;
  await COMMANDS.action_request!.perform(ctx(analyst), { kind: "isolate_host", target: HOST, reason: "contain" }, undefined);
  await COMMANDS.action_approve!.perform(ctx(analyst), { id: "A-0001", seat: "commander", as_persona: "persona-commander" }, undefined);
  await COMMANDS.action_approve!.perform(ctx(colleague), { id: "A-0001", seat: "sysadmin" }, undefined);
  await COMMANDS.action_execute!.perform(ctx(analyst), { id: "A-0001" }, undefined);
  const written = c.session.entries().filter((e) => e.type.startsWith("action."));
  expect(written.map((e) => [e.type, e.actor.kind])).toEqual([["action.requested", "human"], ["action.signed", "persona"], ["action.signed", "human"], ["action.executed", "human"]]);
  expect(written[1]!.payload).toMatchObject({ simulated: true, played_by: "analyst" });
  // a persona of another seat, or one in no org, is refused by the engine
  await expect(Promise.resolve().then(() => COMMANDS.action_approve!.perform(ctx(analyst), { id: "A-0001", seat: "sysadmin", as_persona: "persona-commander" }, undefined))).rejects.toThrow("plays the seat");
  await expect(Promise.resolve().then(() => COMMANDS.action_approve!.perform(ctx(analyst), { id: "A-0001", seat: "commander", as_persona: "persona-ghost" }, undefined))).rejects.toThrow("lists no persona");
  expect(c.session.state.skipped).toEqual([]);
  c.done();
});
