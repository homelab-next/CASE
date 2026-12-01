// The criterion stage (slice 21): a script stage that tests the controls a loop declares, in code, over the accepted profile steps' stored results, and writes
// one card of items (`measured`, each with its `control`). What it reads is recorded first in one canonical-JSON inputs blob the card names (the controls file by
// its hash, the baseline, the register snapshot the run was bound to, the window and each result); verify and a replay run the same code over the same recorded
// blobs and get the same card. A deviation an active exception of the bound snapshot covers is marked `waived`, its verdict untouched. The stage asks no model,
// passes no gate, and never reads the live register: only the snapshot its run was bound to.
import type { Json } from "../../core/canonical";
import { canonical, parseJson } from "../../core/canonical";
import { COMPARE_COLUMNS, itemRow } from "../../core/compare";
import type { BaselineInput, CompareResult } from "../../core/compare";
import { baselineProblem, controlsProblem, criterionRows } from "../../core/criterion";
import type { ClaimInput, ControlDecl, CriterionInputs } from "../../core/criterion";
import { sha256Hex } from "../../core/hash";
import type { Snapshot } from "../../core/register";
import type { Actor, Card, Marking } from "../../core/types";
import { unionCompartments, withCompartments } from "../../core/compartments";
import { strictest } from "../../core/types";
import type { StageEnd, StageEnv } from "../engine";
import { acceptedResults, compareRowsOf } from "./compare";
import { titleOf } from "./agent";

const ENGINE: Actor = { kind: "system", id: "engine" };
export const CRITERION_CARD_TITLE = "Controls tested in code";
/** The criterion card's columns: compare's, then the control and, for a waived deviation, the entry and its expiry. */
export const CRITERION_COLUMNS = [...COMPARE_COLUMNS, "control", "waived_entry", "waived_expiry"] as const;

