// The stack setup's acceptance (pivot v0.6.2's --layout stack): a TINY stack setup built in a fresh temporary folder; synth tasks makes a case
// for each of its eleven storylines and its health week; the waf-burst case (of case type web-attack) and the health week are run on the scripted model to their gates,
// approved by the person and scored by synth answer; the documents describe the layout; nothing is left running. The generic setup's slice 15
// to 17 goldens run in the same bun test run, unchanged. Synthetic only; every folder is removed by its exact path.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TINY_PARAMS } from "pivot/synth/params";
import type { SynthParams } from "pivot/synth/params";
import { readGroundTruth } from "pivot/synth/truth";
import type { GroundTruth } from "pivot/synth/truth";
import { compose } from "../../src/cli/compose";
import { WORKBENCH_VERSION } from "../../src/core/casefile";
import { scorePart } from "../../src/core/parts";
import type { AnswerPart } from "../../src/core/parts";
import type { CaseSession } from "../../src/core/session";
import { blockers } from "../../src/core/state";
import type { Actor, Entry } from "../../src/core/types";
import { verifyCase } from "../../src/core/verify";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import type { Config } from "../../src/modules/config";
import { loadRegistry } from "../../src/modules/registry-record";
import { Engine } from "../../src/pipeline/engine";
import { COMPARE_CARD_TITLE } from "../../src/pipeline/stages/compare";
import { buildSetup, healthSeedOf, SYNTH_RUN } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { synthAnswer } from "../../src/synth/answer";
import { setupOf } from "../../src/synth/setup";
import type { SynthContext } from "../../src/synth/setup";
import { readIndex, synthTasks } from "../../src/synth/tasks";
import { README as README_AND_DOCS } from "../helpers/readme-docs";

const REPO = join(import.meta.dir, "..", "..");
const STACK: Partial<SynthParams> = { ...TINY_PARAMS, layout: "stack" };
const STORY = "waf-burst";
const HEALTH = "source-health-1";
const STORYLINES = ["backup-job", "crypto-miner", "firewall-beacon", "insider-exfil", "it-admin", "password-spray", "phish-chain", "smart-tv", "ssh-key", "travel-ssh", "waf-burst"];
const SOURCES = ["honeypot", "ocsf", "safeline", "wazuh-agents", "wazuh-alerts", "wazuh-archive"];

let tmp: string;
let built: Built;
let config: Config;
let human: Actor;
let tasksCode: number;
const errors: string[] = [];
const logs: string[] = [];

type Reply = { content: string } | { tool_calls: { tool: string; args: Record<string, unknown> }[] };
type Turn = { actor: string; reply: Reply };
const content = (x: unknown): Reply => ({ content: JSON.stringify(x) });
const call = (tool: string, args: Record<string, unknown>): Reply => ({ tool_calls: [{ tool, args }] });
const ofType = <T extends Entry["type"]>(s: CaseSession, t: T): Extract<Entry, { type: T }>[] => s.entries().filter((e): e is Extract<Entry, { type: T }> => e.type === t);
const truthOf = (id: string): GroundTruth => readGroundTruth(readFileSync(join(built.dir, "truth", `${id}.json`)))!;
const registryOf = () => loadRegistry([{ path: join(built.dir, "root"), trusted: true, credentials: [] }]);
const scriptOf = (title: string, turns: Turn[]): string => ["kind: script", `id: ${SYNTH_RUN}`, `title: ${title}`, "context: 65536",
  "# Synthetic. Written by a test from the setup's build; never shipped in a root.", "turns:", ...turns.map((t) => `  - ${JSON.stringify(t)}`), ""].join("\n");

