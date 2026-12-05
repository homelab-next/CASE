// Builds a self-contained synthetic setup: pivot's fake lake and root over it, the generic half of the sample, this repository's overlay,
// a configuration of its own and synth.json. Nothing is written outside the folder it is given; a refusal part-way leaves nothing.
import type { PublicTask } from "pivot/synth/truth";
import { COMPARTMENTS } from "../core/compartments";
import { exerciseRegistryFile } from "./registry";
import { CLAIMS_MAX, CLAIM_VERDICTS, JUDGMENT_LIMITS, LIKELIHOOD_TERMS, CATEGORIES, DECONFLICTIONS, EFFECT_LABELS, INQUIRIES, NOTIFY_OUTCOMES, REFERRALS } from "../core/envelope";
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { buildSynth, SynthRefused as PivotRefused } from "pivot/synth/build";
import type { SynthParams } from "pivot/synth/params";
import { VERSION as PIVOT_VERSION } from "pivot/version";
import { compose } from "../cli/compose";
import { canonical } from "../core/canonical";
import type { Json } from "../core/canonical";
import { WORKBENCH_VERSION } from "../core/casefile";
import type { Where } from "../core/types";
import { Workbench } from "../core/workbench";
import { loadCaseTypes } from "../modules/case-types";
import { materialiseWorld } from "../modules/effects-world";
import { ConfigError, loadConfig } from "../modules/config";
import type { Config } from "../modules/config";
import { loadRegistry } from "../modules/registry-record";
import type { ProfileSpec } from "../pipeline/manifests";
import { isProfilePivot, SOURCE_TYPE } from "../pipeline/plans";
import { newRoot, pointLoop, pointStage } from "../../scripts/new-root";
import { queueTasks } from "./triage";
import { REVIEW_SCRIPT, REVIEWS, reviewScript } from "./review-script";
import { seedScriptFiles } from "./seed-script";
import { placeProblem, SETUP_FILE, SETUP_FORMAT, SYNTH_PORT, SynthRefused } from "./setup";
import type { SynthSetup } from "./setup";

const REPO = resolve(import.meta.dir, "..", "..");
/** The scripted model every stage of a --scripted setup names; no script of that name is shipped. */
export const SYNTH_RUN = "synth-run";
const CASE_TYPES = ["authorization", "blocked-connection", "cloud-activity", "design-review", "large-transfer", "risk-exception", "source-gap", "suspicious-process", "suspicious-signin", "unknown-device", "web-attack"];
/**
 * The case types a setup of each layout has, in the order the registry lists them (by id): a generic setup exactly today's eleven; a stack setup those,
 * alert-triage (the queue's, slice 18), incident, after-action and action-request (the hub's, slice 19), status-report and warning-watch (the recurring loops', slice 20), and control-assessment (the control loops', slice 21): eighteen;
 * an org setup (slice 22) those and the org loops' three: twenty-one; an insider setup (slice 23) those and the insider and legal loops' four and the two the insider storylines' tasks are of: twenty-seven.
 */
