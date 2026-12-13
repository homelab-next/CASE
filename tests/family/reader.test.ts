import { afterEach, expect, test } from "bun:test";
import { existsSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FamilyReader } from "../../src/family/service";
import { argv, listed } from "../../src/family/run";
import type { FamilyListAnswer } from "../../src/family/wire";
import { answerDoc, catalogueDoc, describeDoc, item, json, makeStub } from "../helpers/family-stub";
import type { Behaviours, Stub } from "../helpers/family-stub";

const stubs: Stub[] = [];
afterEach(() => { for (const s of stubs.splice(0)) rmSync(s.dir, { recursive: true, force: true }); });
const stub = (b: Behaviours = {}): Stub => { const s = makeStub(b); stubs.push(s); return s; };
const good = (extra: Behaviours = {}): Behaviours => ({
  describe: { out: json(describeDoc()) }, catalogue: { out: json(catalogueDoc([item("T1001"), item("T1002")])) }, ...extra,
});
const reader = (s: Stub, data = true, limits: { timeoutMs?: number } = { timeoutMs: 15_000 }): FamilyReader =>
  new FamilyReader({ hunt: { command: s.command, ...(data ? { data: s.dir } : {}) } }, { limits });
const fails = (a: FamilyListAnswer): Extract<FamilyListAnswer, { ok: false }> => { if (a.ok) throw new Error("it answered"); return a; };

test("a good module reads: rows by id, columns from the platforms, the words with their tiers", async () => {
  const a = await reader(stub(good())).list("hunt");
  if (!a.ok) throw new Error(a.say);
  expect(a.view.columns).toEqual(["Title", "linux", "windows", "Does"]);
  expect(a.view.rows.map((r) => r.id)).toEqual(["T1001", "T1002"]);
  expect(a.view.rows[0]!.cells.map((c) => [c.text, c.tier])).toEqual([["Plan T1001", "none"], ["drafted", "draft"], ["reviewed", "checked"], ["read-only", "none"]]);
  expect(a.view).toMatchObject({ version: "9.9.9", private: false, whole: true, examples: false, left_out: 0, more: 0 });
  expect(a.view.hash8).toMatch(/^[0-9a-f]{8}$/);
  expect(a.view.notes).toEqual([]);
});

test("hostile text in every string field is only text: markup stays characters, control and bidirectional characters are gone, long text is cut", async () => {
  const evil = "<img src=x onerror=alert(1)><script>alert(2)</script>";
  const bidi = "a‮b⁦c​d\u0007e\u0000f\u001b[31mg﻿h";
  const s = stub(good({
    describe: { out: json(describeDoc({ title: evil, version: evil, vocab: { status: [{ word: evil, tier: "<b>", means: bidi }, { word: "reviewed", tier: "checked", means: evil }], sections: [{ name: "summary", title: evil }] } })) },
    catalogue: { out: json(catalogueDoc([
      item("T1", { title: evil, status: { windows: evil, linux: bidi }, action_effect: "rm -rf /" }),
      item("T2", { title: bidi + "y".repeat(5000), action_effect: evil }),
      item("bad id with space"), item("<script>"), item("../etc"), item("T1"), item(""), { id: 5, title: "no" },
    ], { version: "9.9.9" })) },
  }));
  const a = await reader(s).list("hunt");
  if (!a.ok) throw new Error(a.say);
  const text = JSON.stringify(a.view);
  for (const c of ["‮", "⁦", "​", "\u0007", "\u0000", "\u001b", "﻿"]) expect(text).not.toContain(c);
  expect(a.view.rows.map((r) => r.id)).toEqual(["T1", "T2"]);
  expect(a.view.left_out).toBe(6);
  expect(a.view.notes.join("|")).toContain("6 rows left out");
  expect(a.view.rows[0]!.cells[0]!.text).toBe(evil);                       // markup is characters, shown as text by the page
  expect(a.view.rows[0]!.cells[1]!.tier).toBe("none");                     // a word the describe does not list: tier none
  expect(a.view.rows[0]!.cells.at(-1)!.text).toBe("destructive");          // an effect nobody knows
  expect(a.view.rows[1]!.cells[0]!.text.length).toBeLessThanOrEqual(401);
  expect(a.view.meanings.every((m) => ["none", "draft", "checked", "proven"].includes(m.tier))).toBe(true);
  expect(text).toContain("shortened");
});

