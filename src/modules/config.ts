import { existsSync, readdirSync, readFileSync } from "node:fs";
import { parseYamlBounded } from "../core/yaml-guard";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { isPlainObject } from "../core/canonical";
import { DEFAULT_FLOW_CEILING, FLOW_CAPS } from "../core/flow";
import type { FlowAllow, FlowCeiling } from "../core/flow";
import type { Schema } from "../core/schema";
import { validate } from "../core/schema";
import { MARKINGS, WHERES } from "../core/types";
import type { Marking, Where } from "../core/types";
import type { RootConfig } from "pivot/catalogue/roots";
import { tokenInfo } from "../family/tokens";
import type { FamilyModuleConfig } from "../family/tokens";

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

/**
 * A module root and what the owner grants it. Only a trusted root may define observable types, network sources
 * (http, trino) and sources that name a credential, and a trusted root's source may name only the credentials
 * listed here. An untrusted root may supply sql and files sources, pivots, and kinds this plan does not validate.
 */
export type { RootConfig } from "pivot/catalogue/roots";

export interface Config {
  /** The file the settings came from, or null when the defaults were used. */
  path: string | null;
  /** The file a setting is written to: `path`, or the home configuration file when the defaults were used. */
  write_path: string;
  data_dir: string;
  user: string;
  role: "analyst" | "requester" | "leader";
  /** The org the configuration names (`org: <id>`, a manifest of kind org in a trusted root), or null: the small-org default. */
  org: string | null;
  /** True when a synth.json (SYNTH_SETUP_FILE) lies beside the configuration file: the configuration is a synthetic setup's. */
  synthetic: boolean;
  roots: RootConfig[];
  secrets_file: string | null;
  seeker: string;
  marking_policy: Record<Marking, Where[]>;
  server: { port: number };
  research: { parallel: number };
  /** At most this many unanswered questions to the person in a run; 0 turns asking off. */
  questions: { max_open: number };
  /** At most this many times in a run Research sends the work back to Plan for values the workbench extracted; 0 turns it off. */
  glean: { max_sendbacks: number };
  /** The family's modules, by token: the command that starts each (run without a shell) and its data folder. Empty unless the file names some; a tile of a module not named says "not set up". */
  family: { modules: Record<string, FamilyModuleConfig> };
  cases: {
    /** The case store folder. */
    store: string;
    /** The default of "Unload after publishing". */
    on_complete: "keep" | "unload";
    /** The largest case a load accepts, in bytes. */
    max_bytes: number;
  };
  /** Triggers on wall time: off unless `enabled: true`. A tick (`serve --triggers-every`) fires schedule triggers of the loops for occurrences after it began. */
  triggers: { enabled: boolean };
  /** Limits: the most a standing budget may allow per step, in the source's own cost unit (default 5, one small lookup); at most 1000. */
  limits: { standing_step_max: number };
  /** The loop builder: the profile its requests are made under. */
  builder: { profile: string };
  loops: {
    /** The loop a case is for when nothing names one. */
    default: string;
    /** The loop an improve request runs. */
    improve: string;
    /** The most levels of sub-loop below a case no case started; 0 means no sub-loops. */
    max_depth: number;
    /** The most sub-loops one case may start, over all its runs. */
    max_children: number;
    /** The most items a fan-out may declare a cap of; default 16, at most 64. */
    max_fan_out: number;
    /** The most cases one trigger makes in one tick; default 16, at most 64. What is due beyond it waits for the next tick. */
    max_fired_per_tick: number;
    /** The person-owned ceilings of a loop's flow caps (CTI flow, task 1), over the defaults of DEFAULT_FLOW_CEILING; present only when the file sets them. A loop whose flow names a cap above one is not usable. */
    flow_ceiling?: FlowCeiling;
    /** The persona and skill ids the improve loop may add to a loop's flow; a candidate adds nothing else. Present only when the file sets them; none by default. */
    flow_allow?: FlowAllow;
    /** The folder loop files are exported into, listed from and imported from by name. */
    store: string;
    /** The folder imports land in, one folder each; every folder there is a root that is not trusted unless `roots` lists it. */
    imports: string;
  };
  registers: {
    /** The register store's folder: one ledger of its own, written only by the workbench. */
    store: string;
  };
  actions: {
    /** The action store's folder: one ledger of its own, written only by the workbench, and only in a synthetic effects setup. Nothing makes it unless the setup records effects. */
    store: string;
  };
  memory: {
    /** The shared store's folder. */
    store: string;
    /** The folder memory files are exported into, listed from and loaded from by name. */
    files: string;
    /** The most lessons one run is given. */
    max_lessons: number;
    /** The most notes a case's notebook holds at once. */
    max_notes: number;
  };
  improve: {
    /** The most tasks one improve run selects. */
    max_tasks: number;
    /** The most candidates one improve run composes. */
    max_candidates: number;
    /** The most repeats one improve run asks for: how many times each candidate and the base is probed on each task. */
    max_repeats: number;
    /** The lookups shared among the probe children, divided evenly. */
    probe_lookups: number;
    /** The tokens shared among the probe children, divided evenly. */
    probe_tokens: number;
    /** The improve case's own run budget, in tokens. */
    own_tokens: number;
    /** The fewest tokens of probe_tokens each probe child may be given: a request whose split gives less is refused before anything is written. */
    min_child_tokens: number;
    /** The fewest lookups of probe_lookups each probe child may be given: a request whose split gives less is refused before anything is written. */
    min_child_lookups: number;
    /** The most characters of probe outputs Compose or the Judge may be estimated to read: a request estimated above it is refused before anything is written. */
    max_prompt_chars: number;
    /** The folder staged candidates are built in; a cache. */
    staged: string;
  };
}

