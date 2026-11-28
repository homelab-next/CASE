// The checks of an improve request made before anything is written (the command line's start and the server's create): each probe child's share
// of the run's budget against the configured floors, and what Compose and the Judge would be given to read against the prompt budget. A request
// either check refuses is refused with a sentence naming the numbers; a probe paid for is never wasted on a Compose that cannot read them all.
import type { Config } from "../../modules/config";
import { JUDGE_PART_CHARS } from "./judge";
import { probeBudgets } from "./probe";

/** About how many characters one probe output shown in full gives Compose: its summary, findings, narrative sections, stats and contrast. */
export const PROBE_OUTPUT_CHARS = 6000;
/** About how many characters one later repeat's digest gives Compose: its outcome, lookups, findings and questions, and its contrast. */
export const PROBE_DIGEST_CHARS = 1500;

export interface RequestCounts { tasks: number; candidates: number; repeats: number }

const n = (k: number, one: string, many: string): string => `${k} ${k === 1 ? one : many}`;
const shape = (r: RequestCounts): string => `${n(r.candidates + 1, "version", "versions")} × ${n(r.tasks, "task", "tasks")} × ${n(r.repeats, "repeat", "repeats")}`;

/**
 * The probe children a request plans (the base and each candidate, on each task, each repeat) and about how many characters of their outputs
 * Compose (repeat 1 in full, each later repeat in brief) and the Judge (a capped part per probe) would read. An estimate: a candidate Propose drops
 * makes fewer.
 */
export function promptEstimate(r: RequestCounts): { children: number; compose: number; judge: number } {
  const pairs = (r.candidates + 1) * r.tasks;
  return { children: pairs * r.repeats, compose: pairs * (PROBE_OUTPUT_CHARS + (r.repeats - 1) * PROBE_DIGEST_CHARS), judge: pairs * r.repeats * JUDGE_PART_CHARS };
}

/** Why the configuration's improve block does not take this request, in a sentence naming the numbers; null when it does. */
export function requestProblem(config: Config["improve"], r: RequestCounts): string | null {
  const e = promptEstimate(r);
  const budgets = probeBudgets(config, e.children);
  if (typeof budgets === "string") return budgets;
  const fewer = "or ask for fewer tasks, candidates or repeats";
  if (budgets.tokens < config.min_child_tokens) {
    return `each of the ${e.children} probe children (${shape(r)}) would have ${budgets.tokens} tokens, below improve.min_child_tokens (${config.min_child_tokens}): raise improve.probe_tokens to at least ${e.children * config.min_child_tokens}, ${fewer}`;
  }
  if (budgets.lookups < config.min_child_lookups) {
    return `each of the ${e.children} probe children (${shape(r)}) would have ${budgets.lookups} lookups, below improve.min_child_lookups (${config.min_child_lookups}): raise improve.probe_lookups to at least ${e.children * config.min_child_lookups}, ${fewer}`;
  }
  if (Math.max(e.compose, e.judge) > config.max_prompt_chars) {
    return `the ${e.children} probe children (${shape(r)}) would give Compose about ${e.compose} characters to read and the Judge about ${e.judge}, more than improve.max_prompt_chars (${config.max_prompt_chars}): ask for fewer tasks, candidates or repeats, or raise improve.max_prompt_chars if the stages' models hold more`;
  }
  return null;
}
