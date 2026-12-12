// A real run against the real HUNT module, written against the commit and version in tests/family/pins.json. It needs a checkout of HUNT: the folder
// named HUNT inside CASE_FAMILY_DIR (default: the home folder). Without one it says so and does not run. With one at another commit it FAILS: a pin
// that has moved is a decision, not a skip. The command is the design's own form, `python3 -m attackhunt` with the checkout as its working folder,
// run through the shared reader against HUNT's shipped examples (no data folder).
import { afterAll, expect, test } from "bun:test";
import { existsSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { argv, runModule } from "../../src/family/run";
import { FamilyReader } from "../../src/family/service";
import pins from "./pins.json";
import { scratchDir } from "../helpers/scratch";

const checkout = join(process.env.CASE_FAMILY_DIR ?? homedir(), "HUNT");
const present = existsSync(join(checkout, "attackhunt", "__main__.py"));
const command = ["python3", "-m", "attackhunt"];
const spec = { token: "hunt", command, cwd: checkout };
const made: string[] = [];
afterAll(() => { for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });

const NAME = "the real HUNT module: describe, catalogue, list and a plan through the reader, at the pinned commit";
if (!present) {
  console.log(`real HUNT test not run: there is no HUNT checkout at <CASE_FAMILY_DIR or the home folder>/HUNT (it was written against commit ${pins.hunt.commit}, version ${pins.hunt.version}); set CASE_FAMILY_DIR to a folder that holds one`);
  test.skip(NAME, () => {});
} else {
  test(NAME, async () => {
    // the checkout is at its pin: a different commit fails, it is not skipped
    const head = Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: checkout, stdout: "pipe", stderr: "pipe" }).stdout.toString().trim();
    expect(head.startsWith(pins.hunt.commit), `HUNT is at ${head.slice(0, 7)}, this test was written against ${pins.hunt.commit}`).toBe(true);

    const reader = new FamilyReader({ hunt: { command, cwd: checkout } });
    const mods = await reader.modulesView();
    const row = mods.modules.find((m) => m.token === "hunt")!;
    // the contract number and the version describe states
    expect(row).toMatchObject({ state: "answering", contract: 1, version: pins.hunt.version, data: "none", examples: true });

    // the raw answers the reader was built against
    const raw = async (verb: "describe" | "catalogue" | "list"): Promise<Record<string, unknown>> => {
      const r = await runModule(spec, { verb }, { maxBytes: 16_777_216 });
      if (r.kind !== "done") throw new Error(`${verb}: ${r.why}`);
      expect(r.code).toBe(0);
      return JSON.parse(new TextDecoder().decode(r.out)) as Record<string, unknown>;
    };
    const describe = await raw("describe");
    const catalogue = await raw("catalogue");
    const list = (await raw("list")).data as { total: number };

    const a = await reader.list("hunt");
    if (!a.ok) throw new Error(`${a.state}: ${a.say}`);
    // the recomputed hash is the one the module states; no row left out, none cut off, the module says it is whole
    expect(a.view.hash8).toBe((catalogue.content_sha256 as string).slice(0, 8));
    expect(a.view).toMatchObject({ version: pins.hunt.version, whole: true, left_out: 0, more: 0, private: false, examples: true });
    expect(a.view.notes.filter((n) => !n.includes("shortened"))).toEqual([]);
    // the row counts the module itself reports: the catalogue's items and `list`'s total
    expect(a.view.rows.length).toBe((catalogue.items as unknown[]).length);
    expect(a.view.rows.length).toBe(list.total);
    expect(a.view.rows.length).toBeGreaterThan(600);
    // every status word shown is one the describe lists, with the tier it gives
    const listed = new Map(((describe.vocab as { status: { word: string; tier: string }[] }).status).map((s) => [s.word, s.tier]));
    const platforms = a.view.columns.slice(1, -1);
    expect(platforms).toContain("windows");
    for (const r of a.view.rows) {
      r.cells.slice(1, -1).forEach((c) => { if (c.text !== "") expect(listed.get(c.text), `${r.id}: ${c.text}`).toBe(c.tier); });
      expect(r.cells.at(-1)!.text).toBe("read-only");
    }
    expect(a.view.rows.find((r) => r.id === "T1003.001")!.cells[0]!.text).toBe("LSASS Memory");

    // a plan, by an id, a section and a platform the catalogue listed
    const plan = await reader.item("hunt", "T1003.001", "summary", "windows");
    if (!plan.ok) throw new Error(`${plan.state}: ${plan.say}`);
    expect(plan.view.text).toContain("LSASS Memory");
    expect(plan.view.trust_line).toBe("status: reviewed (windows)");
    expect(plan.view.statuses).toEqual([{ platform: "windows", word: "reviewed", tier: "checked" }]);
    expect(plan.view.sections.map((s) => s.name)).toContain("steps");
    expect((await reader.item("hunt", "T9999", null, null)).ok).toBe(false);

    // the data-option table: HUNT takes --data before the verb and refuses it after
    const folder = scratchDir("family-real-");
    made.push(folder);
    const before = argv({ ...spec, data: folder }, { verb: "catalogue" });
    expect(before.slice(0, 5)).toEqual([...command, "--data", folder].slice(0, 5));
    expect(before.indexOf("--data")).toBeLessThan(before.indexOf("catalogue"));
    const withData = Bun.spawnSync(before, { cwd: checkout, stdout: "pipe", stderr: "pipe" });
    expect(withData.exitCode).toBe(0);
    const afterVerb = Bun.spawnSync([...command, "catalogue", "--json", "--data", folder], { cwd: checkout, stdout: "pipe", stderr: "pipe" });
    expect(afterVerb.exitCode).toBe(2);
    expect(JSON.parse(afterVerb.stdout.toString()).error.code).toBe("unknown-argument");
    // an empty data folder is the owner's (empty) data: no examples, and nothing in the list
    const own = new FamilyReader({ hunt: { command, cwd: checkout, data: folder } });
    const empty = await own.list("hunt");
    if (!empty.ok) throw new Error(empty.say);
    expect(empty.view).toMatchObject({ examples: false });
    expect(empty.view.rows).toEqual([]);
  }, 120_000);
}
