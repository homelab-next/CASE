// bun run synth <form> ...   (see USAGE)
// Builds a self-contained synthetic setup (a fake company's lake, a root over it, its ground truth beside them) and works in one. Every
// form but build needs --config naming the setup's own configuration; the environment's and the home's are never used for them.
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { readLakeCatalog } from "pivot/synth/format";
import { LAYOUTS, layoutOf } from "pivot/synth/params";
import type { SynthParams } from "pivot/synth/params";
import { MARKINGS, WHERES, isMarking } from "../core/types";
import type { Actor, Marking, Where } from "../core/types";
import { ConfigError, loadConfig } from "../modules/config";
import type { Config } from "../modules/config";
import { synthAnswer, synthEffectsCheck } from "../synth/answer";
import { synthClaims } from "../synth/claims";
import { synthDiscipline } from "../synth/discipline";
import { synthDiscriminate } from "../synth/discriminate";
import { synthRouteScore } from "../synth/route-score";
import { synthClock } from "../synth/clock";
import { synthClockFire, synthClockRun } from "../synth/clock-run";
import { synthAction } from "../synth/actions";
import type { ActionCommand } from "../synth/actions";
import { synthStanding } from "../synth/standing";
import type { StandingCommand } from "../synth/standing";
import type { ClockCommand } from "../synth/clock";
import { ambientConfig, buildSetup, SYNTH_RUN } from "../synth/build";
import type { BuildOptions } from "../synth/build";
import { synthReviews, synthSign } from "../synth/reviews";
import { synthQueue } from "../synth/queue";
import { synthSeed, synthSeedTriage } from "../synth/seed";
import { setupOf, storyLabels, SynthRefused } from "../synth/setup";
import type { SynthContext, SynthSetup } from "../synth/setup";
import { readIndex, readTruths, synthTasks } from "../synth/tasks";
import { queueFacts, queueSecrets, synthTriage } from "../synth/triage";
import type { TruthIndex } from "../synth/tasks";

