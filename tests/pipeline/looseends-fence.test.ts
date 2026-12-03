// CTI flow, task 3: the loose-ends files are blind and pure where they must be. None of them imports a truth reader, a connector, the synthetic builder or a file reader; none reads a clock or draws a random number
// (invariant 1: no model call, clock read or random draw inside looseEnds, a cap check or a verify rule). The two pure files do no I/O at all.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..", "..");
const PURE = ["src/core/looseends.ts", "src/pipeline/looseends.ts"];
const ALL = [...PURE, "src/pipeline/stages/looseends.ts"];
const specs = (text: string): string[] => [
  ...[...text.matchAll(/^\s*(?:import|export)\s+(?:type\s+)?[^;]*?\bfrom\s*["']([^"']+)["']/gm)].map((m) => m[1]!),
  ...[...text.matchAll(/\bimport\s*\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1]!),
];
const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");

test("no loose-ends file imports a truth reader, a connector, the synthetic builder or a process, and none reads a clock or draws a random number", () => {
  for (const rel of ALL) {
    const text = read(rel);
    const bad = specs(text).filter((s) => /truth|synth|connectors|child_process|node:net|node:http/.test(s));
    expect([rel, bad]).toEqual([rel, []]);
    const code = text.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const tell of [/\bDate\b/, /performance\.now/, /Math\.random/, /randomUUID/, /randomBytes/, /synth-truth/, /known[ _-]answer/i]) expect([rel, tell.test(code)]).toEqual([rel, false]);
  }
});

test("the two files that hold the rules do no I/O (no node: or bun: import), and the core one, which verify imports, reaches no session, ledger, blob store or workbench", () => {
  for (const rel of PURE) expect([rel, specs(read(rel)).filter((s) => /^node:|^bun:/.test(s))]).toEqual([rel, []]);
  expect(specs(read("src/core/looseends.ts")).filter((s) => /\/session$|\/ledger$|\/blobs$|\/workbench$/.test(s))).toEqual([]);
});