const whereList: Schema = { type: "array", items: { type: "string", enum: [...WHERES] } };
const CONFIG_SCHEMA: Schema = {
  type: "object",
  additionalProperties: false,
  properties: {
    data_dir: { type: "string", minLength: 1 },
    user: { type: "string", minLength: 1 },
    role: { type: "string", enum: ["analyst", "requester", "leader"] },
    org: { type: "string", pattern: "^[a-z][a-z0-9-]{0,47}$" },
    roots: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["path"],
        properties: {
          path: { type: "string", minLength: 1 }, trusted: { type: "boolean" },
          credentials: { type: "array", items: { type: "string", minLength: 1 } },
        },
      },
    },
    secrets_file: { type: "string", minLength: 1 },
    seeker: { type: "string", minLength: 1 },
    marking_policy: {
      type: "object",
      additionalProperties: false,
      properties: Object.fromEntries(MARKINGS.map(m => [m, whereList])),
    },
    family: {
      type: "object",
      additionalProperties: false,
      properties: {
        modules: {
          type: "object",
          additionalProperties: {
            type: "object",
            additionalProperties: false,
            required: ["command"],
            properties: {
              command: { type: "array", minItems: 1, maxItems: 8, items: { type: "string", minLength: 1, maxLength: 1000 } },
              cwd: { type: "string", minLength: 1 }, data: { type: "string", minLength: 1 }, seen: { type: "string", minLength: 1, maxLength: 64 },
            },
          },
        },
      },
    },
    server: { type: "object", additionalProperties: false, properties: { port: { type: "integer", minimum: 0, maximum: 65535 } } },
    research: { type: "object", additionalProperties: false, properties: { parallel: { type: "integer", minimum: 1 } } },
    questions: { type: "object", additionalProperties: false, properties: { max_open: { type: "integer", minimum: 0 } } },
    glean: { type: "object", additionalProperties: false, properties: { max_sendbacks: { type: "integer", minimum: 0 } } },
    cases: {
      type: "object",
      additionalProperties: false,
      properties: {
        store: { type: "string", minLength: 1 },
        on_complete: { type: "string", enum: ["keep", "unload"] },
        max_bytes: { type: "integer", minimum: 1 },
      },
    },
    triggers: { type: "object", additionalProperties: false, properties: { enabled: { type: "boolean" } } },
    limits: { type: "object", additionalProperties: false, properties: { standing_step_max: { type: "number", minimum: 0.001, maximum: 1000 } } },
    loops: {
      type: "object",
      additionalProperties: false,
      properties: {
        default: { type: "string", minLength: 1 },
        improve: { type: "string", minLength: 1 },
        max_depth: { type: "integer", minimum: 0 },
        max_children: { type: "integer", minimum: 1 },
        max_fan_out: { type: "integer", minimum: 1, maximum: 64 },
        max_fired_per_tick: { type: "integer", minimum: 1, maximum: 64 },
        flow_ceiling: { type: "object", additionalProperties: false, properties: Object.fromEntries(FLOW_CAPS.filter((c) => c !== "soft_budget_fraction").map((c) => [c, { type: "integer", minimum: 0 }])) },
        flow_allow: { type: "object", additionalProperties: false, properties: { personas: { type: "array", items: { type: "string", minLength: 1 } }, skills: { type: "array", items: { type: "string", minLength: 1 } } } },
        store: { type: "string", minLength: 1 },
        imports: { type: "string", minLength: 1 },
      },
    },
    builder: { type: "object", additionalProperties: false, properties: { profile: { type: "string", minLength: 1 } } },
    registers: {
      type: "object",
      additionalProperties: false,
      properties: { store: { type: "string", minLength: 1 } },
    },
    actions: {
      type: "object",
      additionalProperties: false,
      properties: { store: { type: "string", minLength: 1 } },
    },
    memory: {
      type: "object",
      additionalProperties: false,
      properties: {
        store: { type: "string", minLength: 1 },
        files: { type: "string", minLength: 1 },
        max_lessons: { type: "integer", minimum: 1 },
        max_notes: { type: "integer", minimum: 1 },
      },
    },
    improve: {
      type: "object",
      additionalProperties: false,
      properties: {
        max_tasks: { type: "integer", minimum: 1, maximum: 8 },
        max_candidates: { type: "integer", minimum: 1, maximum: 4 },
        max_repeats: { type: "integer", minimum: 1, maximum: 5 },
        probe_lookups: { type: "integer", minimum: 1 },
        probe_tokens: { type: "integer", minimum: 1 },
        own_tokens: { type: "integer", minimum: 1 },
        min_child_tokens: { type: "integer", minimum: 1 },
        min_child_lookups: { type: "integer", minimum: 1 },
        max_prompt_chars: { type: "integer", minimum: 1 },
        staged: { type: "string", minLength: 1 },
      },
    },
  },
};