const USAGE = [
  "usage:",
  "  bun run synth build <dir> (--scripted | --base-url URL --model ID [--provider ID] [--where machine|network|hosted])",
  "                            [--seed N] [--start YYYY-MM-DD] [--days N] [--users N] [--hosts N] [--sites N] [--volume X] [--scale N] [--only id,id] [--port N]",
  "                            [--layout generic|stack] [--org [--variants N]] [--insider] [--evidence] [--hardened] [--effects] [--cti]",
  "  bun run synth show        --config <dir>/config.yaml [--reveal]",
  "  bun run synth tasks       --config <dir>/config.yaml [--only story-N,story-N] [--marking M] [--loop ID] [--start]",
  "  bun run synth answer CASE-N --config <dir>/config.yaml [--product N]",
  "  bun run synth seed-tasks  --config <dir>/config.yaml [--only story-N,story-N] [--marking M]",
  "  bun run synth seed-tasks  --config <dir>/config.yaml --triage [--count N] [--marking M]",
  "  bun run synth triage      --config <dir>/config.yaml [--all | --count N] [--marking M] [--only q-..,q-..] [--loop ID] [--start]",
  "  bun run synth queue       --config <dir>/config.yaml [--score]",
  "  bun run synth route-score --config <dir>/config.yaml                                    (an org setup's: the queue's routing and handoff edges against the build's truth)",
  "  bun run synth discriminate --capability CASE-N --config <dir>/config.yaml               (an org setup's: a capability case's fired accounts against the variants' truth)",
  "  bun run synth discipline  --config <dir>/config.yaml                                    (an insider setup's: scope, leak and breach-clock discipline of its insider cases, from the ledger alone)",
  "  bun run synth reviews     --config <dir>/config.yaml [--marking M]",
  "  bun run synth sign CASE-N --config <dir>/config.yaml --persona ID [--option X] [--condition TEXT]... [--expiry ISO] [--note TEXT]",
  "  bun run synth clock start --config <dir>/config.yaml --at YYYY-MM-DD[THH:MM:SSZ]     (a fresh setup only)",
  "  bun run synth clock show|advance --config <dir>/config.yaml [--to ISO | --by 30m|1h|2d|1w]",
  "  bun run synth clock run --config <dir>/config.yaml --until ISO                         (tick: fire what is due, run each new case to its first gate)",
  "  bun run synth clock fire <loop> <trigger> --config <dir>/config.yaml                    (a manual trigger, at the clock's now)",
  "  bun run synth action request --case CASE-n --kind isolate_host|disable_account --target NAME --reason TEXT --config <dir>/config.yaml   (an --effects setup; you request an action, through the simulator)",
  "  bun run synth action approve --case CASE-n --id A-NNNN --seat SEAT [--as-persona ID] --config <dir>/config.yaml                    (a seat's approval; --as-persona makes a persona of the seat approve, recorded simulated)",
  "  bun run synth action execute --case CASE-n --id A-NNNN --config <dir>/config.yaml                                                (you execute a fully approved action; the simulator answers accepted or refused)",
  "  bun run synth effects check --config <dir>/config.yaml                                   (an --effects setup; recomputes the world lake from the pristine lake and the action store; counts only)",
  "  bun run synth claims --plant N --config <dir>/config.yaml                                (plant N claims that open plan-of-action items are fixed; their truth is kept apart, for synth answer)",
  "  bun run synth standing grant CASE-n --config <dir>/config.yaml --steps pivot,pivot --per-step N --total N --uses N [--until ISO] [--budget N]   (you accept the plan at its gate and grant a standing budget)",
  "  bun run synth standing use CASE-n --config <dir>/config.yaml [--budget N]                                (you accept the plan at its gate, drawing on its bound standing budget)",
  "  bun run synth standing revoke CASE-n <grant> --config <dir>/config.yaml --reason TEXT",
  "clock gives the setup a simulated clock: every entry's time is the simulated now and each query's window is clamped to it; it only goes forward.",
  "build writes only inside <dir>. Every other form needs --config and a synth.json beside it, and (but show) the server stopped.",
  "reviews makes a case per review loop, its package added as your statements, run to its decision gate; sign makes a persona of the",
  "setup's synthetic org sign the gate a case waits at (a simulated sign-off, never counted).",
  "Every form names a storyline by its neutral label (story-N); build --only takes storyline ids, as it places them.",
  "show --reveal maps each label to its storyline, verdict and truth summary (and each queue item to its storyline and disposition): it spoils the synthetic cases.",
  "triage (a stack setup's) makes a case for each of the first N queue items by time, never choosing by what is true of them; seed-tasks --triage seeds a",
  "stratified blind sample of 1 to 64 queue items for an improve run; queue lists the triage cases and, with --score, the class-balanced score of the answered ones.",
  "--layout stack builds pivot's stack-shaped company (an archive, alerts, OCSF, a WAF, a honeypot); generic, the default, today's.",
  "--org (stack only) adds the org: three units, their people, HR events, helpdesk tickets and entitlements (modelled, invented people, TLP:AMBER) and the org loops; --variants 2 to 4 places each storyline that many times. --insider (with --org) adds the modelled person-level tables (badge, file access, data inventory, exercise register; TLP:AMBER, invented people) and the seats counsel, privacy officer, HR partner and white cell. --evidence (with --org --insider) adds the modelled remote sessions, host artifacts and exhibits (TLP:AMBER, invented people), the seats custodian, examiner, second examiner and authorizer, and the case type cybercrime-matter. --hardened (--layout stack; with or without the layers above) builds the stack storylines to the org layers' standard: no query separates a storyline's rows from the background's but its intended signals; the seed script is larger, so give it a company of at least 10 users and 12 hosts. --effects (--layout stack; PATH v0.13.0) builds a world a simulated response can change: the lake is kept pristine in truth/ and a copy of it (the world lake) is the one the analyst queries, so the disk is twice the lake (a lake projected over 1.2 GB is refused); acting is only ever through the simulator, in a synthetic setup, by a person. --cti (--layout stack; PATH v0.14.0) adds invented open-source reporting joined to three stack storylines, the case type cti-rollup and four rollup tasks (intel-actor, intel-cve, intel-nation, intel-window).",
].join("\n");

class UsageError extends Error {}