export const CASE_TYPES_OF: Record<"generic" | "stack" | "effects" | "org" | "insider" | "evidence", readonly string[]> = {
  generic: CASE_TYPES, stack: [...CASE_TYPES, "alert-triage", "incident", "after-action", "action-request", "status-report", "warning-watch", "control-assessment"].sort(),
  // slice 25: an effects setup (stack with `effects`) has the stack's eighteen, change (#50's) and effect-check (#51's): twenty
  effects: [...CASE_TYPES, "alert-triage", "incident", "after-action", "action-request", "status-report", "warning-watch", "control-assessment", "change", "effect-check"].sort(),
  // slice 22: an org setup (stack with `org`) has the stack's eighteen and access-review (the access loop's), connectivity-issue (#53's) and capability-test (#46's): twenty-one
  org: [...CASE_TYPES, "alert-triage", "incident", "after-action", "action-request", "status-report", "warning-watch", "control-assessment", "access-review", "connectivity-issue", "capability-test"].sort(),
  // slice 23: an insider setup (org with `insider`) has the org's twenty-one and insider-inquiry, deconfliction, legal-review, breach-assessment, file-activity and remote-session: twenty-seven
  insider: [...CASE_TYPES, "alert-triage", "incident", "after-action", "action-request", "status-report", "warning-watch", "control-assessment", "access-review", "connectivity-issue", "capability-test", "insider-inquiry", "deconfliction", "legal-review", "breach-assessment", "file-activity", "remote-session"].sort(),
  // slice 24: an evidence setup (insider with `evidence`) has the insider's twenty-seven and cybercrime-matter: twenty-eight
  evidence: [...CASE_TYPES, "alert-triage", "incident", "after-action", "action-request", "status-report", "warning-watch", "control-assessment", "access-review", "connectivity-issue", "capability-test", "insider-inquiry", "deconfliction", "legal-review", "breach-assessment", "file-activity", "remote-session", "cybercrime-matter"].sort(),
};
/** The person a new setup runs as, and the synthetic org it names (slice 17): synth/root/orgs/acme.yaml. A setup built before keeps its configuration. */
export const SYNTH_USER = "synth-person";
export const SYNTH_ORG = "acme";
/** The review loops' packages: Markdown, so outside the overlay (a Markdown file in a root must be a manifest); copied beside the root. */
export const DOCUMENTS = "documents";
/** The overlay's loop that stays on its own scripted model, whatever the setup's other loops use. */
const OWN_MODEL_LOOPS = new Set(["loops/synth-seed.yaml"]);
/** The investigation loop's assemble stage, which a setup's analyst may state an assessment's verdict, entities and window in (slice 16). */
const FACTS_STAGE = "assemble.yaml";
const FACTS_TOOL = "propose_facts";

/**
 * `layouts` is the folder of the layouts' own overlays (synth/layouts): a setup of a layout other than generic copies the overlay, then each
 * file of `<layouts>/<layout>/` over it (a stack setup's compare rules and source-health profile name the stack's sources and pivots).
 */
export interface BuildOptions { params: Partial<SynthParams>; model: "scripted" | { base_url: string; model: string; provider?: string; where?: Where }; port?: number; only?: string[]; sample?: string; overlay?: string; layouts?: string; documents?: string }
export interface Built { dir: string; config: string; setup: SynthSetup; tables: { name: string; rows: number; bytes: number }[]; files: number }

/** A stage file's one `tools: [...]` line with `tool` added at its end, checked by parsing again; the sample's own file is not edited. */
export function withTool(file: string, text: string, tool: string): string {
  const parsed = Bun.YAML.parse(text) as Record<string, unknown> | null;
  if (parsed === null || typeof parsed !== "object" || !Array.isArray(parsed.tools)) throw new Error(`${file}: the stage has no list of tools`);
  if ((parsed.tools as unknown[]).includes(tool)) return text;
  const lines = text.split("\n");
  const at = lines.findIndex((l) => /^tools:\s*\[.*\]\s*$/.test(l));
  if (at < 0) throw new Error(`${file}: the tools cannot be rewritten in place (write them on the one line "tools: [...]")`);
  const tools = [...(parsed.tools as string[]), tool];
  lines[at] = `tools: [${tools.join(", ")}]`;
  const out = lines.join("\n");
  const again = Bun.YAML.parse(out) as Record<string, unknown>;
  if (JSON.stringify({ ...again, tools: null }) !== JSON.stringify({ ...parsed, tools: null }) || JSON.stringify(again.tools) !== JSON.stringify(tools)) {
    throw new Error(`${file}: the tools cannot be rewritten in place`);
  }
  return out;
}

/**
 * What a source-health task's seed turns need of the root: the sources the profile stage of the loop source-health profiles (one sub-goal
 * each). The compare card is named by its title, never by an id counted from the pivots. Null when the root has no such loop.
 */
export function healthSeedOf(registry: ReturnType<typeof loadRegistry>, root: string): { subgoals: number } | null {
  if (!existsSync(join(root, "loops", "source-health.yaml"))) return null;
  const stage = registry.get("stage", "profile");
  const spec = (stage?.body as { profile?: ProfileSpec } | undefined)?.profile;
  if (spec === undefined) throw new SynthRefused("the loop source-health has no profile stage that says what it profiles");
  const pivots = registry.pivots().filter((p) => isProfilePivot(p, spec) && p.from === SOURCE_TYPE && p.to === SOURCE_TYPE && registry.source(p.source) !== null)
    .filter((p) => spec.sources === "all" || spec.sources.includes(p.source));
  return { subgoals: new Set(pivots.map((p) => p.source)).size };
}

