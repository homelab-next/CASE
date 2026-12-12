import { afterEach, expect, test } from "bun:test";
import { readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import type { FamilyItemAnswer, FamilyListAnswer, FamilyModulesView } from "../../src/family/wire";
import { answerDoc, catalogueDoc, describeDoc, item, json, makeStub } from "../helpers/family-stub";
import type { Stub } from "../helpers/family-stub";
import { served } from "../helpers/served";
import type { Served } from "../helpers/served";

let s: Served | undefined;
const stubs: Stub[] = [];
afterEach(async () => { await s?.close(); s = undefined; for (const x of stubs.splice(0)) rmSync(x.dir, { recursive: true, force: true }); });

async function withHunt(over: Parameters<typeof makeStub>[0] = {}, role: "analyst" | "requester" | "leader" = "analyst"): Promise<Served> {
  const stub = makeStub({
    describe: { out: json(describeDoc()) },
    catalogue: { out: json(catalogueDoc([item("T1001", { "evil_extra": "<script>x</script>", __proto__: { polluted: true } }), item("T1002")])) },
    get: { out: json(answerDoc({ id: "T1001", title: "Plan", text: "<img src=x onerror=alert(1)>\nstep", section: "summary", platform: null, missing: [] }, { extra_key: "<script>" })) },
    ...over,
  });
  stubs.push(stub);
  s = await served({ role, config: { family: { modules: { hunt: { command: stub.command, data: stub.dir } } } } });
  return s;
}
const body = async <T>(r: Response): Promise<T> => (await r.json()) as T;

/** Every file under a folder with its size and time, to compare before and after. */
function snapshot(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p); else out.push(`${p}:${statSync(p).size}:${statSync(p).mtimeMs}`);
    }
  };
  walk(dir);
  return out.sort();
}

test("the family reads answer in CASE's own shape: the module's extra keys never reach the page", async () => {
  await withHunt();
  const list = await body<FamilyListAnswer>(await s!.get("/api/family/hunt/list"));
  if (!list.ok) throw new Error(list.say);
  expect(list.view.rows.map((r) => r.id)).toEqual(["T1001", "T1002"]);
  const text = JSON.stringify(list);
  for (const w of ["evil_extra", "polluted", "plan_sha256", "sha256\":\"bbbb"]) expect(text).not.toContain(w);
  const got = await body<FamilyItemAnswer>(await s!.get("/api/family/hunt/item/T1001?section=summary"));
  if (!got.ok) throw new Error(got.say);
  expect(got.view.text).toBe("<img src=x onerror=alert(1)>\nstep");
  expect(JSON.stringify(got)).not.toContain("extra_key");
  const mods = await body<FamilyModulesView>(await s!.get("/api/family/modules"));
  expect(mods.modules).toEqual([expect.objectContaining({ token: "hunt", state: "answering", version: "9.9.9", contract: 1, data: "set", examples: false, tiles: ["hunt"], count: "2 plans" })]);
  expect(mods).toMatchObject({ answering: 1, set_up: 1, examples: false });
});

test("a module not named in the configuration is not set up on every read, and no tile module guesses a command", async () => {
  s = await served();
  const mods = await body<FamilyModulesView>(await s.get("/api/family/modules"));
  expect(mods.modules).toEqual([expect.objectContaining({ token: "hunt", state: "not set up", count: "not set up" })]);
  expect(mods).toMatchObject({ answering: 0, set_up: 0 });
  const list = await body<FamilyListAnswer>(await s.get("/api/family/hunt/list"));
  expect(list).toMatchObject({ ok: false, state: "not set up", say: "HUNT is not set up. Add it under family.modules.hunt in the configuration." });
});

test("reads are for the analyst; another view is refused; a POST is not answered; a module with no screen yet, a bad name and an unlisted item are refused", async () => {
  await withHunt({}, "requester");
  expect((await s!.get("/api/family/modules")).status).toBe(403);
  expect((await s!.get("/api/family/hunt/list")).status).toBe(403);
  await s!.close();
  await withHunt();
  expect((await s!.post("/api/family/modules", {})).status).toBe(405);
  expect((await s!.get("/api/family/loadout/list")).status).toBe(404);
  expect((await s!.get("/api/family/hunt/item/T1001?section=a%20b")).status).toBe(400);
  expect((await s!.get("/api/family/hunt/item/..%2Fx")).status).toBe(400);
  expect((await s!.get("/api/family/hunt/item/%E0%A4%A")).status).toBe(400);
  const unlisted = await body<FamilyItemAnswer>(await s!.get("/api/family/hunt/item/T9999"));
  expect(unlisted).toMatchObject({ ok: false, state: "refused" });
});

test("step 1 is read only: after every family read no entry is written, no case exists, and no file of the data folder changed", async () => {
  await withHunt();
  const before = snapshot(s!.config.data_dir);
  const cases = s!.wb.listCases();
  for (const path of ["/api/family/modules", "/api/family/modules?again=1", "/api/family/hunt/list", "/api/family/hunt/item/T1001", "/api/family/hunt/item/T1002?section=steps&platform=windows", "/api/family/hunt/list?again=1"]) {
    expect((await s!.get(path)).status).toBe(200);
  }
  expect(s!.wb.listCases()).toEqual(cases);
  expect(cases).toEqual([]);
  expect(snapshot(s!.config.data_dir)).toEqual(before);
});

test("a module that answers badly leaves the others' screens whole: the failure is one word and one sentence in CASE's words", async () => {
  await withHunt({ catalogue: { out: "<script>alert(1)</script>" } });
  const list = await body<FamilyListAnswer>(await s!.get("/api/family/hunt/list"));
  expect(list).toMatchObject({ ok: false, state: "not readable", say: "what it printed is not JSON" });
  const mods = await body<FamilyModulesView>(await s!.get("/api/family/modules"));
  expect(mods.modules[0]).toMatchObject({ state: "not readable", count: "not readable" });
  expect(JSON.stringify([list, mods])).not.toContain("<script>");
});