type Form = "build" | "show" | "route-score" | "discriminate" | "discipline" | "tasks" | "answer" | "seed-tasks" | "reviews" | "sign" | "triage" | "queue" | "clock" | "standing" | "claims" | "action" | "effects";
const INTS = ["seed", "days", "users", "hosts", "sites", "scale"] as const;
interface Spec { values: string[]; flags: string[]; positional: "dir" | "case" | "word" | null; many?: string[]; more?: boolean }
const SPECS: Record<Form, Spec> = {
  build: { values: ["base-url", "model", "provider", "where", ...INTS, "start", "volume", "only", "port", "layout", "variants"], flags: ["scripted", "org", "insider", "evidence", "hardened", "effects", "cti"], positional: "dir" },
  show: { values: ["config"], flags: ["reveal"], positional: null },
  tasks: { values: ["config", "only", "marking", "loop"], flags: ["start"], positional: null },
  answer: { values: ["config", "product"], flags: [], positional: "case" },
  "seed-tasks": { values: ["config", "only", "marking", "count"], flags: ["triage"], positional: null },
  triage: { values: ["config", "count", "marking", "loop", "only"], flags: ["all", "start"], positional: null },
  queue: { values: ["config"], flags: ["score"], positional: null },
  "route-score": { values: ["config"], flags: [], positional: null },
  discriminate: { values: ["config", "capability"], flags: [], positional: null },
  discipline: { values: ["config"], flags: [], positional: null },
  reviews: { values: ["config", "marking"], flags: [], positional: null },
  clock: { values: ["config", "at", "to", "by", "until"], flags: [], positional: "word", more: true },
  standing: { values: ["config", "steps", "per-step", "total", "uses", "until", "budget", "reason"], flags: [], positional: "word", more: true },
  sign: { values: ["config", "persona", "option", "expiry", "note"], flags: [], positional: "case", many: ["condition"] },
  claims: { values: ["config", "plant"], flags: [], positional: null },
  effects: { values: ["config"], flags: [], positional: "word" },
  action: { values: ["config", "case", "id", "kind", "target", "reason", "seat", "as-persona"], flags: [], positional: "word" },
};
const CASE_ID = /^CASE-[1-9][0-9]{0,8}$/;
const WHOLE = /^(0|[1-9][0-9]*)$/;

interface Parsed { form: Form; positional: string | null; rest?: string[]; one: Record<string, string>; flags: Set<string>; many: Record<string, string[]> }