/**
 * The sentence that refuses a root whose compare stage names a pivot the root does not have (a stack setup given the generic overlay's
 * rules, which name the generic catalogue's profile pivots), naming the first such rule and pivot; null when every pivot is loaded or the
 * root has no compare stage.
 */
export function compareLacking(registry: ReturnType<typeof loadRegistry>): string | null {
  const rules = (registry.get("stage", "compare")?.body as { compare?: { rules?: unknown } } | undefined)?.compare?.rules;
  if (!Array.isArray(rules)) return null;
  for (const [i, r] of rules.entries()) {
    const rule = r as { rule?: unknown; pivot?: unknown; expected_pivot?: unknown };
    for (const id of [rule.pivot, ...(rule.rule === "coverage" ? [rule.expected_pivot] : [])]) {
      if (typeof id === "string" && registry.pivot(id) === null) return `the compare stage's rule ${i + 1} names the pivot ${id}, which the root does not have`;
    }
  }
  return null;
}

function walk(dir: string, base = dir): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p, base));
    else out.push(relative(base, p).split(sep).join("/"));
  }
  return out.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** Throws naming the first entry under `dir` that is not a regular file or a folder: a root is copied from regular files only. */
function regularOnly(dir: string, what: string): void {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = lstatSync(p);
    if (st.isDirectory()) regularOnly(p, what);
    else if (!st.isFile()) throw new SynthRefused(`${what} holds ${p}, which is not a regular file; it is copied from regular files only`);
  }
}

/**
 * The configuration a command would load with no --config: the environment's, the home's, or the defaults when neither names one. A
 * configuration that is named but does not load is refused, naming it: the build could not tell the setup's folder from its folders, and a
 * check that took any folder then would let a setup be built in the data folder it was to keep away from.
 */
export function ambientConfig(opts: { env?: Record<string, string | undefined>; home?: string } = {}): Config {
  try {
    return loadConfig(opts);
  } catch (err) {
    if (err instanceof ConfigError) {
      throw new SynthRefused(`the configuration in use does not load (${err.message}); fix it, or name one that loads with RESEARCH_WORKBENCH_CONFIG, so the build can keep the setup apart from its folders`);
    }
    throw err;
  }
}

/**
 * An insider setup's seed route for a task that starts from an account and would be seeded on the HR lookup (which answers only when the account has HR events in the window, so a seed on it can
 * find nothing and stop at its plan): the account's file-activity summary, one aggregate row that always answers. Made from the task's public starting value and route alone, never a truth.
 */
export function insiderSeedRoute(t: PublicTask): PublicTask {
  return t.starting[0]?.type === "account" && t.seed_route.length === 1 && t.seed_route[0] === "account_to_hr_events" ? { ...t, seed_route: ["account_file_summary"] } : t;
}