/** The scripted investigation of the waf-burst case: the WAF's attack events, the honeypot and the web front's answers, from the scanner's address. */
function webAttackTurns(truth: GroundTruth): Turn[] {
  const role = (r: string): string => truth.entities.find((e) => e.role === r)!.value;
  const address = role("scanner"), event = role("attack-event"), site = role("site"), passed = role("passed-url");
  const registry = registryOf();
  const card = (pivot: string): string => `{{card:${registry.pivot(pivot)!.title}: ${address}}}`;
  const waf = card("address_to_waf_events"), trap = card("address_to_honeypot"), web = card("address_to_web_requests");
  const { window } = truth.task;
  const span = (truth.parts!.find((p) => p.id === "window") as Extract<AnswerPart, { scorer: "interval" }>).truth;
  const have = [{ type: "address", value: address }];
  const narrative = (section: string, text: string, cites: string[]) => ({ tool: "propose_narrative", args: { why: `Write the ${section}.`, section, text, cites } });
  return [
    { actor: "orchestrator", reply: call("list_sources", { why: "See what may be asked before framing." }) },
    {
      actor: "orchestrator",
      reply: content({
        goals: [
          { title: "What the WAF saw", question: `Which attack events did the WAF log from ${address}, and what did it deny?`, want: "waf_event" },
          { title: "What got through", question: `Did anything from ${address} reach the web front, and what did it answer?`, want: "url" },
        ],
        window: { from: window.from, to: window.to }, limits: { allow_unconfirmed: false, max_weight: null }, notes: "Use the task's window as given.",
      }),
    },
    {
      actor: "planner",
      reply: content({
        goal: `Find what ${address} tried against the web front and whether anything got through`,
        subgoals: [
          { title: "The WAF's attack events", question: `Which attack events did the WAF log from ${address}?`, have, want: "waf_event", route: ["address_to_waf_events"] },
          { title: "The honeypot", question: `Did ${address} hit the honeypot?`, have, want: "signature", route: ["address_to_honeypot"] },
          { title: "The web front's answers", question: `What did the web front answer ${address}?`, have, want: "url", route: ["address_to_web_requests"] },
        ],
      }),
    },
    { actor: "researcher-g1", reply: call("run_step", { why: "The WAF's attack events from the address.", step: "s1" }) },
    { actor: "researcher-g1", reply: content({ outcome: "answered", found: [{ type: "waf_event", value: event }], note: `The WAF logged attack event ${event} from ${address}.` }) },
    { actor: "researcher-g2", reply: call("run_step", { why: "Whether the address hit the honeypot.", step: "s2" }) },
    { actor: "researcher-g2", reply: content({ outcome: "answered", found: [], note: `${address} hit the honeypot.` }) },
    { actor: "researcher-g3", reply: call("run_step", { why: "What the web front answered the address.", step: "s3" }) },
    { actor: "researcher-g3", reply: content({ outcome: "answered", found: [{ type: "url", value: passed }], note: "The requests that passed were answered with errors." }) },

    { actor: "analyst", reply: call("list_cards", { why: "See what was collected." }) },
    {
      actor: "analyst",
      reply: {
        tool_calls: [
          {
            tool: "propose_assessment",
            args: {
              why: "The WAF's event answers the first goal.", claim: `the WAF logged attack event ${event} from ${address} against ${site}, denying most of its requests`,
              likelihood: "almost certain", confidence: "high", confidence_basis: "The WAF's own attack event, read over the task's window.",
              cites: [waf], assumptions: [], reasoning: `The attack event from ${address} counts its denied and passed requests.`,
            },
          },
          {
            tool: "propose_assessment",
            args: {
              why: "Whether anything got through.", claim: `the requests from ${address} that passed the WAF were answered with errors by the web front`,
              likelihood: "very likely", confidence: "moderate", confidence_basis: "The web front's access log, mapped to OCSF, over the task's window.",
              cites: [web], assumptions: ["The web front's log is complete for the window."], reasoning: "Every request from the address that reached the web front was answered 404 or 400.",
            },
          },
          {
            tool: "propose_facts",
            args: {
              why: "State the verdict, the entities and the window.", verdict: "hostile",
              entities: [
                { role: "actor", type: "address", value: address, cites: [waf] },
                { role: "context", type: "waf_event", value: event, cites: [waf] },
                { role: "affected", type: "domain", value: site, cites: [waf] },
                { role: "affected", type: "url", value: passed, cites: [web] },
              ],
              window: { from: span.from, to: span.to, cites: [trap, web] },
              cites: [waf, web],
            },
          },
          narrative("summary", `${address} sent injection-shaped requests to ${site}; the WAF denied most and the rest were answered with errors.`, [waf]),
          narrative("gaps_and_limits", "Only the WAF, the honeypot and the web front's log were read.", [web]),
          narrative("alternatives", `${address} may be a scanner run for research, but its requests are shaped as attacks.`, [waf]),
          narrative("assessment", `The honeypot hit the night before (${trap}) and the WAF's denials are the shape of a scanner's attempts.`, [trap]),
        ],
      },
    },
    { actor: "analyst", reply: content({ done: true, change_kind: "first judgment", change_detail: "on this question", assumptions: ["The web front's log is complete for the window."], note: "First draft." }) },

    { actor: "evaluator", reply: call("list_cards", { why: "See the cards the draft cites." }) },
    { actor: "evaluator", reply: call("verify_card", { why: "Run the WAF lookup again.", card: waf }) },
    { actor: "evaluator", reply: content({ pass: true, findings: [] }) },

    { actor: "adversary", reply: call("list_cards", { why: "See the cards the draft cites." }) },
    { actor: "adversary", reply: call("raise_challenge", { why: "One sensor.", severity: "consider", text: "Whether anything got through rests on the web front's log alone.", cites: [web] }) },
    { actor: "adversary", reply: content({ done: true, summary: "One point to consider; nothing that must be answered." }) },

    { actor: "publisher", reply: content({ title: `WAF denials for ${address}`, note: "Synthetic run." }) },
  ];
}