/** Least restrictive two markings may go anywhere; the next two stay off hosted models; the most restrictive stays on this machine. */
const DEFAULT_POLICY = Object.fromEntries(MARKINGS.map((m, i): [Marking, Where[]] => [m, i < 2 ? ["machine", "network", "hosted"] : i < 4 ? ["machine", "network"] : ["machine"]])) as Record<Marking, Where[]>;

/** The file beside a configuration that makes it a synthetic setup's (src/synth/setup.ts reads it; this module never imports src/synth). */
export const SYNTH_SETUP_FILE = "synth.json";

/** The default of questions.max_open (the same number as the tools' DEFAULT_MAX_OPEN; modules do not import the agents). */
const DEFAULT_MAX_OPEN_QUESTIONS = 3;
/** The default of glean.max_sendbacks (the same number as the pipeline's DEFAULT_GLEAN_SENDBACKS; modules do not import the pipeline). */
const DEFAULT_GLEAN_SENDBACKS = 2;
/** The default of cases.max_bytes (the same number as the case file's DEFAULT_MAX_CASE_BYTES). */
const DEFAULT_MAX_CASE_BYTES = 2147483648;
/** The default of loops.default: today's pipeline, as a loop. */
const DEFAULT_LOOP = "investigation";

const expandHome = (p: string, home: string): string => (p === "~" ? home : p.startsWith("~/") ? join(home, p.slice(2)) : p);