/** Builds a self-contained synthetic setup in `dir`; `ambient` null (a test's) checks no configuration's folders. Throws SynthRefused, leaving nothing behind, when the place or the parameters are refused or the root it made does not load clean. */
export function buildSetup(dir: string, opts: BuildOptions, ambient: Config | null = ambientConfig()): Built {
  const problem = placeProblem(dir, REPO, ambient);
  if (problem !== null) throw new SynthRefused(problem);
  // slice 24: evidence needs org (PATH's rule) and insider (the workbench's: the matter's counsel is the insider overlay's seat); refused before anything is made
  if (opts.params.evidence === true && opts.params.org !== true) throw new SynthRefused("evidence needs org: the modelled sessions, artifacts and exhibits belong to the org's people (org: true)");
  if (opts.params.evidence === true && opts.params.insider !== true) throw new SynthRefused("evidence needs insider: the matter's counsel is the insider overlay's seat (insider: true)");
  // pivot v0.12.0: hardened is the stack layout's opt-in; refused with a sentence before anything is made
  const hardened = (opts.params as Record<string, unknown>).hardened;
  if (hardened !== undefined && typeof hardened !== "boolean") throw new SynthRefused(`hardened must be true or false, not ${JSON.stringify(hardened)}`);
  if (hardened === true && opts.params.layout !== "stack") throw new SynthRefused('hardened needs the stack layout (layout: "stack"); only the stack storylines are hardened');
  // pivot v0.13.0: effects is the stack layout's opt-in (slice 25); refused with a sentence before anything is made. A lake projected over 1.2 GB is PATH's refusal, relayed.
  const effects = (opts.params as Record<string, unknown>).effects;
  if (effects !== undefined && typeof effects !== "boolean") throw new SynthRefused(`effects must be true or false, not ${JSON.stringify(effects)}`);
  if (effects === true && opts.params.layout !== "stack") throw new SynthRefused('effects needs the stack layout (layout: "stack"); only the stack storylines have effects');
  if (effects === true && opts.params.org === true) throw new SynthRefused("effects does not combine with org in this slice (the change gates' seats are the effects layout's own org)");
  // pivot v0.14.0: cti is the stack layout's opt-in (CTI flow, task 6b); refused with a sentence before anything is made
  const cti = (opts.params as Record<string, unknown>).cti;
  if (cti !== undefined && typeof cti !== "boolean") throw new SynthRefused(`cti must be true or false, not ${JSON.stringify(cti)}`);
  if (cti === true && opts.params.layout !== "stack") throw new SynthRefused('cti needs the stack layout (layout: "stack"); the open-source reporting is joined to the stack storylines');
  const port = opts.port ?? SYNTH_PORT;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new SynthRefused(`the port must be a whole number from 1 to 65535, not ${port}`);
  const sample = resolve(opts.sample ?? join(REPO, "sample"));
  const overlay = resolve(opts.overlay ?? join(REPO, "synth", "root"));
  for (const need of ["context", "checks", "stages", "models/scripted.yaml", "loops/investigation.yaml", "loops/improve.yaml"]) {
    if (!existsSync(join(sample, need))) throw new SynthRefused(`${join(sample, need)}: the sample has no ${need}`);
  }
  for (const need of ["context", "checks", "stages"]) regularOnly(join(sample, need), "the sample");
  if (!existsSync(overlay) || !statSync(overlay).isDirectory()) throw new SynthRefused(`${overlay}: there is no overlay folder`);
  regularOnly(overlay, "the overlay");
  // the layout's own overlay, over the overlay; a generic setup has none, so it is built as before
  const layout = opts.params.layout ?? "generic";
  const overlays = [overlay];
  if (layout !== "generic") {
    const own = join(resolve(opts.layouts ?? join(REPO, "synth", "layouts")), layout);
    if (!existsSync(own) || !statSync(own).isDirectory()) throw new SynthRefused(`${own}: there is no overlay folder for the layout ${layout}`);
    regularOnly(own, `the overlay of the layout ${layout}`);
    overlays.push(own);
    // slice 22: an org setup copies the org overlay over the stack's, so a stack setup and the stack overlay are as they were
    if (opts.params.org === true) {
      const orgOverlay = join(resolve(opts.layouts ?? join(REPO, "synth", "layouts")), "stack-org");
      if (!existsSync(orgOverlay) || !statSync(orgOverlay).isDirectory()) throw new SynthRefused(`${orgOverlay}: there is no overlay folder for the org layout`);
      regularOnly(orgOverlay, "the overlay of the org layout");
      overlays.push(orgOverlay);
      // slice 23: an insider setup copies the insider overlay over the org's, so an org setup and the org overlay are as they were
      if (opts.params.insider === true) {
        const insiderOverlay = join(resolve(opts.layouts ?? join(REPO, "synth", "layouts")), "stack-insider");
        if (!existsSync(insiderOverlay) || !statSync(insiderOverlay).isDirectory()) throw new SynthRefused(`${insiderOverlay}: there is no overlay folder for the insider layout`);
        regularOnly(insiderOverlay, "the overlay of the insider layout");
        overlays.push(insiderOverlay);
        // slice 24: an evidence setup copies the evidence overlay over the insider's, so an insider setup and the insider overlay are as they were
        if (opts.params.evidence === true) {
          const evidenceOverlay = join(resolve(opts.layouts ?? join(REPO, "synth", "layouts")), "stack-evidence");
          if (!existsSync(evidenceOverlay) || !statSync(evidenceOverlay).isDirectory()) throw new SynthRefused(`${evidenceOverlay}: there is no overlay folder for the evidence layout`);
          regularOnly(evidenceOverlay, "the overlay of the evidence layout");
          overlays.push(evidenceOverlay);
        }
      }
    }
  }
  // slice 25: an effects setup copies the effects overlay over the stack's, so a stack setup and the stack overlay are as they were
  if (effects === true) {
    const effectsOverlay = join(resolve(opts.layouts ?? join(REPO, "synth", "layouts")), "stack-effects");
    if (!existsSync(effectsOverlay) || !statSync(effectsOverlay).isDirectory()) throw new SynthRefused(`${effectsOverlay}: there is no overlay folder for the effects layout`);
    regularOnly(effectsOverlay, "the overlay of the effects layout");
    overlays.push(effectsOverlay);
  }
  // a cti setup copies the cti overlay over the stack's (the loop versions, skills and playbooks of the reporting sources), so a setup without it is as it was
  if (cti === true) {
    const ctiOverlay = join(resolve(opts.layouts ?? join(REPO, "synth", "layouts")), "stack-cti");
    if (!existsSync(ctiOverlay) || !statSync(ctiOverlay).isDirectory()) throw new SynthRefused(`${ctiOverlay}: there is no overlay folder for the cti layout`);
    regularOnly(ctiOverlay, "the overlay of the cti layout");
    overlays.push(ctiOverlay);
  }
  const documents = resolve(opts.documents ?? join(REPO, "synth", DOCUMENTS));
  if (!existsSync(documents) || !statSync(documents).isDirectory()) throw new SynthRefused(`${documents}: there is no folder of review packages`);
  regularOnly(documents, "the review packages");
  for (const r of REVIEWS) if (!existsSync(join(documents, `${r.document}.md`))) throw new SynthRefused(`${documents}: there is no package ${r.document}.md for the loop ${r.loop}`);

  const model = opts.model === "scripted" ? { provider: "scripted", model: SYNTH_RUN } : { provider: opts.model.provider ?? "local", model: opts.model.model };
  const made = !existsSync(dir);
  let built;
  try {
    built = buildSynth(dir, opts.params, opts.only === undefined ? {} : { only: opts.only });
  } catch (err) {
    if (err instanceof PivotRefused) throw new SynthRefused(err.message);
    throw err;
  }
  try {
    const root = join(dir, "root");
    // the generic half of the sample
    cpSync(join(sample, "context"), join(root, "context"), { recursive: true });
    cpSync(join(sample, "checks"), join(root, "checks"), { recursive: true });
    mkdirSync(join(root, "stages"));
    for (const f of readdirSync(join(sample, "stages")).sort()) {
      const p = join(sample, "stages", f);
      const pointed = pointStage(p, readFileSync(p, "utf8"), model);
      writeFileSync(join(root, "stages", f), f === FACTS_STAGE ? withTool(p, pointed, FACTS_TOOL) : pointed);
    }
    mkdirSync(join(root, "loops"));
    for (const f of ["investigation.yaml", "improve.yaml"]) {
      const p = join(sample, "loops", f);
      writeFileSync(join(root, "loops", f), pointLoop(p, readFileSync(p, "utf8"), model));
    }
    mkdirSync(join(root, "models"));
    writeFileSync(join(root, "models", "scripted.yaml"), readFileSync(join(sample, "models", "scripted.yaml")));
    if (opts.model !== "scripted") {
      // the model manifest newRoot writes, made in a scratch folder of the setup's own and taken from it
      const scratch = join(dir, ".model-scratch");
      try {
        newRoot(scratch, {
          base_url: opts.model.base_url, model: opts.model.model, sample,
          ...(opts.model.provider === undefined ? {} : { provider: opts.model.provider }),
          ...(opts.model.where === undefined ? {} : { where: opts.model.where }),
        });
        writeFileSync(join(root, "models", `${model.provider}.yaml`), readFileSync(join(scratch, "models", `${model.provider}.yaml`)));
      } catch (err) {
        throw err instanceof SynthRefused ? err : new SynthRefused((err as Error).message);
      } finally {
        rmSync(scratch, { recursive: true, force: true });
      }
    }
    // this repository's overlay, over it, then the layout's own over that: their stages and loops pointed at the setup's model, but the
    // seed loop, which keeps its own
    for (const from of overlays) {
      for (const f of walk(from)) {
        mkdirSync(join(root, f, ".."), { recursive: true });
        const p = join(from, f);
        const text = readFileSync(p, "utf8");
        const stage = f.startsWith("stages/") && f.endsWith(".yaml");
        const loop = f.startsWith("loops/") && f.endsWith(".yaml") && !OWN_MODEL_LOOPS.has(f);
        writeFileSync(join(root, f), stage ? pointStage(p, text, model) : loop ? pointLoop(p, text, model) : readFileSync(p));
      }
    }
    // 0.25.0: an org setup's product schema admits the triage note's `unit`; the stack's schema, which every other setup keeps, is taken as it is and one property added
    if (opts.params.org === true) {
      const file = join(root, "context", "schemas", "product.yaml");
      const text = readFileSync(file, "utf8");
      if (!text.includes(NOTE_UNIT_AFTER)) throw new SynthRefused(`${file}: the stack's product schema has no duplicate_of to place the triage note's unit after`);
      // slice 23: an insider setup's schema also admits the compartment labels a product carries from the cards it cites (src/core/compartments.ts)
      const compartments = opts.params.insider === true ? ` ${productCompartments(opts.params.evidence === true)}` : "";
      writeFileSync(file, text.replace(NOTE_UNIT_AFTER, `${NOTE_UNIT_AFTER} ${NOTE_UNIT} ${NOTE_CATEGORY}${compartments}`));
    }
    // slice 25: an effects setup's product schema also admits the verification's label (the stack's schema, which every other setup keeps, is taken as it is and one property added)
    if (effects === true) {
      const file = join(root, "context", "schemas", "product.yaml");
      const text = readFileSync(file, "utf8");
      if (!text.includes(NOTE_VARIANT_AFTER)) throw new SynthRefused(`${file}: the stack's product schema has no duplicate_of to place the effect label after`);
      writeFileSync(file, text.replace(NOTE_VARIANT_AFTER, `${NOTE_VARIANT_AFTER} ${EFFECT_PROP}`));
    }
    // CTI flow, task 6b: a cti setup alone takes the rollup's case type, and the claims audit and judgments in its product and answer schemas (the analyst of a stack setup already states entities with propose_facts)
    if (cti === true) {
      const change = (rel: string, after: string, add: string): void => {
        const file = join(root, rel);
        const text = readFileSync(file, "utf8");
        if (!text.includes(after)) throw new SynthRefused(`${file}: there is no place for what a cti setup adds to it`);
        writeFileSync(file, text.replace(after, `${after}${add}`));
      };
      change("context/schemas/product.yaml", '"properties": {', `${AUDIT_PROPS}, `);
      change("context/schemas/assemble-output.yaml", '"properties": {', `${AUDIT_PROPS}, `);
      const types = join(root, "case-types.yaml");
      writeFileSync(types, `${readFileSync(types, "utf8").trimEnd()}\n${CTI_CASE_TYPE}`);
      // the overlay's loops are published by the threat analyst's seat, which the person does not hold: a persona signs it, recorded simulated
      const org = join(root, "orgs", "acme.yaml");
      writeFileSync(org, `${readFileSync(org, "utf8").trimEnd()}\n${CTI_GATES}`);
    }
    // slice 23: an insider setup's exercise registry, a static declared-state context file derived from PATH's exercise_registry table (the table stays the source); only the match stage reads it
    if (opts.params.insider === true) writeFileSync(join(root, "context", "exercise-registry.yaml"), exerciseRegistryFile(join(dir, "lake.sqlite")));
    // the seed script, from public tasks alone (never a ground truth): the storylines' on the loop synth-seed, and pivot v0.4.0's
    // source-health tasks, which start from nothing, on the loop source-health
    const pivots = loadRegistry([{ path: root, trusted: true, credentials: [] }]);
    const lacking = compareLacking(pivots);
    if (lacking !== null) throw new SynthRefused(lacking);
    mkdirSync(join(root, "scripts"), { recursive: true });
    const placed = new Set(built.storylines.map((s) => s.id));
    const seed = healthSeedOf(pivots, root);
    const health = seed === null ? null : { ...seed, tasks: built.tasks.filter((t) => !placed.has(t.storyline) && t.case_type !== CTI_TYPE) };
    // the review loops' packages, beside the root, and the review script made from them alone (slice 17)
    cpSync(documents, join(dir, DOCUMENTS), { recursive: true });
    const packages = REVIEWS.map((r) => ({ ...r, text: readFileSync(join(documents, `${r.document}.md`), "utf8") }));
    writeFileSync(join(root, "scripts", `${REVIEW_SCRIPT}.yaml`), reviewScript(packages, built.params));
    // a stack setup's queue (slice 18): the turns for each item are made from its public task alone, never its truth
    const triage = layout === "stack" ? queueTasks(dir) : [];
    // slice 23: in an insider setup an account's seed lookup is the person-level summary, which always answers (the HR lookup answers only for an account with HR events in the window)
    const seeded = built.tasks.filter((t) => placed.has(t.storyline)).map((t) => (opts.params.insider === true ? insiderSeedRoute(t) : t));
    for (const f of seedScriptFiles(seeded, (id) => pivots.pivot(id)?.title ?? null, (id) => pivots.pivot(id)?.to ?? null, health, triage)) writeFileSync(join(root, "scripts", f.name), f.text);

    const config = join(dir, "config.yaml");
    writeFileSync(config, ["data_dir: ./data", "roots:", "  - { path: ./root, trusted: true, credentials: [] }", `server: { port: ${port} }`, "research: { parallel: 1 }", `user: ${SYNTH_USER}`, `org: ${SYNTH_ORG}`, ...(opts.params.org === true ? ["seeker: direct"] : []), ...(opts.params.effects === true ? ["actions: { store: ./data/actions }"] : []), ""].join("\n"));
    mkdirSync(join(dir, "data"));
    // slice 25: an effects setup keeps the pristine lake in truth/ and serves a copy of it, with every response beat's rows absent, as the lake the analyst's connector reads
    if (opts.params.effects === true) materialiseWorld(dir);
    const setup: SynthSetup = {
      format: SETUP_FORMAT, params: built.params, pivot: PIVOT_VERSION, workbench: WORKBENCH_VERSION, digest: built.digest,
      storylines: built.storylines, left_out: built.left_out, model: opts.model === "scripted" ? "scripted" : model,
    };
    writeFileSync(join(dir, SETUP_FILE), `${canonical(setup as unknown as Json)}\n`);

    check(dir, config, opts.model === "scripted", opts.params.effects === true ? "effects" : opts.params.evidence === true ? "evidence" : opts.params.insider === true ? "insider" : opts.params.org === true ? "org" : layout === "stack" ? "stack" : "generic", cti === true);
    return { dir, config, setup, tables: built.tables, files: walk(root).length };
  } catch (err) {
    if (made) rmSync(dir, { recursive: true, force: true });
    else for (const n of readdirSync(dir)) rmSync(join(dir, n), { recursive: true, force: true });
    throw err instanceof SynthRefused ? err : new SynthRefused(`the setup was not built: ${(err as Error).message}`);
  }
}