export async function criterionRunner(env: StageEnv): Promise<StageEnd> {
  const { session, deps, stage } = env;
  const title = titleOf(env);
  const spec = stage.criterion;
  if (spec === undefined) return { kind: "stalled", reason: `${title}: the stage does not say which controls it tests` };
  const state = session.state;
  const plan = state.plan;
  if (plan.current === null || plan.status !== "accepted") return { kind: "stalled", reason: `${title}: there is no accepted plan` };
  const { from, to } = plan.current.window;
  if (from === null || to === null) return { kind: "stalled", reason: `${title}: the plan's window is open; the criterion needs both ends` };
  // the controls file the run's lock names, read from the components the run bound; its bytes are kept in the case under their hash
  const file = deps.components?.get(stage.id, "controls", spec.controls) ?? null;
  if (file === null) return { kind: "stalled", reason: `${title}: the controls "${spec.controls}" are not among the components this run bound` };
  // a YAML manifest has no text (only a Markdown one does): its bytes are the ones the loop's lock put in the content store under its hash
  const bytes = file.text !== null ? new TextEncoder().encode(file.text) : deps.content?.has(file.hash) === true ? deps.content.get(file.hash) : null;
  if (bytes === null) return { kind: "stalled", reason: `${title}: the controls "${spec.controls}" have no text` };
  if (sha256Hex(bytes) !== file.hash) return { kind: "stalled", reason: `${title}: the controls "${spec.controls}" are not the bytes the run locked` };
  const bad = controlsProblem(file.body, null);
  if (bad !== null) return { kind: "stalled", reason: `${title}: ${bad}` };
  const controls = (file.body.controls as unknown as ControlDecl[]).map((c) => ({ id: c.id, title: c.title, owner_seat: c.owner_seat, severity: c.severity, test: { ...c.test } }));
  let baseline: BaselineInput | null = null;
  if (spec.baseline !== undefined) {
    const b = deps.components?.get(stage.id, "baseline", spec.baseline) ?? null;
    if (b === null) return { kind: "stalled", reason: `${title}: the baseline "${spec.baseline}" is not among the components this run bound` };
    const badBaseline = baselineProblem(b.body);
    if (badBaseline !== null) return { kind: "stalled", reason: `${title}: ${badBaseline}` };
    baseline = { id: b.id, hash: b.hash, declared: (b.body.declared as { kind: string; members: string[] }[]).map((d) => ({ kind: d.kind, members: [...d.members] })) };
  }
  // the register version this run was bound to, read from the case's own blob; never the live store
  let register: CriterionInputs["register"] = null;
  const bound = state.registers?.bound ?? null;
  if (bound !== null) {
    const parsed = parseJson(session.blobs.text(bound.blob.blob));
    if (parsed === null || typeof parsed.value !== "object" || parsed.value === null) return { kind: "stalled", reason: `${title}: the register snapshot this run was bound to cannot be read` };
    register = { version: bound.version, snapshot: parsed.value as unknown as Snapshot };
  }
  // the closure variant: the item a claim named, from the firing and the snapshot (never a model's or the live store's)
  let claims: ClaimInput[] | undefined;
  if (spec.closure === true) {
    const f = state.trigger?.fired?.register;
    if (f === undefined || f.reason !== "claim") return { kind: "stalled", reason: `${title}: this case was not fired by a claim, so it has no item to re-test` };
    if (register === null) return { kind: "stalled", reason: `${title}: this loop reads no poam register, so the item the claim names cannot be read` };
    const entry = register.snapshot.entries.find((e) => e.register === "poam" && e.key === f.key && e.op !== "close");
    if (entry === undefined) return { kind: "stalled", reason: `${title}: ${f.key} is not an open item of the poam register this run was bound to` };
    const same = entry.body.subject.control === f.subject.control && canonical([...entry.body.subject.entities].sort() as unknown as Json) === canonical([...f.subject.entities].sort() as unknown as Json);
    if (!same) return { kind: "stalled", reason: `${title}: the item ${entry.id} is about another subject than the claim` };
    claims = [{ key: f.key, entry: entry.id, control: entry.body.subject.control, entities: [...entry.body.subject.entities] }];
  }
  const named = new Set(controls.flatMap((c) => (c.test.rule === "coverage" ? [c.test.pivot, c.test.expected_pivot] : [c.test.pivot])));
  const found = acceptedResults(session, deps, named);
  if (found === null) return { kind: "stalled", reason: `${title}: there is no accepted plan` };
  const results: CompareResult[] = found.results;
  const inputs: CriterionInputs = { format: 1, controls: { id: file.id, hash: file.hash, controls }, baseline, register, window: { from, to }, results, ...(claims === undefined ? {} : { claims }) };
  const ref = session.blobs.put(canonical(inputs as unknown as Json));
  session.blobs.put(bytes);
  const recorded = JSON.parse(session.blobs.text(ref.blob)) as CriterionInputs;
  let made: ReturnType<typeof criterionRows>;
  try {
    made = criterionRows(recorded, compareRowsOf(session, deps.registry));
  } catch (err) {
    return { kind: "stalled", reason: `${title}: ${(err instanceof Error ? err.message : String(err)).split("\n")[0]}` };
  }
  const marking: Marking = strictest(...found.read.map((c) => c.marking));
  const count = (v: string): number => made.items.filter((i) => i.verdict === v).length;
  const written = session.commit((s, ids) => {
    if (s.run.id !== state.run.id || s.run.status === "finished") return [];
    const card: Card = {
      id: ids.next("card"), title: CRITERION_CARD_TITLE,
      body: claims !== undefined
        ? `${count("conform")} verified closed, ${count("deviate")} false closures, ${count("unknown")} unknown. Re-tested over ${from} to ${to}, from ${results.length} profile results; register version ${register!.version.slice(0, 12)}.`
        : `${count("deviate")} deviate (${made.waived} waived), ${count("unknown")} unknown, ${count("conform")} conform. ${made.coverage.checked} of ${made.coverage.in_scope} controls measured over ${from} to ${to}, from ${results.length} profile results; register ${register === null ? "not read" : `version ${register.version.slice(0, 12)}`}.`,
      kind: "result", made_by: "system", query: null, columns: [...CRITERION_COLUMNS], column_types: CRITERION_COLUMNS.map(() => null),
      rows: made.items.map((i) => [...itemRow(i), i.control, i.waived?.entry ?? null, i.waived?.expiry ?? null]), row_count: made.items.length, coverage: null, empty: null, marking, ...withCompartments(unionCompartments(...found.read.map((c) => c.compartments))),
      source: null, step: null, subgoal: null, why: `the controls ${file.id} tested over the accepted steps of ${plan.current!.id}`, event_time: null, quality_notes: [],
      derived: { by: "criterion", inputs: ref, from: [...new Set(found.read.map((c) => c.id))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)) },
    };
    return [{ type: "card.created", actor: ENGINE, run: s.run.id, stage: stage.id, payload: { card } }];
  });
  if (written.length === 0) return { kind: "stopped" };
  return { kind: "finished", outcome: "pass", draft_hash: null, output: { items: made.items, coverage: made.coverage, waived: made.waived } as unknown as Json, reason: null };
}