/** The scripted health week, from the setup's root alone: the profile steps ran, code compared them, and the analyst writes the report. */
function healthTurns(): Turn[] {
  const root = join(built.dir, "root");
  const registry = registryOf();
  const seed = healthSeedOf(registry, root)!;
  const compare = `{{card:${COMPARE_CARD_TITLE}}}`;
  const said = "The profile steps that were accepted ran, and code compared them and the declared notes";
  const narrative = (section: string, text: string) => ({ tool: "propose_narrative", args: { why: `Write the ${section}.`, section, text, cites: [compare] } });
  return [
    ...Array.from({ length: seed.subgoals }, (_, i) => ({ actor: `researcher-g${i + 1}`, reply: content({ outcome: "answered", found: [], note: "The accepted profile steps ran." }) })),
    { actor: "analyst", reply: call("list_cards", { why: "See what the profile steps and compare made." }) },
    {
      actor: "analyst",
      reply: {
        tool_calls: [
          {
            tool: "propose_assessment",
            args: {
              why: "Record what the report holds.", claim: "The sources were profiled over the window and compared in code; the report lists the items code made.",
              likelihood: "roughly even chance", confidence: "low", confidence_basis: `${said}.`, cites: [compare], assumptions: [], reasoning: `${said}.`,
            },
          },
          narrative("summary", `${said}.`), narrative("gaps_and_limits", `${said}; a step that was not run is an unknown item.`),
          narrative("alternatives", `${said}; no other explanation was weighed.`), narrative("assessment", `${said}.`),
        ],
      },
    },
    { actor: "analyst", reply: content({ done: true, change_kind: "first judgment", change_detail: "on this question", assumptions: ["The profile steps cover the window."], note: "First report." }) },
    { actor: "publisher", reply: content({ title: "[synthetic] Source health", note: "Synthetic run." }) },
  ];
}

function ctxOf(): SynthContext {
  const { dir, setup } = setupOf(config);
  return { config, dir, setup, human, io: { log: (l) => logs.push(l), error: (l) => errors.push(l) } };
}

const caseOf = (storyline: string): string => readIndex(config).cases.find((c) => c.storyline === storyline && c.made_by === "tasks")!.case;