/** Reads the file and returns its top-level keys; a key with nothing after it counts as not given. */
function readFile(path: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = parseYamlBounded(readFileSync(path, "utf8"));
  } catch (err) {
    throw new ConfigError(`${path}: cannot be read as YAML: ${(err as Error).message.split("\n")[0]}`);
  }
  if (parsed === null || parsed === undefined) return {};
  if (!isPlainObject(parsed)) throw new ConfigError(`${path}: must be a mapping of settings`);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(parsed)) if (v !== null) out[k] = v;
  return out;
}

export function loadConfig(opts: { path?: string; env?: Record<string, string | undefined>; home?: string; repoRoot?: string } = {}): Config {
  const env = opts.env ?? process.env;
  const home = opts.home ?? homedir();
  const repoRoot = opts.repoRoot ?? resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  const homeFile = join(home, ".config/research-workbench/config.yaml");

  let path: string | null = null;
  if (opts.path !== undefined) path = resolve(expandHome(opts.path, home));
  else if (env.RESEARCH_WORKBENCH_CONFIG) path = resolve(expandHome(env.RESEARCH_WORKBENCH_CONFIG, home));
  else if (existsSync(homeFile)) path = homeFile;
  if (path !== null && !existsSync(path)) throw new ConfigError(`${path}: no such configuration file`);

  const raw = path === null ? {} : readFile(path);
  const errors = validate(CONFIG_SCHEMA, raw);
  if (errors.length > 0) throw new ConfigError(`${path}: ${errors.map(e => `${e.path} ${e.message}`).join("; ")}`);
  const given = raw as {
    data_dir?: string; user?: string; role?: Config["role"]; org?: string; roots?: { path: string; trusted?: boolean; credentials?: string[] }[];
    secrets_file?: string; seeker?: string; marking_policy?: Partial<Record<Marking, Where[]>>;
    family?: { modules?: Record<string, FamilyModuleConfig> };
    server?: { port?: number }; research?: { parallel?: number }; questions?: { max_open?: number }; glean?: { max_sendbacks?: number };
    cases?: { store?: string; on_complete?: "keep" | "unload"; max_bytes?: number };
    triggers?: { enabled?: boolean };
    limits?: { standing_step_max?: number };
    builder?: { profile?: string };
    loops?: { default?: string; improve?: string; max_depth?: number; max_children?: number; max_fan_out?: number; max_fired_per_tick?: number; flow_ceiling?: Partial<FlowCeiling>; flow_allow?: Partial<FlowAllow>; store?: string; imports?: string };
    registers?: { store?: string };
    actions?: { store?: string };
    memory?: { store?: string; files?: string; max_lessons?: number; max_notes?: number };
    improve?: { max_tasks?: number; max_candidates?: number; max_repeats?: number; probe_lookups?: number; probe_tokens?: number; own_tokens?: number;
      min_child_tokens?: number; min_child_lookups?: number; max_prompt_chars?: number; staged?: string;
    };
  };

  const base = path === null ? process.cwd() : dirname(path);
  const place = (p: string): string => resolve(base, expandHome(p, home));
  const defaultSecrets = join(home, ".config/research-workbench/secrets.yaml");

  const data_dir = given.data_dir !== undefined ? place(given.data_dir)
    : join(env.XDG_DATA_HOME ? env.XDG_DATA_HOME : join(home, ".local/share"), "research-workbench");

  const config: Config = {
    path,
    write_path: path ?? homeFile,
    data_dir,
    user: given.user ?? (env.USER || "analyst"),
    role: given.role ?? "analyst",
    org: given.org ?? null,
    synthetic: path !== null && existsSync(join(dirname(path), SYNTH_SETUP_FILE)),
    roots: given.roots !== undefined
      ? given.roots.map(r => ({ path: place(r.path), trusted: r.trusted ?? false, credentials: [...(r.credentials ?? [])] }))
      : [{ path: join(repoRoot, "sample"), trusted: true, credentials: [] }],
    secrets_file: given.secrets_file !== undefined ? place(given.secrets_file) : existsSync(defaultSecrets) ? defaultSecrets : null,
    seeker: given.seeker ?? "cheapest",
    marking_policy: { ...DEFAULT_POLICY, ...given.marking_policy },
    family: { modules: familyModules(given.family?.modules ?? {}, place, path) },
    server: { port: given.server?.port ?? 4747 },
    research: { parallel: given.research?.parallel ?? 3 },
    questions: { max_open: given.questions?.max_open ?? DEFAULT_MAX_OPEN_QUESTIONS },
    glean: { max_sendbacks: given.glean?.max_sendbacks ?? DEFAULT_GLEAN_SENDBACKS },
    cases: {
      store: given.cases?.store !== undefined ? place(given.cases.store) : join(data_dir, "store"),
      on_complete: given.cases?.on_complete ?? "keep",
      max_bytes: given.cases?.max_bytes ?? DEFAULT_MAX_CASE_BYTES,
    },
    triggers: { enabled: given.triggers?.enabled ?? false },
    builder: { profile: given.builder?.profile ?? "loop-builder" },
    limits: { standing_step_max: given.limits?.standing_step_max ?? 5 },
    loops: {
      default: given.loops?.default ?? DEFAULT_LOOP,
      improve: given.loops?.improve ?? "improve",
      max_depth: given.loops?.max_depth ?? 2,
      max_children: given.loops?.max_children ?? 8,
      max_fan_out: given.loops?.max_fan_out ?? 16,
      max_fired_per_tick: given.loops?.max_fired_per_tick ?? 16,
      ...(given.loops?.flow_ceiling === undefined ? {} : { flow_ceiling: { ...DEFAULT_FLOW_CEILING, ...given.loops.flow_ceiling } }),
      ...(given.loops?.flow_allow === undefined ? {} : { flow_allow: { personas: [...(given.loops.flow_allow.personas ?? [])], skills: [...(given.loops.flow_allow.skills ?? [])] } }),
      store: given.loops?.store !== undefined ? place(given.loops.store) : join(data_dir, "loops"),
      imports: given.loops?.imports !== undefined ? place(given.loops.imports) : join(data_dir, "imported"),
    },
    registers: { store: given.registers?.store !== undefined ? place(given.registers.store) : join(data_dir, "registers") },
    actions: { store: given.actions?.store !== undefined ? place(given.actions.store) : join(data_dir, "actions") },
    memory: {
      store: given.memory?.store !== undefined ? place(given.memory.store) : join(data_dir, "memory"),
      files: given.memory?.files !== undefined ? place(given.memory.files) : join(data_dir, "memory-files"),
      max_lessons: given.memory?.max_lessons ?? 12,
      max_notes: given.memory?.max_notes ?? 40,
    },
    improve: {
      max_tasks: given.improve?.max_tasks ?? 3,
      max_candidates: given.improve?.max_candidates ?? 3,
      max_repeats: given.improve?.max_repeats ?? 3,
      probe_lookups: given.improve?.probe_lookups ?? 240,
      probe_tokens: given.improve?.probe_tokens ?? 2400000,
      own_tokens: given.improve?.own_tokens ?? 400000,
      // measured real probe children of a local model's drafting run used about 220000 to 290000 tokens and 6 to 13 lookups
      min_child_tokens: given.improve?.min_child_tokens ?? 200000,
      min_child_lookups: given.improve?.min_child_lookups ?? 5,
      // about 40000 tokens at four characters a token: room in a local model's context for the rest of the prompt and the answer
      max_prompt_chars: given.improve?.max_prompt_chars ?? 160000,
      staged: given.improve?.staged !== undefined ? place(given.improve.staged) : join(data_dir, "staged"),
    },
  };
  // an import supplies nothing until a person trusts it: a folder of imports inside a root would be read with the root
  if (config.roots.some((r) => within(resolve(config.loops.imports), resolve(r.path)))) throw new ConfigError(`${path ?? "the default configuration"}: loops.imports may not be or sit inside a module root`);
  const staged = stagedProblem(config);
  if (staged !== null) throw new ConfigError(`${path ?? "the default configuration"}: improve.staged ${staged}`);
  return config;
}