test("the hash is recomputed: a wrong one refuses the catalogue, a missing one is read with a note", async () => {
  const wrong = fails(await reader(stub(good({ catalogue: { out: json(catalogueDoc([item("T1")], { content_sha256: "0".repeat(64) })) } }))).list("hunt"));
  expect(wrong).toMatchObject({ state: "not readable" });
  expect(wrong.say).toContain("hash");
  const bare = catalogueDoc([item("T1")]); delete bare.content_sha256;
  const a = await reader(stub(good({ catalogue: { out: json(bare) } }))).list("hunt");
  if (!a.ok) throw new Error(a.say);
  expect(a.view.notes.join("|")).toContain("no hash");
});

test("a schema or contract number CASE does not know is refused naming both numbers; too old and not known are told apart", async () => {
  const newer = fails(await reader(stub(good({ catalogue: { out: json(catalogueDoc([item("T1")], { schema: "library-catalogue/2" })) } }))).list("hunt"));
  expect(newer).toMatchObject({ state: "not known" });
  expect(newer.say).toContain("library-catalogue/2");
  expect(newer.say).toContain("library-catalogue/1");
  expect(fails(await reader(stub(good({ describe: { out: json(describeDoc({ contract: 2 })) } }))).list("hunt")).state).toBe("not known");
  expect(fails(await reader(stub(good({ describe: { out: json(describeDoc({ contract: 0 })) } }))).list("hunt")).state).toBe("too old");
  expect(fails(await reader(stub(good({ describe: { out: json(describeDoc({ schema: "library-describe/2" })) } }))).list("hunt")).state).toBe("not known");
});

test("a wrong library, a key twice, deep nesting, not JSON and not UTF-8 are not readable", async () => {
  const wrongLib = fails(await reader(stub(good({ describe: { out: json(describeDoc({ library: "clear" })) } }))).list("hunt"));
  expect(wrongLib.state).toBe("not readable");
  const twice = json(describeDoc()).replace('"contract":1', '"contract":1,"contract":1');
  expect(fails(await reader(stub(good({ describe: { out: twice } }))).list("hunt"))).toMatchObject({ state: "not readable" });
  const deep = "[".repeat(25) + "]".repeat(25);
  expect(fails(await reader(stub(good({ describe: { out: json(describeDoc({ x: "~" })).replace('"~"', deep) } }))).list("hunt")).say).toContain("nested");
  expect(fails(await reader(stub(good({ describe: { out: "<html>not json</html>" } }))).list("hunt"))).toMatchObject({ state: "not readable" });
  expect(fails(await reader(stub(good({ describe: { out: "" } }))).list("hunt")).state).toBe("not readable");
  expect(fails(await reader(stub(good({ describe: { out: '{"schema":"library-describe/1","library":"hunt","t":"\\u00' } }))).list("hunt")).state).toBe("not readable");
  const ok24 = "[".repeat(23) + "]".repeat(23);   // with the document's own object, 24 levels
  expect((await reader(stub(good({ describe: { out: json(describeDoc({ x: "~" })).replace('"~"', ok24) } }))).list("hunt")).ok).toBe(true);
});

test("the schema is looked at before the rest: another module's document is named, not read", async () => {
  const a = fails(await reader(stub(good({ describe: { out: json({ schema: "something-else/1", library: "hunt" }) } }))).list("hunt"));
  expect(a.state).toBe("not readable");
});

test("a non-zero exit is not answering, and its output is never shown; a refusal is mapped to CASE's own sentence", async () => {
  const exit5 = fails(await reader(stub(good({ describe: { out: json(describeDoc()), code: 5 } }))).list("hunt"));
  expect(exit5).toMatchObject({ state: "not answering" });
  expect(exit5.say).toContain("exit code 5");
  const refusal = json({ schema: "library-answer/1", library: "hunt", ok: false, error: { code: "unknown-id", message: "<script>alert(1)</script> /srv/someone/secret" } });
  const r = fails(await reader(stub(good({ describe: { out: refusal, code: 2 } }))).list("hunt"));
  expect(r.state).toBe("refused");
  expect(r.say).toBe("the module does not know that item");
  const odd = json({ schema: "library-answer/1", library: "hunt", ok: false, error: { code: "<img onerror=x>" } });
  expect(fails(await reader(stub(good({ describe: { out: odd, code: 1 } }))).list("hunt")).say).toBe("the module refused the request");
});

test("exit 3 is shown, with the module's own admission that it is not whole", async () => {
  const a = await reader(stub(good({ catalogue: { out: json(catalogueDoc([item("T1")])), code: 3 } }))).list("hunt");
  if (!a.ok) throw new Error(a.say);
  expect(a.view.whole).toBe(false);
  expect(a.view.notes.join("|")).toContain("HUNT says this list is not whole");
});