/** Runs the case on the scripted model to its plan gate, accepts every costly step with a budget, runs to the publish gate and approves. */
async function workToPublished(id: string, turns: Turn[], title: string): Promise<{ steps: { pivot: string; source: string; free: boolean }[] }> {
  writeFileSync(join(built.dir, "root", "scripts", `${SYNTH_RUN}.yaml`), scriptOf(title, turns));
  const wb = Workbench.open(config.data_dir, { store: config.cases.store, max_case_bytes: config.cases.max_bytes, memory: config.memory.store, onError: (e) => errors.push(String(e)) });
  const composed = compose(config, wb);
  try {
    expect(composed.problems).toEqual([]);
    const s = wb.session(id);
    const engine = Engine.open(s, composed.deps);
    try {
      engine.start(human);
      expect(await engine.advance()).toMatchObject({ status: "waiting", waiting: "plan" });
      const steps = s.state.plan.current!.steps;
      engine.acceptPlan({ budgets: Object.fromEntries(steps.filter((x) => !x.free).map((x) => [x.id, 1])), actor: human });
      const at = await engine.advance();
      expect({ status: at.status, waiting: at.waiting, pause: s.state.run.pause_reason }).toEqual({ status: "waiting", waiting: "publish", pause: null });
      expect(blockers(s.state, s.state.drafts.at(-1)!.hash)).toEqual([]);
      engine.approve({ actor: human, unload_after: false });
      await engine.advance();
      expect(s.state.run).toMatchObject({ status: "finished", outcome: "published" });
      expect(s.state.skipped).toEqual([]);
      return { steps: steps.map((x) => ({ pivot: x.pivot, source: x.source, free: x.free })) };
    } finally {
      engine.close();
    }
  } finally {
    composed.close();
    wb.close();
  }
}

/** The case's published product and its known answer's parts, each scored. */
function scored(id: string): { scores: Record<string, number>; known: number; verified: boolean } {
  const wb = Workbench.open(config.data_dir, { store: config.cases.store, max_case_bytes: config.cases.max_bytes, memory: config.memory.store });
  try {
    const s = wb.session(id);
    const p = s.state.drafts.find((d) => d.hash === s.state.published.at(-1)!.draft_hash)!.product;
    const known = ofType(s, "answer.known");
    const parts = (known.at(-1)?.payload.parts ?? []) as AnswerPart[];
    return { scores: Object.fromEntries(parts.map((x) => [x.id, scorePart(x, p).score])), known: known.length, verified: verifyCase(s.dir).ok };
  } finally {
    wb.close();
  }
}

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), "stack-acceptance-"));
  mkdirSync(join(tmp, "home"));
  built = buildSetup(join(tmp, "setup"), { params: STACK, model: "scripted" }, null);
  config = loadConfig({ path: built.config, env: {}, home: join(tmp, "home") });
  human = { kind: "human", id: config.user };
  tasksCode = await synthTasks(ctxOf(), { only: null, marking: "TLP:GREEN" });
}, 600_000);
afterAll(() => {
  rmSync(tmp, { recursive: true, force: true });
});

test("a TINY stack setup records its layout and this workbench's version, and synth tasks makes a case for each storyline and the health week", () => {
  expect(WORKBENCH_VERSION).toBe("0.41.0");
  const setup = JSON.parse(readFileSync(join(built.dir, "synth.json"), "utf8")) as { params: SynthParams; pivot: string; workbench: string };
  expect({ layout: setup.params.layout, pivot: setup.pivot, workbench: setup.workbench }).toEqual({ layout: "stack", pivot: "0.18.1", workbench: "0.41.0" });
  expect(tasksCode).toBe(0);
  expect(built.setup.storylines.map((s) => s.id).sort()).toEqual(STORYLINES);
  const made = readIndex(config).cases.filter((c) => c.made_by === "tasks");
  expect(made.map((c) => c.storyline).sort()).toEqual([...STORYLINES, HEALTH].sort());
  const types = Object.fromEntries([STORY, "firewall-beacon", HEALTH].map((id) => [id, truthOf(id).task.case_type]));
  expect(types).toEqual({ [STORY]: "web-attack", "firewall-beacon": "blocked-connection", [HEALTH]: "source-gap" });
});