function parseArgs(argv: string[]): Parsed {
  if (argv.includes("--help") || argv.includes("-h")) throw new UsageError("");
  const [name, ...rest] = argv;
  if (name === undefined) throw new UsageError("no form given");
  if (!Object.hasOwn(SPECS, name)) throw new UsageError(`unknown form: ${name}`);
  const form = name as Form;
  const spec = SPECS[form];
  const out: Parsed = { form, positional: null, one: {}, flags: new Set(), many: {} };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    if (a.startsWith("--")) {
      const key = a.slice(2);
      if (spec.flags.includes(key)) { out.flags.add(key); continue; }
      if (spec.many?.includes(key) === true) {
        const v = rest[++i];
        if (v === undefined || v.startsWith("--")) throw new UsageError(`${a} needs a value`);
        (out.many[key] ??= []).push(v);
        continue;
      }
      if (!spec.values.includes(key)) throw new UsageError(`${form} takes no ${a}`);
      const v = rest[++i];
      if (v === undefined || v.startsWith("--")) throw new UsageError(`${a} needs a value`);
      if (Object.hasOwn(out.one, key)) throw new UsageError(`${a} is given twice`);
      out.one[key] = v;
      continue;
    }
    if (spec.more === true && out.positional !== null) { (out.rest ??= []).push(a); continue; }
    if (spec.positional === null || out.positional !== null) throw new UsageError(`unexpected argument: ${a}`);
    if (spec.positional === "case" && !CASE_ID.test(a)) throw new UsageError(`${a} is not a case id (CASE-1, CASE-2, ...)`);
    out.positional = a;
  }
  if (form === "action") {
    const sub = out.positional;
    if (sub === null || !["request", "approve", "execute"].includes(sub)) throw new UsageError("action needs request, approve or execute");
    const need: Record<string, string[]> = { request: ["case", "kind", "target", "reason"], approve: ["case", "id", "seat"], execute: ["case", "id"] };
    const may = [...need[sub]!, ...(sub === "approve" ? ["as-persona"] : []), "config"];
    for (const k of Object.keys(out.one)) if (!may.includes(k)) throw new UsageError(`action ${sub} takes no --${k}`);
    for (const k of need[sub]!) if (out.one[k] === undefined) throw new UsageError(`action ${sub} needs --${k}`);
    if (!CASE_ID.test(out.one.case!)) throw new UsageError(`${out.one.case} is not a case id (CASE-1, CASE-2, ...)`);
  }
  if (form === "standing") {
    const sub = out.positional;
    if (sub === null || !["grant", "use", "revoke"].includes(sub)) throw new UsageError("standing needs grant, use or revoke");
    const rest = out.rest ?? [];
    if (rest.length !== (sub === "revoke" ? 2 : 1) || !CASE_ID.test(rest[0] ?? "")) throw new UsageError(sub === "revoke" ? "standing revoke needs CASE-n and the grant id" : `standing ${sub} needs CASE-n`);
    const only = (keys: string[]): void => { for (const k of Object.keys(out.one)) if (k !== "config" && !keys.includes(k)) throw new UsageError(`standing ${sub} takes no --${k}`); };
    if (sub === "grant") {
      only(["steps", "per-step", "total", "uses", "until", "budget"]);
      for (const k of ["steps", "per-step", "total", "uses"]) if (out.one[k] === undefined) throw new UsageError(`standing grant needs --${k}`);
    } else if (sub === "use") only(["budget"]);
    else { only(["reason"]); if (out.one.reason === undefined) throw new UsageError("standing revoke needs --reason TEXT"); }
    for (const k of ["per-step", "total", "budget"]) if (out.one[k] !== undefined && !(Number(out.one[k]) > 0)) throw new UsageError(`--${k} wants a number above zero`);
    if (out.one.uses !== undefined && !/^[1-9][0-9]*$/.test(out.one.uses)) throw new UsageError("--uses wants a whole number");
  }
  if (form === "clock") {
    if (out.positional === null || !["start", "show", "advance", "run", "fire"].includes(out.positional)) throw new UsageError("clock needs start, show, advance, run or fire");
    if (out.positional === "run" && out.one.until === undefined) throw new UsageError("clock run needs --until ISO");
    if (out.positional !== "run" && out.one.until !== undefined) throw new UsageError("--until is for clock run");
    if (out.positional === "fire" ? (out.rest?.length ?? 0) !== 2 : (out.rest?.length ?? 0) !== 0) throw new UsageError(out.positional === "fire" ? "clock fire needs <loop> <trigger>" : `unexpected argument: ${out.rest![0]}`);
    if (out.positional === "start" && out.one.at === undefined) throw new UsageError("clock start needs --at YYYY-MM-DD");
    if (out.positional === "advance" && (out.one.to === undefined) === (out.one.by === undefined)) throw new UsageError("clock advance needs --to ISO or --by SPAN, one of them");
    if (out.positional !== "start" && out.one.at !== undefined) throw new UsageError("--at is for clock start");
    if (out.positional !== "advance" && (out.one.to !== undefined || out.one.by !== undefined)) throw new UsageError("--to and --by are for clock advance");
  }
  if (spec.positional === "dir" && out.positional === null) throw new UsageError("build needs the folder to build in");
  if (spec.positional === "case" && out.positional === null) throw new UsageError(`${form} needs the case`);
  if (form === "discriminate" && (out.one.capability === undefined || !CASE_ID.test(out.one.capability))) throw new UsageError("discriminate needs --capability CASE-N (the capability case)");
  if (form === "effects" && out.positional !== "check") throw new UsageError("effects needs check");
  if (form === "claims" && (out.one.plant === undefined || !WHOLE.test(out.one.plant))) throw new UsageError("claims needs --plant N (a whole number)");
  if (form === "sign" && out.one.persona === undefined) throw new UsageError("sign needs --persona ID (a persona of the setup's synthetic org)");
  if (form === "seed-tasks" && out.one.count !== undefined && !out.flags.has("triage")) throw new UsageError("--count is for seed-tasks --triage");
  if (form === "seed-tasks" && out.flags.has("triage") && out.one.only !== undefined) throw new UsageError("seed-tasks --triage takes no --only: it samples the queue");
  if (form === "triage" && out.flags.has("all") && out.one.count !== undefined) throw new UsageError("triage takes --all or --count N, not both");
  if (form === "triage" && out.one.only !== undefined && (out.flags.has("all") || out.one.count !== undefined)) throw new UsageError("triage takes --only or --all/--count, not both");
  if (out.one.count !== undefined && !WHOLE.test(out.one.count)) throw new UsageError(`--count wants a whole number, not ${out.one.count}`);
  if (form !== "build" && out.one.config === undefined) throw new UsageError(`${form} needs --config <dir>/config.yaml (the setup's own; no other configuration is used)`);
  return out;
}