test("one byte over the size limit is refused; exactly the limit is read", async () => {
  const text = json(describeDoc());
  const over = fails(await reader(stub(good({ describe: { out: text, pad: 1_048_576 - text.length + 1 } }))).list("hunt"));
  expect(over).toMatchObject({ state: "not answering" });
  expect(over.say).toContain("more than 1048576 bytes");
  expect((await reader(stub(good({ describe: { out: text, pad: 1_048_576 - text.length } }))).list("hunt")).ok).toBe(true);
});

test("output that never ends is stopped at the size limit and its children with it", async () => {
  const s = stub(good());
  const pidFile = join(s.dir, "child.pid");
  s.set(good({ describe: { flood: true, child: pidFile } }));
  const a = fails(await reader(s).list("hunt"));
  expect(a.state).toBe("not answering");
  expect(a.say).toContain("more than");
  const pid = Number(await Bun.file(pidFile).text());
  await Bun.sleep(300);
  expect(() => process.kill(pid, 0)).toThrow();
});

test("a module that is slow is stopped at the time limit and its children with it", async () => {
  const s = stub(good());
  const pidFile = join(s.dir, "child.pid");
  s.set(good({ describe: { hang: true, child: pidFile } }));
  const a = fails(await reader(s, true, { timeoutMs: 1500 }).list("hunt"));
  expect(a.state).toBe("not answering");
  expect(a.say).toContain("did not answer within");
  const pid = Number(await Bun.file(pidFile).text());
  await Bun.sleep(300);
  expect(() => process.kill(pid, 0)).toThrow();
});

test("a missing command is not answering, not an exception", async () => {
  const r = new FamilyReader({ hunt: { command: ["/nonexistent/family-module-xyz"] } });
  expect(fails(await r.list("hunt"))).toMatchObject({ state: "not answering", say: "its command could not be started" });
  const cwd = new FamilyReader({ hunt: { command: [process.execPath, "-e", "1"], cwd: "/nonexistent/folder-xyz" } });
  expect(fails(await cwd.list("hunt")).state).toBe("not answering");
});

test("a module not named in the configuration is not set up, and nothing is started", async () => {
  const a = fails(await new FamilyReader({}).list("hunt"));
  expect(a).toMatchObject({ state: "not set up" });
  expect(a.say).toBe("HUNT is not set up. Add it under family.modules.hunt in the configuration.");
});

test("the command runs with no shell, PATH and LANG only, and a folder that is not the workbench's", async () => {
  const s = stub(good());
  await reader(s).list("hunt");
  const calls = s.calls();
  expect(calls.map((c) => c.argv)).toEqual([["--data", s.dir, "describe", "--json"], ["--data", s.dir, "catalogue", "--json"]]);
  for (const c of calls) {
    expect(c.env).toEqual(["LANG", "PATH"]);
    expect(c.cwd).not.toBe(process.cwd());
  }
  // the empty working folder made for a command with no cwd is gone again
  expect(readdirSync(tmpdir()).filter((n) => n.startsWith("family-") && !n.startsWith("family-stub-"))).toEqual([]);
});

test("where the data folder goes follows the table: before the verb for HUNT, after it for the others; and a word that is not CASE's is refused", () => {
  expect(argv({ token: "hunt", command: ["hunt"], data: "/d" }, { verb: "catalogue" })).toEqual(["hunt", "--data", "/d", "catalogue", "--json"]);
  expect(argv({ token: "loadout", command: ["python3", "-m", "loadoutlib"], data: "/d" }, { verb: "catalogue" })).toEqual(["python3", "-m", "loadoutlib", "catalogue", "--json", "--data", "/d"]);
  expect(argv({ token: "hunt", command: ["hunt"] }, { verb: "describe" })).toEqual(["hunt", "describe", "--json"]);
  // planted bypasses: a verb, a flag or a value that CASE or the module did not give
  expect(() => argv({ token: "hunt", command: ["hunt"] }, { verb: "rm -rf" as never })).toThrow();
  expect(() => argv({ token: "hunt", command: ["hunt"] }, { verb: "get", id: { value: "; id" } as never })).toThrow();
  expect(() => argv({ token: "hunt", command: ["hunt"] }, { verb: "get", id: listed("T1", new Set(["T1"]))!, options: [{ flag: "--out" as never, value: listed("T1", new Set(["T1"]))! }] })).toThrow();
  expect(() => argv({ token: "nobody", command: ["x"] }, { verb: "describe" })).toThrow();
  expect(listed("T1 ", new Set(["T1 "]))).toBeNull();
  expect(listed("T9", new Set(["T1"]))).toBeNull();
  expect(listed("--help", new Set(["--help"]))).toBeNull();
  expect(listed("$(id)", new Set(["$(id)"]))).toBeNull();
});

