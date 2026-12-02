// A script that does not fit one manifest file: its turns may be made from shared templates (`use` + `with`), and its turns may be split over part files
// (`part_of`), read together by the loader. Synthetic only; written under a fresh temporary folder.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadProviders } from "../../src/agents/providers";
import { loadRegistry } from "../../src/modules/registry-record";
import { Secrets } from "../../src/modules/secrets";

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "script-parts-")); mkdirSync(join(dir, "r")); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });
const put = (name: string, text: string): void => writeFileSync(join(dir, "r", name), text);
const model = "kind: model\nid: scripted\ntitle: T\nprovider: scripted\nwhere: machine\n";
const turn = (actor: string, q: string): string => JSON.stringify({ actor, when: [q], reply: { content: `reply ${q}` } });
const load = (opts: { script_parts_max?: number } = {}) => {
  const registry = loadRegistry([{ path: join(dir, "r"), trusted: true, credentials: [] }]);
  return { registry, ...loadProviders(registry, new Secrets({}, null), opts) };
};
const ask = async (p: ReturnType<typeof load>["providers"], key: string, q: string) => {
  const r = await p.get("scripted")!.turn({ model: "main", effort: null, key, ordinal: 0, messages: [{ role: "user", content: q }], tools: [] } as never);
  return r.kind === "answer" ? (r as { content?: string }).content : r;
};

test("a turn made from a template is the turn the template and its values say", async () => {
  put("m.yaml", model);
  put("s.yaml", `kind: script\nid: main\ntitle: S\ntemplates: {"t": [{"actor":"a","when":["⟦q⟧"],"reply":{"content":{"$json":{"q":"⟦q⟧","from":"⟦from⟧","n":"a ⟦q⟧ b"}}}}]}\nturns:\n  - ${JSON.stringify({ use: "t", with: { q: 'say "hi"', from: null } })}\n`);
  const { providers, problems } = load();
  expect(problems).toEqual([]);
  expect(await ask(providers, "a", 'say "hi"')).toBe(JSON.stringify({ q: 'say "hi"', from: null, n: 'a say "hi" b' }));
});

test("a template that is not there, or a value it needs that is not given, is a problem of that script", () => {
  put("m.yaml", model);
  put("s.yaml", `kind: script\nid: main\ntitle: S\nturns:\n  - ${JSON.stringify({ use: "nope", with: {} })}\n`);
  const a = load();
  expect(a.problems.map((p) => p.error).join("\n")).toMatch(/template "nope"/);
  put("s.yaml", `kind: script\nid: main\ntitle: S\ntemplates: {"t": [{"actor":"a","reply":{"content":"⟦x⟧"}}]}\nturns:\n  - ${JSON.stringify({ use: "t", with: {} })}\n`);
  expect(load().problems.map((p) => p.error).join("\n")).toMatch(/x/);
});

test("part files are read with their main script, in order, and are not scripts of their own", async () => {
  put("m.yaml", model);
  put("s.yaml", `kind: script\nid: main\ntitle: S\ncontext: 4096\nturns:\n  - ${turn("a", "one")}\n`);
  put("s-3.yaml", `kind: script\nid: main-3\ntitle: S\npart_of: main\nturns:\n  - ${turn("a", "three")}\n`);
  put("s-2.yaml", `kind: script\nid: main-2\ntitle: S\npart_of: main\nturns:\n  - ${turn("a", "two")}\n`);
  const { providers, problems } = load();
  expect(problems).toEqual([]);
  for (const q of ["one", "two", "three"]) expect(await ask(providers, "a", q)).toBe(`reply ${q}`);
  const models = await providers.get("scripted")!.models();
  expect(models.map((m) => m.id)).toEqual(["main"]);
  expect(models[0]!.context).toBe(4096);
});

test("a part whose main script is not loaded is a problem", () => {
  put("m.yaml", model);
  put("s-2.yaml", `kind: script\nid: main-2\ntitle: S\npart_of: main\nturns:\n  - ${turn("a", "two")}\n`);
  expect(load().problems.map((p) => p.error).join("\n")).toMatch(/part of "main".*not loaded/);
});

test("the parts of a script are refused beyond the total cap, with a sentence, and the script is left out whole", async () => {
  put("m.yaml", model);
  put("s.yaml", `kind: script\nid: main\ntitle: S\nturns:\n  - ${turn("a", "one")}\n`);
  put("s-2.yaml", `kind: script\nid: main-2\ntitle: S\npart_of: main\nturns:\n  - ${turn("a", "two")}\n`);
  const ok = load({ script_parts_max: 100_000 });
  expect(ok.problems).toEqual([]);
  const over = load({ script_parts_max: 200 });
  expect(over.problems.map((p) => p.error).join("\n")).toMatch(/script "main".*bytes.*over the total of 200/);
  expect((await over.providers.get("scripted")!.models()).map((m) => m.id)).not.toContain("main");
});
