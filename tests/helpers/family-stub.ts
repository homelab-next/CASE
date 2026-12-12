// A stand-in for a family module: a script run by bun that prints what a test's behaviour file says for the verb it is given. It stands in for
// a hostile or a broken module. It reads its behaviour at each run (so a test can change it), and logs every call (argv, cwd, environment keys).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { familySha256 } from "../../src/family/hash";
import type { Strict } from "../../src/family/json";
import { scratchDir } from "./scratch";

export interface Behaviour {
  out?: string;
  code?: number;
  /** print nothing and never end */
  hang?: boolean;
  /** print without end */
  flood?: boolean;
  /** pad the output with this many spaces after `out` */
  pad?: number;
  /** start a child that outlives its parent unless the group is killed, and write its pid to this file */
  child?: string;
  /** text for standard error */
  err?: string;
}
export type Behaviours = Partial<Record<"describe" | "catalogue" | "get" | "list" | "gaps", Behaviour>>;

const SCRIPT = `
const fs = require("node:fs"), path = require("node:path"), cp = require("node:child_process");
const dir = __dirname;
const verb = process.argv.find((a) => ["describe", "catalogue", "get", "list", "gaps"].includes(a));
fs.appendFileSync(path.join(dir, "calls.log"), JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), env: Object.keys(process.env).sort() }) + "\\n");
const b = JSON.parse(fs.readFileSync(path.join(dir, "behaviour.json"), "utf8"))[verb] || {};
if (b.err) process.stderr.write(b.err);
if (b.child) { const c = cp.spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"], { stdio: "ignore" }); fs.writeFileSync(b.child, String(c.pid)); }
if (b.hang) { setInterval(() => {}, 1000); }
else if (b.flood) { const chunk = "x".repeat(65536); (function go() { while (process.stdout.write(chunk)) {} process.stdout.once("drain", go); })(); }
else { process.stdout.write((b.out || "") + " ".repeat(b.pad || 0)); process.exitCode = b.code || 0; }
`;

export interface Stub { dir: string; command: string[]; set(b: Behaviours): void; calls(): { argv: string[]; cwd: string; env: string[] }[] }

export function makeStub(b: Behaviours = {}): Stub {
  const dir = scratchDir("family-stub-");
  mkdirSync(dir, { recursive: true });
  const script = join(dir, "module.js");
  writeFileSync(script, SCRIPT);
  const set = (x: Behaviours): void => { writeFileSync(join(dir, "behaviour.json"), JSON.stringify(x)); };
  set(b);
  return {
    dir, command: [process.execPath, script], set,
    calls: () => { try { return readFileSync(join(dir, "calls.log"), "utf8").split("\n").filter((l) => l !== "").map((l) => JSON.parse(l)); } catch { return []; } },
  };
}

/** A good describe of library `hunt`, with the catalogue hash rule HUNT states. */
export const describeDoc = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  schema: "library-describe/1", library: "hunt", contract: 1, version: "9.9.9", title: "Stand-in plans",
  schemas: { "library-catalogue/1": { hash: { field: "content_sha256", without: ["content_sha256", "taken"] }, private: false } },
  vocab: {
    status: [
      { word: "drafted", tier: "draft", means: "written, not reviewed" }, { word: "reviewed", tier: "checked", means: "someone else passed it" },
      { word: "tested", tier: "proven", means: "run and recorded" }, { word: "skeleton", tier: "none", means: "nothing written" },
    ],
    sections: [{ name: "summary", title: "Summary" }, { name: "steps", title: "Steps" }],
  },
  ...over,
});

/** A catalogue with its hash computed as the describe's rule says. */
export function catalogueDoc(items: unknown[], over: Record<string, unknown> = {}): Record<string, unknown> {
  const doc: Record<string, unknown> = { schema: "library-catalogue/1", library: "hunt", version: "9.9.9", items, vocab: {}, ...over };
  if (!("content_sha256" in over)) doc.content_sha256 = familySha256(doc as Strict);
  return doc;
}

export const item = (id: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id, kind: "plan", title: `Plan ${id}`, action_effect: "read-only", sections: ["summary", "steps"], status: { windows: "reviewed", linux: "drafted" }, plan_sha256: "a".repeat(64), sha256: "b".repeat(64), ...over,
});

export const answerDoc = (data: Record<string, unknown>, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  schema: "library-answer/1", library: "hunt", version: "9.9.9", ok: true, private: false, cut: false, command: "get", notes: [], data,
  trust: { line: "status: reviewed (windows)", scope: "platform", status: { windows: "reviewed" } }, ...over,
});

export const json = (x: unknown): string => JSON.stringify(x);