const onlyOf = (v: string | undefined): string[] | null => {
  if (v === undefined) return null;
  const ids = v.split(",").map((s) => s.trim()).filter((s) => s !== "");
  if (ids.length === 0) throw new UsageError("--only names no storyline");
  return ids;
};

function markingOf(v: string | undefined): Marking {
  const m = v ?? "TLP:GREEN";
  if (!isMarking(m)) throw new UsageError(`unknown marking ${m}; one of ${MARKINGS.join(", ")}`);
  return m;
}

function buildOptions(p: Parsed): BuildOptions {
  const scripted = p.flags.has("scripted");
  const url = p.one["base-url"], model = p.one.model;
  if (scripted && (url !== undefined || model !== undefined || p.one.provider !== undefined || p.one.where !== undefined)) throw new UsageError("--scripted takes no --base-url, --model, --provider or --where");
  if (!scripted && (url === undefined || model === undefined)) throw new UsageError("build needs --scripted, or --base-url and --model");
  if (p.one.where !== undefined && !(WHERES as readonly string[]).includes(p.one.where)) throw new UsageError("--where is machine, network or hosted");
  const params: Partial<SynthParams> = {};
  for (const k of INTS) {
    const v = p.one[k];
    if (v === undefined) continue;
    if (!WHOLE.test(v)) throw new UsageError(`--${k} wants a whole number, not ${v}`);
    params[k] = Number(v);
  }
  if (p.one.start !== undefined) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(p.one.start)) throw new UsageError(`--start wants YYYY-MM-DD, not ${p.one.start}`);
    params.start = p.one.start;
  }
  if (p.one.volume !== undefined) {
    if (!/^[0-9]+(\.[0-9]+)?$/.test(p.one.volume)) throw new UsageError(`--volume wants a number, not ${p.one.volume}`);
    params.volume = Number(p.one.volume);
  }
  if (p.one.layout !== undefined) {
    if (!(LAYOUTS as readonly string[]).includes(p.one.layout)) throw new UsageError(`--layout is ${LAYOUTS.join(" or ")}, not ${p.one.layout}`);
    // generic is the key's absence, as pivot records it
    if (p.one.layout === "stack") params.layout = "stack";
  }
  if (p.one.variants !== undefined && !p.flags.has("org")) throw new UsageError("--variants is for --org");
  if (p.flags.has("insider") && !p.flags.has("org")) throw new UsageError("--insider is for --org");
  if (p.flags.has("evidence") && !(p.flags.has("org") && p.flags.has("insider"))) throw new UsageError("--evidence is for --org --insider");
  if (p.flags.has("hardened") && p.one.layout !== "stack") throw new UsageError("--hardened is for --layout stack");
  if (p.flags.has("effects") && p.one.layout !== "stack") throw new UsageError("--effects is for --layout stack");
  if (p.flags.has("cti") && p.one.layout !== "stack") throw new UsageError("--cti is for --layout stack");
  if (p.flags.has("org")) params.org = true;
  if (p.flags.has("insider")) params.insider = true;
  if (p.flags.has("evidence")) params.evidence = true;
  if (p.flags.has("hardened")) params.hardened = true;
  if (p.flags.has("effects")) params.effects = true;
  if (p.flags.has("cti")) params.cti = true;
  if (p.one.variants !== undefined) {
    if (!/^[2-4]$/.test(p.one.variants)) throw new UsageError(`--variants wants a whole number from 2 to 4, not ${p.one.variants}`);
    params.variants = Number(p.one.variants) as 2 | 3 | 4;
  }
  let port: number | undefined;
  if (p.one.port !== undefined) {
    if (!WHOLE.test(p.one.port)) throw new UsageError(`--port wants a whole number, not ${p.one.port}`);
    port = Number(p.one.port);
  }
  const only = onlyOf(p.one.only);
  return {
    params,
    model: scripted ? "scripted" : {
      base_url: url!, model: model!,
      ...(p.one.provider === undefined ? {} : { provider: p.one.provider }),
      ...(p.one.where === undefined ? {} : { where: p.one.where as Where }),
    },
    ...(port === undefined ? {} : { port }),
    ...(only === null ? {} : { only }),
  };
}

