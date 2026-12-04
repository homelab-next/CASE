// `bun run synth`, spawned in the foreground with a time limit, a HOME of its own and cleanEnv. Every setup is synthetic, TINY_PARAMS, temporary.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Workbench } from "../../src/core/workbench";
import { cleanEnv } from "../helpers/clean-env";

const REPO = join(import.meta.dir, "..", "..");
const CLI = join(REPO, "src", "cli", "synth.ts");
const TINY = ["--seed", "15", "--start", "2026-10-01", "--days", "4", "--users", "12", "--hosts", "16", "--sites", "2", "--volume", "0.05", "--scale", "50000"];
let tmp: string;
let home: string;
let setup: string;
let built: { code: number | null; out: string; err: string };
let stack: { code: number | null; out: string; err: string };

function run(args: string[]): { code: number | null; out: string; err: string } {
  const r = Bun.spawnSync(["bun", "run", CLI, ...args], { cwd: REPO, timeout: 120_000, env: cleanEnv(home), stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
}

beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), "cli-synth-"));
  home = join(tmp, "home");
  mkdirSync(home);
  setup = join(tmp, "setup");
  built = run(["build", setup, "--scripted", ...TINY]);
  stack = run(["build", join(tmp, "stack"), "--scripted", ...TINY, "--layout", "stack"]);
});
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

test("--help prints the usage and exits 2; an unknown form and a missing --config exit 2", () => {
  const help = run(["--help"]);
  expect(help.code).toBe(2);
  expect(help.out).toBe("");
  expect(help.err).toContain("usage:\n  bun run synth build <dir> (--scripted | --base-url URL --model ID");
  expect(help.err).toContain("build writes only inside <dir>.");
  expect(run(["build", "--help"]).code).toBe(2);
  expect(run(["frobnicate"]).code).toBe(2);
  expect(run([]).code).toBe(2);
  for (const form of [["show"], ["tasks"], ["answer", "CASE-1"], ["seed-tasks"]]) {
    const r = run(form);
    expect({ form, code: r.code }).toEqual({ form, code: 2 });
    expect(r.err).toContain("--config");
  }
  expect(run(["build", join(tmp, "never")]).code).toBe(2);
  expect(run(["build", join(tmp, "never"), "--scripted", "--model", "m"]).code).toBe(2);
  expect(run(["build", join(tmp, "never"), "--scripted", "--days", "four"]).code).toBe(2);
  expect(existsSync(join(tmp, "never"))).toBe(false);
});

test("build --scripted with tiny parameters exits 0 and prints the digest and the next commands", () => {
  expect(built.err).toBe("");
  expect(built.code).toBe(0);
  const s = JSON.parse(readFileSync(join(setup, "synth.json"), "utf8")) as { digest: string; params: unknown };
  expect(s.params).toEqual({ seed: 15, start: "2026-10-01", days: 4, users: 12, hosts: 16, sites: 2, volume: 0.05, scale: 50000 });
  expect(built.out).toContain(s.digest);
  expect(built.out).toContain(setup);
  expect(built.out).toContain(`bun run synth show --config ${setup}/config.yaml`);
  expect(built.out).toContain(`bun run synth tasks --config ${setup}/config.yaml`);
  expect(built.out).toContain(`bun run serve --config ${setup}/config.yaml`);
  expect(built.out).toContain("scripts/synth-run.yaml");
});

test("build on a folder that is not empty exits 1 with the sentence and writes nothing", () => {
  const full = join(tmp, "full");
  mkdirSync(full);
  writeFileSync(join(full, "keep"), "x");
  const r = run(["build", full, "--scripted", ...TINY]);
  expect(r.code).toBe(1);
  expect(r.err).toContain(`${full} already exists and is not empty`);
  expect(readdirSync(full)).toEqual(["keep"]);
  const refused = run(["build", join(tmp, "bad-params"), "--scripted", "--days", "1"]);
  expect(refused.code).toBe(1);
  expect(existsSync(join(tmp, "bad-params"))).toBe(false);
});

test("tasks, answer and seed-tasks with a configuration that is not a synthetic setup's exit 1 before the workbench is opened: no data folder is made", () => {
  const other = join(tmp, "not-a-setup");
  mkdirSync(other);
  writeFileSync(join(other, "config.yaml"), "data_dir: ./data\nroots: []\n");
  const cfg = join(other, "config.yaml");
  for (const form of [["tasks", "--config", cfg], ["answer", "CASE-1", "--config", cfg], ["seed-tasks", "--config", cfg], ["show", "--config", cfg]]) {
    const r = run(form);
    expect({ form, code: r.code }).toEqual({ form, code: 1 });
    expect(r.err).toContain("this configuration is not a synthetic setup's (no synth.json beside it); give --config <synth>/config.yaml");
    expect(existsSync(join(other, "data"))).toBe(false);
  }
  expect(existsSync(join(home, ".local", "share", "research-workbench"))).toBe(false);
});

