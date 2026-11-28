// The checks of an improve request made before anything is written (code review, 2026-11-28): each probe child's share of the budget against the
// configured floors, and what Compose and the Judge would read against the prompt budget.
import { expect, test } from "bun:test";
import { loadConfig } from "../../src/modules/config";
import { JUDGE_PART_CHARS } from "../../src/pipeline/improve/judge";
import { PROBE_DIGEST_CHARS, PROBE_OUTPUT_CHARS, promptEstimate, requestProblem } from "../../src/pipeline/improve/request";

const cfg = loadConfig({ path: undefined, env: {}, home: "/h", repoRoot: "/repo" }).improve;

test("a request whose children each get at least the floors, and whose prompts fit, is taken", () => {
  expect(requestProblem(cfg, { tasks: 2, candidates: 1, repeats: 1 })).toBeNull();
  expect(requestProblem(cfg, { tasks: 1, candidates: 2, repeats: 2 })).toBeNull();
});

test("a split below improve.min_child_tokens is refused, naming the children, the share, the floor and the budget that would cover them", () => {
  // the default budget covers the defaults (12 children at 200000 each); a budget half that does not
  expect(requestProblem(cfg, { tasks: 3, candidates: 3, repeats: 1 })).toBeNull();
  const half = { ...cfg, probe_tokens: 1200000 };
  expect(requestProblem(half, { tasks: 3, candidates: 3, repeats: 1 })).toBe(
    "each of the 12 probe children (4 versions × 3 tasks × 1 repeat) would have 100000 tokens, below improve.min_child_tokens (200000): raise improve.probe_tokens to at least 2400000, or ask for fewer tasks, candidates or repeats",
  );
  expect(requestProblem({ ...half, min_child_tokens: 100000 }, { tasks: 3, candidates: 3, repeats: 1 })).toBeNull();
});

test("a split below improve.min_child_lookups is refused the same way", () => {
  expect(requestProblem({ ...cfg, probe_tokens: 100000000, probe_lookups: 40 }, { tasks: 3, candidates: 3, repeats: 1 })).toBe(
    "each of the 12 probe children (4 versions × 3 tasks × 1 repeat) would have 3 lookups, below improve.min_child_lookups (5): raise improve.probe_lookups to at least 60, or ask for fewer tasks, candidates or repeats",
  );
});

test("Compose reads repeat 1 in full and later repeats in brief; the Judge a capped part per probe", () => {
  expect(promptEstimate({ tasks: 3, candidates: 3, repeats: 1 })).toEqual({ children: 12, compose: 12 * PROBE_OUTPUT_CHARS, judge: 12 * JUDGE_PART_CHARS });
  expect(promptEstimate({ tasks: 2, candidates: 1, repeats: 3 })).toEqual({ children: 12, compose: 4 * (PROBE_OUTPUT_CHARS + 2 * PROBE_DIGEST_CHARS), judge: 12 * JUDGE_PART_CHARS });
});

test("a request whose prompts would pass improve.max_prompt_chars is refused, naming the estimates and the budget", () => {
  const roomy = { ...cfg, probe_tokens: 1000000000, probe_lookups: 100000 };
  const e = promptEstimate({ tasks: 8, candidates: 4, repeats: 5 });
  expect(requestProblem(roomy, { tasks: 8, candidates: 4, repeats: 5 })).toBe(
    `the 200 probe children (5 versions × 8 tasks × 5 repeats) would give Compose about ${e.compose} characters to read and the Judge about ${e.judge}, more than improve.max_prompt_chars (160000): ask for fewer tasks, candidates or repeats, or raise improve.max_prompt_chars if the stages' models hold more`,
  );
  expect(requestProblem({ ...roomy, max_prompt_chars: e.judge }, { tasks: 8, candidates: 4, repeats: 5 })).toBeNull();
});