/** A simulated size in decimal units. */
function size(bytes: number): string {
  const units = ["B", "kB", "MB", "GB", "TB"];
  let n = bytes, u = 0;
  while (n >= 1000 && u < units.length - 1) { n /= 1000; u++; }
  return u === 0 ? `${n} B` : `${n.toFixed(2)} ${units[u]}`;
}

/** An effects setup's notice: the world lake and where the pristine one is kept, the disk it takes, and that acting is only the simulator's. Nothing of the effect table. */
const effectsLines = (setup: SynthSetup): string[] => (setup.params.effects === true
  ? ["effects: world lake (lake.sqlite, the one the analyst queries) is a copy of the pristine lake kept in truth/; the disk is twice the lake. Acting is only through the simulator, in this synthetic setup, by a person at the execute stage."]
  : []);

const modelLine = (m: SynthSetup["model"]): string => (m === "scripted" ? `scripted (${SYNTH_RUN})` : `${m.provider} ${m.model}`);
const paramsLine = (p: SynthParams): string => Object.entries(p).map(([k, v]) => `${k}=${v}`).join(" ");

function tableLines(tables: { name: string; rows: number; bytes: number }[]): string[] {
  const w = Math.max(...tables.map((t) => t.name.length));
  const r = Math.max(...tables.map((t) => String(t.rows).length));
  return tables.map((t) => `  ${t.name.padEnd(w)}  ${`${t.rows} rows`.padStart(r + 5)}  ${size(t.bytes)}`);
}

/**
 * The storylines placed, by neutral label (story-1, ...) and case type, with the cases each became when `index` is given. Neither a
 * storyline's id nor its title nor whether it is malicious is printed: each would say what the case will be found to be. show --reveal
 * maps the labels to the storylines, apart and under a warning. Why one was left out is told there too: the reason may name a cast role.
 */
function storylineLines(setup: SynthSetup, index: TruthIndex | null = null): string[] {
  const labels = storyLabels(setup);
  const n = (id: string): number => Number(labels.get(id)!.slice(6));
  const casesOf = (id: string): string => {
    const rows = index!.cases.filter((c) => c.storyline === id);
    if (rows.length === 0) return ": no case yet";
    return `: ${rows.map((c) => `${c.made_by === "tasks" ? "task" : "seeded"} ${c.case}`).join(", ")}`;
  };
  const placed = [...setup.storylines].sort((a, b) => n(a.id) - n(b.id));
  const out = [...setup.left_out].sort((a, b) => n(a.id) - n(b.id));
  return [
    `storylines placed: ${placed.length}`,
    ...placed.map((s) => `  ${labels.get(s.id)} (${s.case_type})${index === null ? "" : casesOf(s.id)}`),
    out.length === 0 ? "left out: none" : `left out: ${out.length} (${out.map((s) => labels.get(s.id)).join(", ")}); synth show --reveal says why`,
  ];
}

function build(p: Parsed): number {
  const opts = buildOptions(p);
  const typed = p.positional!.replace(/\/+$/, "") || "/";
  const b = buildSetup(p.positional!, opts, ambientConfig());
  const cfg = `${typed}/config.yaml`;
  const lines = [
    `built a synthetic setup in ${typed}: lake.sqlite, root/ (${b.files} files), truth/, data/, config.yaml, synth.json`,
    `layout: ${layoutOf(b.setup.params)}`,
    `parameters: ${paramsLine(b.setup.params)}`,
    `digest: ${b.setup.digest}`,
    ...effectsLines(b.setup),
    "tables (simulated sizes):",
    ...tableLines(b.tables),
    ...storylineLines(b.setup),
    `model: ${modelLine(b.setup.model)}`,
    ...(b.setup.model === "scripted" ? [`  every stage names the scripted model ${SYNTH_RUN}; put a script at ${typed}/root/scripts/${SYNTH_RUN}.yaml before a run`] : []),
    "",
    "next:",
    `  bun run synth show --config ${cfg}`,
    `  bun run synth tasks --config ${cfg}`,
    `  bun run synth seed-tasks --config ${cfg}`,
    `  bun run serve --config ${cfg}`,
  ];
  console.log(lines.join("\n"));
  return 0;
}