/** The configured modules with their folders placed; a token the family table does not hold, or a word with a NUL in it, is refused. */
function familyModules(given: Record<string, FamilyModuleConfig>, place: (p: string) => string, path: string | null): Record<string, FamilyModuleConfig> {
  const out: Record<string, FamilyModuleConfig> = {};
  for (const [token, m] of Object.entries(given)) {
    if (tokenInfo(token) === null) throw new ConfigError(`${path ?? "the default configuration"}: family.modules.${token.slice(0, 40)} is not a module this workbench knows`);
    if (m.command.some((w) => w.includes("\0"))) throw new ConfigError(`${path ?? "the default configuration"}: family.modules.${token}.command has a word with a NUL in it`);
    out[token] = { command: [...m.command], ...(m.cwd === undefined ? {} : { cwd: place(m.cwd) }), ...(m.data === undefined ? {} : { data: place(m.data) }), ...(m.seen === undefined ? {} : { seen: m.seen }) };
  }
  return out;
}

/** True when `a` is `b` or a folder inside it. */
const within = (a: string, b: string): boolean => {
  const r = relative(b, a);
  return r === "" || (r !== ".." && !r.startsWith(`..${sep}`) && !isAbsolute(r));
};

/**
 * Why the staging folder cannot be where it is set, or null. It is a cache a start-up sweep clears, so it may not be the data folder or hold
 * it, and may not be, hold or sit inside a folder the workbench keeps: the cases, the content store, the case store, the loop and memory
 * folders and every root. A folder of its own inside the data folder (the default) is taken.
 */