test("no data folder set: the module's shipped examples are shown and the view says so", async () => {
  const a = await reader(stub(good()), false).list("hunt");
  if (!a.ok) throw new Error(a.say);
  expect(a.view.examples).toBe(true);
  const m = await reader(stub(good()), false).modulesView();
  expect(m).toMatchObject({ examples: false, library: true });   // HUNT ships its public library, not invented examples
  expect(m.modules.find((x) => x.token === "hunt")).toMatchObject({ state: "answering", data: "none", examples: true, ships: "library", count: "2 plans" });
});

test("the version differing from `seen` is a note, never a refusal", async () => {
  const s = stub(good());
  const r = new FamilyReader({ hunt: { command: s.command, data: s.dir, seen: "0.0.9" } });
  const a = await r.list("hunt");
  if (!a.ok) throw new Error(a.say);
  expect(a.view.notes.join("|")).toContain("changed: was 0.0.9");
  expect((await r.modulesView()).modules.find((x) => x.token === "hunt")!.changed).toBe("was 0.0.9");
});

test("answers are held five minutes; Ask again drops them; the last good list is shown, marked with its time, when the module stops answering", async () => {
  const s = stub(good());
  let now = Date.parse("2026-12-12T14:00:00Z");
  const r = new FamilyReader({ hunt: { command: s.command, data: s.dir } }, { now: () => now, limits: { timeoutMs: 15_000 } });
  await r.list("hunt"); await r.list("hunt");
  expect(s.calls().length).toBe(2);                         // describe and catalogue once
  s.set({ describe: { out: "nope" }, catalogue: { out: "nope" } });
  now += 4 * 60_000;
  expect((await r.list("hunt")).ok).toBe(true);             // still held
  now += 2 * 60_000;
  const later = await r.list("hunt");                       // five minutes gone: asked again, the module is broken
  expect(later.ok).toBe(false);
  expect(later.ok === false && later.last_good?.from_memory).toBe("2026-12-12T14:00:00.000Z");
  s.set(good());
  r.again();
  expect((await r.list("hunt")).ok).toBe(true);
});

test("a plan opens by an id, a section and a platform the module listed; anything else is refused before a command runs", async () => {
  const s = stub(good({ get: { out: json(answerDoc({ id: "T1001", title: "Plan <b>x</b>", text: "1. step <script>alert(1)</script>\n2. ‮second\u0007\n\ttabbed", section: "steps", platform: "windows", missing: [] })) } }));
  const r = reader(s);
  const a = await r.item("hunt", "T1001", "steps", "windows");
  if (!a.ok) throw new Error(a.say);
  expect(a.view.text).toBe("1. step <script>alert(1)</script>\n2. second\n\ttabbed");
  expect(a.view).toMatchObject({ id: "T1001", section: "steps", platform: "windows", trust_line: "status: reviewed (windows)", platforms: ["linux", "windows"] });
  expect(a.view.statuses).toEqual([{ platform: "windows", word: "reviewed", tier: "checked" }]);
  const get = s.calls().filter((c) => c.argv.includes("get"));
  expect(get.map((c) => c.argv)).toEqual([["--data", s.dir, "get", "T1001", "--section", "steps", "--platform", "windows", "--json"]]);
  const before = s.calls().length;
  for (const bad of [["T9999", "steps", "windows"], ["T1001", "nonsense", null], ["T1001", "steps", "solaris"], ["T1001 --x", "steps", null], ["--help", null, null], ["../T1001", "steps", null]] as const) {
    expect((await r.item("hunt", bad[0], bad[1], bad[2])).ok).toBe(false);
  }
  expect(s.calls().length).toBe(before);
});

test("step 1 is read only: no file is written where the module's data lives and no store is touched by a read", async () => {
  const s = stub(good({ get: { out: json(answerDoc({ id: "T1001", title: "t", text: "x", section: "summary", platform: null, missing: [] })) } }));
  const names = (): string[] => readdirSync(s.dir).sort();
  const before = names();
  const calls = s.calls().length;
  const r = reader(s);
  await r.modulesView(); await r.list("hunt"); await r.item("hunt", "T1001", "summary", null); r.again(); await r.list("hunt");
  expect(names().sort()).toEqual([...before, "calls.log"].sort());
  expect(existsSync(join(s.dir, "behaviour.json"))).toBe(true);
  expect(s.calls().length).toBeGreaterThan(calls);
});
