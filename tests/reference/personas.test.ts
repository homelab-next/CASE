// SPDX-License-Identifier: Apache-2.0
// The personas' text is LOADOUT's: the loader rule, and the sync that writes CASE's copies from it.
import { expect, test } from "bun:test";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanEnv } from "../helpers/clean-env";
import { applyLoadoutPersonas, loadoutPersona, PERSONAS_DIR, syncPersonas } from "../../src/reference/personas";

const FIXTURE = join(import.meta.dir, "..", "fixtures", "loadout-personas");
const REPO = join(import.meta.dir, "..", "..");
const copies = readdirSync(PERSONAS_DIR).filter((n) => n.endsWith(".md") && n !== "README.md").sort();

test("LOADOUT holds all 14 personas and the sync reproduces CASE's copies byte for byte", () => {
  expect(copies.length).toBe(14);
  const tmp = mkdtempSync(join(tmpdir(), "personas-sync-"));
  try {
    cpSync(PERSONAS_DIR, tmp, { recursive: true });
    for (const f of copies) writeFileSync(join(tmp, f), "stale\n");
    const r = syncPersonas(FIXTURE, tmp);
    expect(r.written.length).toBe(14);
    expect(r.missing).toEqual([]);
    for (const f of copies) expect(readFileSync(join(tmp, f), "utf8")).toBe(readFileSync(join(PERSONAS_DIR, f), "utf8"));
    expect(syncPersonas(FIXTURE, tmp).unchanged.length).toBe(14);
  } finally { rmSync(tmp, { recursive: true }); }
});

test("the sync refuses without the setting, and writes nothing for a persona LOADOUT lacks", () => {
  expect(() => syncPersonas(undefined, PERSONAS_DIR)).toThrow("CASE_LOADOUT_DIR is not set");
  const tmp = mkdtempSync(join(tmpdir(), "personas-sync-"));
  try {
    cpSync(PERSONAS_DIR, tmp, { recursive: true });
    writeFileSync(join(tmp, "ghost.md"), "---\nkind: persona\nid: ghost\ntitle: Ghost\n---\nBoo\n");
    const r = syncPersonas(FIXTURE, tmp);
    expect(r.missing).toEqual(["ghost"]);
    expect(readFileSync(join(tmp, "ghost.md"), "utf8")).toContain("Boo");
  } finally { rmSync(tmp, { recursive: true }); }
});

test("the loader rule: LOADOUT's text when it holds the persona, else CASE's copy with one plain note", () => {
  const m = [{ kind: "persona", id: "analyst", title: "x", text: "copy" }, { kind: "persona", id: "ghost", title: "g", text: "copy" }, { kind: "skill", id: "analyst", title: "s", text: "s" }];
  applyLoadoutPersonas(m, FIXTURE);
  expect(m[0]!.text).toBe(readFileSync(join(FIXTURE, "know.persona-analyst@1-body.md"), "utf8"));
  expect(m[0]!.title).toBe("Analyst");
  expect(m[1]!.text).toBe("copy");
  expect(m[2]!.text).toBe("s");
  const unset = [{ kind: "persona", id: "analyst", title: "x", text: "copy" }];
  applyLoadoutPersonas(unset, undefined);
  expect(unset[0]!.text).toBe("copy");
  const miss = loadoutPersona("ghost", FIXTURE);
  expect(miss.ok || miss.why).toContain("CASE's copy is used");
});

test("bun run personas sync says what it did, and refuses without the setting", () => {
  const home = mkdtempSync(join(tmpdir(), "personas-home-"));
  try {
    const none = Bun.spawnSync(["bun", "run", "src/cli/personas.ts", "sync"], { cwd: REPO, env: cleanEnv(home, { CASE_LOADOUT_DIR: "" }), stdout: "pipe", stderr: "pipe" });
    expect(none.exitCode).toBe(1);
    expect(none.stderr.toString()).toContain("CASE_LOADOUT_DIR is not set");
    const ok = Bun.spawnSync(["bun", "run", "src/cli/personas.ts", "sync"], { cwd: REPO, env: cleanEnv(home, { CASE_LOADOUT_DIR: FIXTURE }), stdout: "pipe", stderr: "pipe" });
    expect(ok.exitCode).toBe(0);
    expect(ok.stdout.toString()).toContain("0 written, 14 already the same, 0 not in LOADOUT");
  } finally { rmSync(home, { recursive: true }); }
});