test("show prints the tables' rows and sizes and the storylines, and opens no workbench: it runs while another process holds the lock", () => {
  expect(built.code).toBe(0);
  const s = JSON.parse(readFileSync(join(setup, "synth.json"), "utf8")) as { digest: string; storylines: { id: string }[] };
  const wb = Workbench.open(join(setup, "data"));
  try {
    const r = run(["show", "--config", join(setup, "config.yaml")]);
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    expect(r.out).toContain(s.digest);
    for (const t of ["signins", "group_members", "process_start", "dns", "proxy", "flows", "dhcp_leases", "wifi_events", "email", "cloud_audit", "vuln_findings", "assets", "reputation"]) {
      expect(r.out).toMatch(new RegExp(`^  ${t} +[1-9][0-9]* rows +[0-9.]+ [kMGT]?B$`, "m"));
    }
    for (const st of s.storylines) expect(r.out).not.toContain(st.id);
    for (let i = 1; i <= s.storylines.length; i++) expect(r.out).toMatch(new RegExp(`^  story-${i} \\([a-z-]+\\): no case yet$`, "m"));
    expect(r.out).toContain("left out: none");
    expect(r.out).toContain("model: scripted (synth-run)");
    expect(r.out).toContain("port: 4757");
    expect(r.out).toContain("cases: 0 task, 0 seeded");
  } finally {
    wb.close();
  }
});

test("build and show print no verdict, no storyline title and no truth summary; show names the case each storyline became; show --reveal prints them under a warning", () => {
  expect(built.code).toBe(0);
  const cfg = join(setup, "config.yaml");
  const s = JSON.parse(readFileSync(join(setup, "synth.json"), "utf8")) as { storylines: { id: string; title: string }[] };
  const summaries = s.storylines.map((st) => (JSON.parse(readFileSync(join(setup, "truth", `${st.id}.json`), "utf8")) as { summary: string }).summary);
  const spoils = (text: string): string[] => [
    ...["malicious", "benign"].filter((w) => text.toLowerCase().includes(w)),
    ...s.storylines.filter((st) => text.includes(st.title)).map((st) => st.title),
    ...s.storylines.filter((st) => text.includes(st.id)).map((st) => st.id),
    ...summaries.filter((x) => text.includes(x)),
  ];
  expect(spoils(built.out)).toEqual([]);
  const tasks = run(["tasks", "--config", cfg]);
  expect(tasks.err).toBe("");
  expect(tasks.code).toBe(0);
  expect(spoils(tasks.out)).toEqual([]);
  const shown = run(["show", "--config", cfg]);
  expect(shown.code).toBe(0);
  expect(spoils(shown.out)).toEqual([]);
  // the storylines and pivot v0.4.0's one source-health week of a tiny setup
  expect(shown.out).toContain(`cases: ${s.storylines.length + 1} task, 0 seeded`);
  for (let i = 1; i <= s.storylines.length; i++) expect(shown.out).toMatch(new RegExp(`^  story-${i} \\([a-z-]+\\): task CASE-[0-9]+$`, "m"));
  const revealed = run(["show", "--config", cfg, "--reveal"]);
  expect(revealed.code).toBe(0);
  expect(revealed.out).toContain("--reveal: this spoils the synthetic cases");
  expect(revealed.out).toContain("malicious");
  expect(revealed.out).toContain("benign");
  for (const x of summaries) expect(revealed.out).toContain(x);
  expect(run(["tasks", "--config", cfg, "--reveal"]).code).toBe(2);
});