/** The case type of the rollup tasks (PATH v0.14.0's truths), what a cti setup's case types gain, and the two product fields the truths score (src/core/envelope.ts holds them to their shape). */
export const CTI_TYPE = "cti-rollup";
const CTI_CASE_TYPE = `  - id: ${CTI_TYPE}\n    title: CTI rollup\n    about: "What the open-source reporting holds about an operator, a vulnerability, a nation or a window, and how sure we are"\n`;
const CTI_GATES = ["cti-lite-2", "cti-rollup-6", "cti-lite-3", "cti-rollup-7", "cti-lite-4", "cti-rollup-8", "cti-lite-5", "cti-rollup-9", "cti-lite-6", "cti-rollup-10"].map((loop) => `  - { id: ${loop}-publish, loop: ${loop}, stage: publish, signers: { seats: [threat-analyst] } }\n`).join("");
const AUDIT_PROPS = `"claims": {"type": "array", "maxItems": ${CLAIMS_MAX}, "description": "your audit of the claims you rely on, each claim id once; only when the question asks for one", "items": {"type": "object", "additionalProperties": false, "required": ["claim_id", "verdict"], "properties": {"claim_id": {"type": "string", "minLength": 1, "maxLength": 64}, "verdict": {"type": "string", "enum": ${JSON.stringify([...CLAIM_VERDICTS])}}}}}, "judgments": {"type": "array", "maxItems": ${JUDGMENT_LIMITS.items}, "description": "a likelihood term for each topic the question names, each once and spelt as the question spells it", "items": {"type": "object", "additionalProperties": false, "required": ["topic", "likelihood"], "properties": {"topic": {"type": "string", "minLength": 1, "maxLength": 64}, "likelihood": {"type": "string", "enum": ${JSON.stringify([...LIKELIHOOD_TERMS])}}}}}`;
/** Where the triage note's `unit` goes in the stack's product schema, and the property (0.25.0, org setups only). */
const NOTE_UNIT_AFTER = '"duplicate_of": {"type": "string", "minLength": 1},';
/** Slice 23: the three labels an insider setup's assessment may state (PATH's closed lists, which src/core/envelope.ts keeps equal). */
const PRODUCT_LABELS = `"inquiry": {"type": "string", "enum": ${JSON.stringify([...INQUIRIES])}}, "deconfliction": {"type": "string", "enum": ${JSON.stringify([...DECONFLICTIONS])}}, "notify": {"type": "string", "enum": ${JSON.stringify([...NOTIFY_OUTCOMES])}},`;
/** The labels an insider setup (slice 23) admits are the three it had; an evidence setup (slice 24) also admits `exhibit`, so a setup built without `--evidence` keeps its schema byte for byte. */
const INSIDER_COMPARTMENTS: readonly string[] = COMPARTMENTS.filter((c) => c !== "exhibit");
/** Slice 24: an evidence setup's assessment also states a timeline and the exhibits it examined, and a referral decision its label (src/core/envelope.ts). */
const MATTER_PROPS = `"timeline": {"type": "array", "maxItems": 64, "items": {"type": "object", "additionalProperties": false, "required": ["key", "at"], "properties": {"key": {"type": "string", "minLength": 1, "maxLength": 200}, "at": {"type": "string"}}}}, "exhibits": {"type": "array", "minItems": 1, "maxItems": 16, "items": {"type": "string", "pattern": "^EX-[0-9]{4}$"}}, "referral": {"type": "string", "enum": ${JSON.stringify([...REFERRALS])}},`;
const productCompartments = (evidence: boolean): string => `${PRODUCT_LABELS}${evidence ? ` ${MATTER_PROPS}` : ""} "compartments": {"type": "array", "maxItems": 4, "uniqueItems": true, "items": {"type": "string", "enum": ${JSON.stringify(evidence ? [...COMPARTMENTS] : [...INSIDER_COMPARTMENTS])}}},`;
/** Slice 22\'s connectivity assessment states a `category`; its first release left the property out of an org setup\'s schema, so such a product failed the schema check (found in slice 23). */
const NOTE_VARIANT_AFTER = NOTE_UNIT_AFTER;
const EFFECT_PROP = `"effect": {"type": "string", "enum": ${JSON.stringify([...EFFECT_LABELS])}},`;
const NOTE_CATEGORY = `"category": {"type": "string", "enum": ${JSON.stringify([...CATEGORIES])}},`;
const NOTE_UNIT = '"unit": {"type": "string", "pattern": "^[a-z0-9][a-z0-9-]{0,31}$"},';

