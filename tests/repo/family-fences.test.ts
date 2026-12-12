import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const REPO = join(import.meta.dir, "..", "..");
const SRC = join(REPO, "src");
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith(".ts") ? [join(dir, e.name)] : []));
const START = /\bBun\s*\.\s*spawn(?:Sync)?\b|\bchild_process\b|\bnode:child_process\b|\bexecFile?\b|\bBun\s*\.\s*\$\b|\bspawn(?:Sync)?\s*\(/;

test("only src/family/run.ts starts a family command: no other file of src/family starts any process", () => {
  const starters = files(join(SRC, "family")).filter((f) => START.test(readFileSync(f, "utf8"))).map((f) => relative(REPO, f));
  expect(starters).toEqual(["src/family/run.ts"]);
  // and the only caller of the runner is the reader (service.ts): the server and the command line go through it
  const callers = files(SRC).filter((f) => /\brunModule\b/.test(readFileSync(f, "utf8"))).map((f) => relative(REPO, f)).sort();
  expect(callers).toEqual(["src/family/run.ts", "src/family/service.ts"]);
});

test("nothing in src/pipeline or src/agents, nor a stage's tool, imports src/family: a module's answer cannot reach a run or a model's pack", () => {
  const bad = [...files(join(SRC, "pipeline")), ...files(join(SRC, "agents")), ...files(join(SRC, "core")), ...files(join(SRC, "modules")).filter((f) => !f.endsWith("/config.ts"))]
    .filter((f) => /from\s+["'][^"']*\/family\//.test(readFileSync(f, "utf8"))).map((f) => relative(REPO, f));
  expect(bad).toEqual([]);
  // the configuration reads only the table of tokens
  expect([...readFileSync(join(SRC, "modules", "config.ts"), "utf8").matchAll(/from\s+["']([^"']*family\/[^"']*)["']/g)].map((m) => m[1])).toEqual(["../family/tokens", "../family/tokens"]);
});

test("a family reading writes nothing: no file of src/family or src/server/family.ts writes a file, an entry or a case", () => {
  for (const f of [...files(join(SRC, "family")), join(SRC, "server", "family.ts")]) {
    const text = readFileSync(f, "utf8");
    expect(/\b(?:writeFile|writeFileSync|appendFile|appendFileSync|mkdirSync|renameSync|copyFileSync|createWriteStream)\b/.test(text.replace(/mkdtempSync/g, "")), relative(REPO, f)).toBe(false);
    expect(/\bwb\.|\.append\(|hub\.create|\.add\(\s*["'][a-z]+\.[a-z_.]+["']/.test(text), relative(REPO, f)).toBe(false);
  }
});

test("the family screens' mock-up names no host, address or home path and loads nothing", () => {
  const html = readFileSync(join(REPO, "docs", "superpowers", "specs", "mockups", "family-tiles.html"), "utf8");
  expect(html).not.toMatch(/<script|<link|<img|<iframe|@import|url\(|\bsrc\s*=|\bhref\s*=\s*["'](?!#["'])/i);
  expect(html).not.toMatch(/\b(?:\d{1,3}\.){3}\d{1,3}\b|\/home\/|\/Users\/|https?:\/\//);
});