test("reviews makes the review cases and sign makes a persona sign one, with the server stopped; each refuses a configuration that is not a setup's, and its usage", () => {
  expect(built.code).toBe(0);
  const cfg = join(setup, "config.yaml");
  for (const form of [["reviews"], ["sign", "CASE-1", "--persona", "persona-ao"]]) {
    const r = run(form);
    expect({ form, code: r.code }).toEqual({ form, code: 2 });
    expect(r.err).toContain("--config");
  }
  expect(run(["sign", "--config", cfg, "--persona", "persona-ao"]).code).toBe(2);
  expect(run(["sign", "CASE-1", "--config", cfg]).code).toBe(2);
  expect(run(["sign", "CASE-1", "--config", cfg, "--persona", "persona-ao", "--expiry", "a", "--expiry", "b"]).code).toBe(2);
  const other = join(tmp, "not-a-setup-2");
  mkdirSync(other);
  writeFileSync(join(other, "config.yaml"), "data_dir: ./data\nroots: []\n");
  for (const form of [["reviews", "--config", join(other, "config.yaml")], ["sign", "CASE-1", "--config", join(other, "config.yaml"), "--persona", "persona-ao"]]) {
    const r = run(form);
    expect({ form, code: r.code }).toEqual({ form, code: 1 });
    expect(r.err).toContain("this configuration is not a synthetic setup's");
    expect(existsSync(join(other, "data"))).toBe(false);
  }
  const made = run(["reviews", "--config", cfg]);
  expect(made.err).toBe("");
  expect(made.code).toBe(0);
  const id = /(CASE-[0-9]+) for authorize-system/.exec(made.out)?.[1];
  expect(id).toBeDefined();
  // a persona's sign-off is refused while another process holds the workbench
  const wb = Workbench.open(join(setup, "data"));
  try {
    const held = run(["sign", id!, "--config", cfg, "--persona", "persona-ao", "--option", "deny"]);
    expect(held.code).toBe(1);
    expect(held.err).toContain("stop the server");
  } finally {
    wb.close();
  }
  const expiry = new Date(Date.now() + 120 * 86_400_000).toISOString();
  const signed = run(["sign", id!, "--config", cfg, "--persona", "persona-ao", "--option", "authorize-with-conditions", "--condition", "Close the open findings", "--condition", "Review the firewall rules", "--expiry", expiry, "--note", "Synthetic."]);
  expect(signed.err).toBe("");
  expect(signed.code).toBe(0);
  expect(signed.out).toContain(`${id}: persona-ao signed as ao`);
  expect(signed.out).toContain("published (simulated)");
  const again = run(["sign", id!, "--config", cfg, "--persona", "persona-ao", "--option", "deny"]);
  expect(again.code).toBe(1);
  expect(again.err).toContain("not waiting");
});

test("build --layout stack writes a setup whose params hold layout stack, and show prints the layout", () => {
  expect(stack.err).toBe("");
  expect(stack.code).toBe(0);
  const s = JSON.parse(readFileSync(join(tmp, "stack", "synth.json"), "utf8")) as { params: Record<string, unknown>; pivot: string };
  expect(s.params).toEqual({ seed: 15, start: "2026-10-01", days: 4, users: 12, hosts: 16, sites: 2, volume: 0.05, scale: 50000, layout: "stack" });
  expect(s.pivot).toBe("0.14.1");
  expect(stack.out).toContain("layout: stack");
  expect(stack.out).toContain("wazuh_events");
  const shown = run(["show", "--config", join(tmp, "stack", "config.yaml")]);
  expect(shown.code).toBe(0);
  expect(shown.out).toContain("layout: stack");
  // the generic setup says its layout too, and its params hold none
  const generic = run(["show", "--config", join(setup, "config.yaml")]);
  expect(generic.out).toContain("layout: generic");
  expect(built.out).toContain("layout: generic");
});

test("build --layout generic writes the very setup no --layout writes; --layout nope and a second --layout are usage errors", () => {
  const again = join(tmp, "generic");
  const r = run(["build", again, "--scripted", ...TINY, "--layout", "generic"]);
  expect(r.code).toBe(0);
  expect(readFileSync(join(again, "synth.json"), "utf8")).toBe(readFileSync(join(setup, "synth.json"), "utf8"));
  expect(new Bun.CryptoHasher("sha256").update(readFileSync(join(again, "lake.sqlite"))).digest("hex"))
    .toBe(new Bun.CryptoHasher("sha256").update(readFileSync(join(setup, "lake.sqlite"))).digest("hex"));
  for (const bad of [["--layout", "nope"], ["--layout", "stack", "--layout", "generic"], ["--layout"]]) {
    const n = run(["build", join(tmp, "never-layout"), "--scripted", ...TINY, ...bad]);
    expect({ bad, code: n.code }).toEqual({ bad, code: 2 });
    expect(n.err).toContain("usage:");
  }
  expect(run(["build", join(tmp, "never-layout"), "--scripted", "--layout", "nope"]).err).toContain("--layout is generic or stack, not nope");
  expect(run(["--help"]).err).toContain("[--layout generic|stack]");
  expect(existsSync(join(tmp, "never-layout"))).toBe(false);
});

// ---------- slice 18: synth triage, synth seed-tasks --triage and synth queue ----------