function stagedProblem(config: Config): string | null {
  const staged = resolve(config.improve.staged);
  const data = resolve(config.data_dir);
  if (within(data, staged)) return "may not be the data folder or a folder that holds it";
  const kept: [string, string][] = [
    ["the cases folder", join(data, "cases")], ["the content store", join(data, "blobs")], ["the builders folder", join(data, "builders")],
    ["the case store", config.cases.store], ["the loop store", config.loops.store], ["the loop imports folder", config.loops.imports],
    ["the memory store", config.memory.store], ["the register store", config.registers.store], ["the action store", config.actions.store], ["the memory files folder", config.memory.files],
    ...config.roots.map((r): [string, string] => ["a module root", r.path]),
  ];
  for (const [what, at] of kept) {
    const p = resolve(at);
    if (within(staged, p) || within(p, staged)) return `may not be, hold or sit inside ${what}`;
  }
  return null;
}

/** A root as the workbench loads it: `staged` marks an imported folder the configuration does not list, which supplies nothing until it is trusted. */
export type WorkbenchRoot = RootConfig & { staged?: true };

/**
 * config.roots, then each folder of loops.imports that roots does not list, as a staged root that is not trusted and has no credentials; names
 * sorted with `<`. A file there, a link and a folder whose name starts with "." are not roots. No imports folder is no imported root;
 * one that cannot be read is a ConfigError.
 */
export function rootsOf(config: Config): WorkbenchRoot[] {
  const listed = new Set(config.roots.map((r) => resolve(r.path)));
  let names: string[];
  try {
    names = readdirSync(config.loops.imports, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith(".")).map((e) => e.name);
  } catch (err) {
    if ((err as { code?: unknown }).code !== "ENOENT") throw new ConfigError(`${config.loops.imports}: the loops imports folder cannot be read: ${(err as Error).message.split("\n")[0]}`);
    names = [];
  }
  names.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const imported = names.map((n) => join(config.loops.imports, n)).filter((p) => !listed.has(resolve(p)));
  return [...config.roots, ...imported.map((path): WorkbenchRoot => ({ path, trusted: false, credentials: [], staged: true }))];
}

/** The root a save writes into: the trusted root that holds `loopRoot` (a loop's manifest), else the first trusted root; null when there is none. */
export function saveRootOf(config: Pick<Config, "roots">, loopRoot: string | null): string | null {
  const trusted = config.roots.filter((r) => r.trusted);
  const holds = loopRoot === null ? undefined : trusted.find((r) => resolve(r.path) === resolve(loopRoot));
  return holds?.path ?? trusted[0]?.path ?? null;
}