/** The root loads clean, has its layout's case types (eleven; a stack setup's fifteen), and composes with no problem but, scripted, the ones that name the missing script. */
function check(dir: string, configFile: string, scripted: boolean, layout: "generic" | "stack" | "effects" | "org" | "insider" | "evidence", cti: boolean): void {
  const problems: string[] = [];
  const registry = loadRegistry([{ path: join(dir, "root"), trusted: true, credentials: [] }]);
  problems.push(...registry.problems.map((p) => `${p.path}: ${p.error}`));
  const types = loadCaseTypes(registry);
  problems.push(...types.problems);
  const ids = types.types.map((t) => t.id);
  const wanted = cti ? [...CASE_TYPES_OF[layout], CTI_TYPE].sort() : CASE_TYPES_OF[layout];
  if (ids.join(",") !== wanted.join(",")) problems.push(`the case types are ${ids.join(", ") || "none"}, not ${wanted.join(", ")}${wanted.filter((t) => !ids.includes(t)).map((t) => `; the case type ${t} is missing`).join("")}`);
  if (problems.length === 0) {
    // the setup's own configuration, read with nothing of the person's: no environment, the setup's folder as the home
    const config = loadConfig({ path: configFile, env: {}, home: dir });
    const wb = Workbench.open(config.data_dir, { synthetic: config.synthetic, store: config.cases.store, max_case_bytes: config.cases.max_bytes, memory: config.memory.store });
    try {
      const composed = compose(config, wb);
      composed.close();
      problems.push(...composed.problems.filter((p) => !(scripted && p.includes(SYNTH_RUN))));
    } finally {
      wb.close();
    }
  }
  if (problems.length > 0) throw new SynthRefused(`the setup does not load clean: ${problems.join("; ")}`, problems);
}