test("the usage names the three forms, and a wrong command line of them is a usage error that makes nothing", () => {
  const usage = run(["--help"]).err;
  for (const w of ["synth triage ", "[--all | --count N]", "seed-tasks  --config <dir>/config.yaml --triage [--count N]", "synth queue ", "[--score]"]) expect(usage).toContain(w);
  const cfg = join(tmp, "stack", "config.yaml");
  for (const bad of [["triage"], ["queue"], ["triage", "--config", cfg, "--all", "--count", "3"], ["triage", "--config", cfg, "--count", "three"], ["seed-tasks", "--config", cfg, "--count", "3"],
    ["seed-tasks", "--config", cfg, "--triage", "--only", "story-1"], ["queue", "--config", cfg, "--all"], ["triage", "--config", cfg, "--score"]]) {
    const r = run(bad);
    expect({ bad, code: r.code }).toEqual({ bad, code: 2 });
    expect(r.err).toContain("usage:");
  }
  expect(existsSync(join(tmp, "stack", "data", "synth-truth"))).toBe(false);
});

test("on a generic setup triage, seed-tasks --triage and queue say the queue is the stack layout's and make nothing", () => {
  const cfg = join(setup, "config.yaml");
  for (const form of [["triage", "--config", cfg, "--count", "3"], ["seed-tasks", "--config", cfg, "--triage", "--count", "3"]]) {
    const r = run(form);
    expect({ form, code: r.code, err: r.err.trim() }).toEqual({ form, code: 1, err: "the triage queue is the stack layout's; this setup is generic" });
  }
  const q = run(["queue", "--config", cfg]);
  expect(q.code).toBe(0);
  expect(q.out.trim()).toBe("no triage case yet: make some with synth triage");
  expect(run(["show", "--config", cfg]).out).not.toContain("queue:");
});

test("on a stack setup show names the queue's size and alerts per rule; triage makes cases in time order; queue lists them; seed-tasks --triage seeds a sample; show --reveal names what is true", () => {
  const cfg = join(tmp, "stack", "config.yaml");
  const shown = run(["show", "--config", cfg]);
  expect(shown.code).toBe(0);
  expect(shown.out).toMatch(/\nqueue: \d+ items, \d+ alerts\n {2}rule \d+: \d+ alerts/);
  for (const d of ["tp-escalate", "benign-tp"]) expect(shown.out).not.toContain(d);
  const made = run(["triage", "--config", cfg, "--count", "3"]);
  expect(made.err).toBe("");
  expect(made.out).toMatch(/^made 3 triage cases \(CASE-1 … CASE-3\) of \d+ queue items\n$/);
  const listed = run(["queue", "--config", cfg]);
  expect(listed.code).toBe(0);
  expect(listed.out.trim().split("\n")).toHaveLength(3);
  for (const l of listed.out.trim().split("\n")) expect(l).toMatch(/^CASE-\d q-\d{8}-\d{4} new$/);
  expect(run(["queue", "--config", cfg, "--score"]).out).toContain("no case is scored yet");
  const seeded = run(["seed-tasks", "--config", cfg, "--triage", "--count", "3"]);
  expect(seeded.err).toBe("");
  expect(seeded.code).toBe(0);
  expect(seeded.out.trim().split("\n").at(-1)).toMatch(/^seeded 3 triage cases \(CASE-4 … CASE-6\) of \d+ queue items$/);
  const revealed = run(["show", "--config", cfg, "--reveal"]);
  expect(revealed.out).toContain("--reveal: the queue's items, with what is true of them");
  expect(revealed.out).toMatch(/q-\d{8}-\d{4}: (fp|benign-tp|tp-escalate), /);
});

test("action: the form's arguments are exact (a missing or foreign flag, an unknown sub, a case id that is not CASE-n exit 2 with the usage); a setup that recorded no effects refuses with a sentence", () => {
  const base = ["--config", join(setup, "config.yaml")];
  for (const args of [["action"], ["action", "frob"], ["action", "request", ...base], ["action", "execute", "--case", "CASE-1", ...base], ["action", "execute", "--case", "case-1", "--id", "A-0001", ...base], ["action", "execute", "--case", "CASE-1", "--id", "A-0001", "--kind", "isolate_host", ...base], ["action", "request", "--case", "CASE-1", "--kind", "isolate_host", "--target", "x", "--reason", "r", "--as-persona", "p", ...base]]) {
    const r = run(args);
    expect(r.code, JSON.stringify(args)).toBe(2);
    expect(r.err, JSON.stringify(args)).toContain("usage:");
  }
  const r = run(["action", "request", "--case", "CASE-1", "--kind", "isolate_host", "--target", "srv-01.example", "--reason", "r", ...base]);
  expect(r.code).not.toBe(0);
  expect(r.err + r.out).toMatch(/not found|no simulator/i);
});