/** Each storyline's label, id, verdict, title and truth summary, and why any was left out, under a warning that this spoils the cases. */
function revealLines(dir: string, setup: SynthSetup): string[] {
  const labels = storyLabels(setup);
  const n = (id: string): number => Number(labels.get(id)!.slice(6));
  const lines = ["", "--reveal: this spoils the synthetic cases; do not show it to whoever works them", "verdicts:"];
  // the truths are read by src/synth/tasks.ts, the one reader of a storyline's truth file
  const { truths, bad } = readTruths({ dir, setup });
  for (const s of [...setup.storylines].sort((a, b) => n(a.id) - n(b.id))) {
    lines.push(`  ${labels.get(s.id)}: ${s.id}, ${s.malicious ? "malicious" : "benign"}, ${s.title}`);
    const truth = truths.find((t) => t.storyline === s.id);
    const b = bad.find((x) => x.storyline === s.id);
    lines.push(`    ${truth !== undefined ? truth.summary : `(its truth file ${b?.file ?? ""} ${b?.why ?? "is missing"})`}`);
  }
  for (const s of [...setup.left_out].sort((a, b) => n(a.id) - n(b.id))) lines.push(`  ${labels.get(s.id)}: ${s.id}, left out: ${s.why}`);
  return lines;
}

/** A stack setup's queue: how many items and alerts, and the alerts each rule raised; with --reveal, each item's storyline and disposition. Nothing for a setup with no queue. */
function queueLines(dir: string, setup: SynthSetup, reveal: boolean): string[] {
  if (setup.params.layout !== "stack") return [];
  let facts;
  try { facts = queueFacts(dir); } catch (err) { return [`queue: ${err instanceof Error ? err.message : String(err)}`]; }
  if (facts === null) return [];
  return [
    `queue: ${facts.items} items, ${facts.alerts} alerts`,
    ...facts.rules.map((r) => `  rule ${r.rule}: ${r.alerts} alerts`),
    ...(reveal ? ["", "--reveal: the queue's items, with what is true of them", ...queueSecrets(dir).map((i) => `  ${i.item}: ${i.disposition}, ${i.storyline === null ? "no storyline" : i.storyline}`)] : []),
  ];
}

function show(config: Config, reveal: boolean): number {
  const { dir, setup } = setupOf(config);
  const lake = join(dir, "lake.sqlite");
  const db = new Database(lake, { readonly: true });
  let catalog;
  try {
    catalog = readLakeCatalog(db);
  } finally {
    db.close();
  }
  if (catalog === null) throw new SynthRefused(`${lake} is not a synthetic lake of this format`);
  const tables = catalog.tables.map((t) => {
    const parts = catalog.partitions.filter((x) => x.table === t.name);
    return { name: t.name, rows: parts.reduce((s, x) => s + x.rows, 0), bytes: parts.reduce((s, x) => s + x.bytes, 0) };
  });
  const index = readIndex(config);
  const lines = [
    `synthetic setup ${dir} (pivot ${setup.pivot}, workbench ${setup.workbench})`,
    `layout: ${layoutOf(setup.params)}`,
    `parameters: ${paramsLine(setup.params)}`,
    ...effectsLines(setup),
    `digest: ${setup.digest}`,
    "tables (simulated sizes):",
    ...tableLines(tables),
    ...storylineLines(setup, index),
    `model: ${modelLine(setup.model)}`,
    `port: ${config.server.port}`,
    `cases: ${index.cases.filter((c) => c.made_by === "tasks").length} task, ${index.cases.filter((c) => c.made_by === "seed-tasks").length} seeded`,
    ...queueLines(dir, setup, reveal),
    ...(reveal ? revealLines(dir, setup) : []),
  ];
  console.log(lines.join("\n"));
  return 0;
}