test("the waf-burst case (case type web-attack) runs on the scripted model to its gates, is published, and synth answer scores it", async () => {
  const truth = truthOf(STORY);
  const id = caseOf(STORY);
  const { steps } = await workToPublished(id, webAttackTurns(truth), "Scripted web-attack investigation of a synthetic stack setup");
  expect(steps).toEqual([
    { pivot: "address_to_waf_events", source: "safeline", free: true },
    { pivot: "address_to_honeypot", source: "honeypot", free: true },
    { pivot: "address_to_web_requests", source: "ocsf", free: false },
  ]);
  expect(await synthAnswer(ctxOf(), { case: id, product: null })).toBe(0);
  expect(errors).toEqual([]);
  const { scores, known, verified } = scored(id);
  expect({ known, verified }).toEqual({ known: 1, verified: true });
  // the verdict and every entity are the truth's; the window is the span of its events
  expect(scores).toEqual({ verdict: 1000, "not-benign": 1000, entities: 1000, window: 1000 });
}, 300_000);

test("the health week runs on the scripted model over the stack's six sources, and synth answer scores the skew and the sensor gap", async () => {
  const id = caseOf(HEALTH);
  const { steps } = await workToPublished(id, healthTurns(), "Scripted source-health run of a synthetic stack setup");
  expect([...new Set(steps.map((s) => s.source))].sort()).toEqual(SOURCES);
  expect(await synthAnswer(ctxOf(), { case: id, product: null })).toBe(0);
  expect(errors).toEqual([]);
  const { scores, known, verified } = scored(id);
  expect({ known, verified }).toEqual({ known: 1, verified: true });
  expect({ skew: scores["skew-minutes"], gap: scores["gap-hours"] }).toEqual({ skew: 1000, gap: 1000 });
  expect(scores.items).toBeGreaterThan(0);
}, 300_000);

// ---------- the documents ----------

test("the README and docs/synthetic-company.md describe the stack layout: the build, the pin, its sources, its case types and its pivots", () => {
  const readme = README_AND_DOCS;
  const doc = readFileSync(join(REPO, "docs", "synthetic-company.md"), "utf8");
  expect(readme).toContain("bun run synth build <synth> --scripted --layout stack");
  expect(readme).toContain("pinned to the tag `v0.18.1`");
  for (const s of SOURCES) expect({ s, named: doc.includes(`\`${s}\``) }).toEqual({ s, named: true });
  for (const t of ["wazuh_events", "wazuh_alerts", "ocsf_authentication", "ocsf_network_activity", "ocsf_dns_activity", "ocsf_http_activity", "ocsf_file_activity",
    "ocsf_detection_finding", "ocsf_vulnerability_finding", "honeypot_events", "safeline_attack_events", "waf_requests", "wazuh_agents"]) {
    expect({ t, named: doc.includes(`\`${t}\``) }).toEqual({ t, named: true });
  }
  for (const s of STORYLINES) expect({ s, named: doc.includes(`\`${s}\``) }).toEqual({ s, named: true });
  for (const t of ["web-attack", "blocked-connection"]) expect({ t, named: readme.includes(`\`${t}\``) && doc.includes(`\`${t}\``) }).toEqual({ t, named: true });
  // three worked pivots, each a pivot the stack root has
  const registry = registryOf();
  for (const p of ["address_to_waf_events", "waf_event_to_requests", "community_id_to_flows"]) {
    expect({ p, named: doc.includes(`\`${p}\``), loaded: registry.pivot(p) !== null }).toEqual({ p, named: true, loaded: true });
  }
  expect(doc).toContain("json_extract_scalar");
});