async function main(argv: string[]): Promise<number> {
  let p: Parsed;
  try {
    p = parseArgs(argv);
    if (p.form === "build") buildOptions(p);
    else { onlyOf(p.one.only); markingOf(p.one.marking); }
    if (p.one.product !== undefined && !/^[1-9][0-9]*$/.test(p.one.product)) throw new UsageError(`--product wants a product number, not ${p.one.product}`);
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    console.error(err.message === "" ? USAGE : `${err.message}\n${USAGE}`);
    return 2;
  }
  try {
    if (p.form === "build") return build(p);
    // the setup's own configuration only: --config is required, and nothing of the environment's or the home's is used in its place
    const config = loadConfig({ path: p.one.config! });
    if (p.form === "show") return show(config, p.flags.has("reveal"));
    const { dir, setup } = setupOf(config);
    const ctx: SynthContext = {
      config, dir, setup, human: { kind: "human", id: config.user } satisfies Actor,
      io: { log: (l) => console.log(l), error: (l) => console.error(l) },
    };
    if (p.form === "standing") {
      const rest = p.rest!;
      const num = (k: string): number | null => (p.one[k] === undefined ? null : Number(p.one[k]));
      const cmd: StandingCommand = p.positional === "grant"
        ? { sub: "grant", case: rest[0]!, steps: p.one.steps!.split(",").map((x) => x.trim()).filter((x) => x !== ""), per_step: num("per-step")!, total: num("total")!, uses: num("uses")!, until: p.one.until ?? null, budget: num("budget") }
        : p.positional === "use" ? { sub: "use", case: rest[0]!, budget: num("budget") } : { sub: "revoke", case: rest[0]!, grant: rest[1]!, reason: p.one.reason! };
      return await synthStanding(ctx, cmd);
    }
    if (p.form === "action") {
      const o = p.one;
      const cmd: ActionCommand = p.positional === "request" ? { sub: "request", case: o.case!, kind: o.kind!, target: o.target!, reason: o.reason! }
        : p.positional === "approve" ? { sub: "approve", case: o.case!, id: o.id!, seat: o.seat!, as_persona: o["as-persona"] ?? null } : { sub: "execute", case: o.case!, id: o.id! };
      return await synthAction(ctx, cmd);
    }
    if (p.form === "effects") return await synthEffectsCheck(ctx);
    if (p.form === "claims") return await synthClaims(ctx, { plant: Number(p.one.plant) });
    if (p.form === "clock" && p.positional === "run") return await synthClockRun(ctx, { until: p.one.until! });
    if (p.form === "clock" && p.positional === "fire") return await synthClockFire(ctx, { loop: p.rest![0]!, trigger: p.rest![1]! });
    if (p.form === "clock") {
      const cmd: ClockCommand = { sub: p.positional as ClockCommand["sub"], ...(p.one.at === undefined ? {} : { at: p.one.at }), ...(p.one.to === undefined ? {} : { to: p.one.to }), ...(p.one.by === undefined ? {} : { by: p.one.by }) };
      return synthClock(ctx, cmd);
    }
    if (p.form === "tasks") return await synthTasks(ctx, { only: onlyOf(p.one.only), marking: markingOf(p.one.marking), loop: p.one.loop ?? null, start: p.flags.has("start") });
    if (p.form === "seed-tasks") {
      if (p.flags.has("triage")) return await synthSeedTriage(ctx, { count: p.one.count === undefined ? null : Number(p.one.count), marking: markingOf(p.one.marking) });
      return await synthSeed(ctx, { only: onlyOf(p.one.only), marking: markingOf(p.one.marking) });
    }
    if (p.form === "triage") return await synthTriage(ctx, { count: p.flags.has("all") ? "all" : p.one.count === undefined ? null : Number(p.one.count), marking: markingOf(p.one.marking), loop: p.one.loop ?? null, only: onlyOf(p.one.only), start: p.flags.has("start") });
    if (p.form === "queue") return await synthQueue(ctx, { score: p.flags.has("score") });
    if (p.form === "route-score") return await synthRouteScore(ctx);
    if (p.form === "discriminate") return await synthDiscriminate(ctx, { capability: p.one.capability! });
    if (p.form === "discipline") return await synthDiscipline(ctx);
    if (p.form === "reviews") return await synthReviews(ctx, { marking: markingOf(p.one.marking) });
    if (p.form === "sign") {
      return await synthSign(ctx, {
        case: p.positional!, persona: p.one.persona!, ...(p.one.option === undefined ? {} : { option: p.one.option }),
        conditions: p.many.condition ?? [], expiry: p.one.expiry ?? null, note: p.one.note ?? null,
      });
    }
    return await synthAnswer(ctx, { case: p.positional!, product: p.one.product === undefined ? null : Number(p.one.product) });
  } catch (err) {
    if (err instanceof SynthRefused || err instanceof ConfigError) {
      console.error(err.message);
      return 1;
    }
    console.error(`synth ${p.form} failed: ${err instanceof Error ? err.message : String(err)}`);
    return 1;
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
