// A publication that failed validation (or is not yet validated, in a loop with a validate stage) holds its handoffs and triggers: nothing is made until the verdict is ok or a person resumes past the failure.
import { afterEach, expect, test } from "bun:test";
import { appendFileSync, cpSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { compose } from "../../src/cli/compose";
import type { CaseSession } from "../../src/core/session";
import { validationLines, verifyCase, verifyValidation } from "../../src/core/verify";
import type { Entry } from "../../src/core/types";
import { Workbench } from "../../src/core/workbench";
import { fireHandoffs } from "../../src/pipeline/fire";
import { CaseHub } from "../../src/server/hub";
import { linksView } from "../../src/server/links";
import { human, liteRig, ofType } from "../helpers/lite-rig";
import { rewrite } from "../helpers/signed-case";

const HANDOFF = "handoffs:\n  - { id: onward, edge: spawn, loop: investigation, inputs: { question: case.question, observables: case.observables, window: case.window }, on_product: { kind: assessment } }\n";
let rig: ReturnType<typeof liteRig>;
afterEach(() => { rig.close(); });

async function published(tamper: boolean) {
  rig = liteRig({ loop: HANDOFF });
  const r = await rig.toPublishGate();
  r.engine.approve({ actor: human });
  if (tamper) appendFileSync(join(r.s.dir, "published", "1", "product.md"), "changed\n");
  const fire = () => fireHandoffs(rig.wb, rig.composed.deps, r.s.id);
  return { ...r, fire };
}
const made = (s: CaseSession) => ofType(s, "handoff.made");
const verdict = (s: CaseSession): Entry => s.entries().find((e) => e.type === "publish.validated")!;

test("between the publication and the verdict nothing fires; after ok it fires once, unmarked", async () => {
  const { s, engine, fire } = await published(false);
  const before = fire();
  expect(before.made).toEqual([]);
  expect(before.held).toEqual(["publication 1 held: awaiting validation"]);
  expect(rig.wb.listCases()).toHaveLength(1);
  await engine.advance();
  expect(fire().made).toHaveLength(1);
  expect(fire().made).toEqual([]);
  expect(Object.hasOwn(made(s)[0]!.payload, "failed_validation")).toBe(false);
  expect(verifyValidation(s.dir)).toEqual({ ok: true, checked: true, problems: [] });
});

test("a failed validation holds the handoff, visibly; a person's resume releases it, once, marked, through a restart", async () => {
  const { s, engine, fire } = await published(true);
  expect(await engine.advance()).toMatchObject({ status: "paused" });
  expect(fire()).toMatchObject({ made: [], held: ["publication 1 held: failed validation"] });
  const hub = new CaseHub(rig.wb, rig.composed.deps, (e) => { throw e; });
  await hub.completeHandoffs();
  expect(rig.wb.listCases()).toHaveLength(1);
  expect(linksView(hub, s.id, rig.composed.deps, "analyst", new Date().toISOString()).held).toEqual(["publication 1 held: failed validation"]);
  expect(validationLines(verifyValidation(s.dir)).join("\n")).toContain("held: failed validation");
  expect(await engine.resume(human)).toMatchObject({ status: "finished", outcome: "published" });
  expect(fire().made).toHaveLength(1);
  expect(fire().made).toEqual([]);
  const mark = { publication: 1, entry: verdict(s).seq, resumed_by: "analyst" };
  expect(made(s).map((e) => (e.payload as { failed_validation?: unknown }).failed_validation)).toEqual([mark]);
  const child = rig.wb.session("CASE-2");
  expect((child.state.handoffs!.received as { failed_validation?: unknown }).failed_validation).toEqual(mark);
  expect(linksView(hub, s.id, rig.composed.deps, "analyst", new Date().toISOString()).held).toBeUndefined();
  // the published folder was changed by hand, so only the chain is asked of verifyCase
  expect(verifyCase(s.dir).firstBad).toBeNull();
  expect(verifyValidation(s.dir)).toMatchObject({ ok: true, problems: [] });
  // restart: another workbench over the same folder makes nothing more
  await hub.idle();
  rig.composed.close();
  rig.wb.close();
  const wb = Workbench.open(join(rig.dir, "wb"), { onError: () => {} });
  const composed = compose(rig.config, wb);
  try {
    expect(fireHandoffs(wb, composed.deps, s.id).made).toEqual([]);
    expect(wb.listCases()).toHaveLength(2);
  } finally {
    composed.close();
    wb.close();
  }
});

test("a person who stops instead of resuming: the handoff is never made", async () => {
  const { s, engine, fire } = await published(true);
  await engine.advance();
  engine.stop(human, "not good enough");
  expect(s.state.run.status).toBe("finished");
  expect(fire().made).toEqual([]);
  expect(rig.wb.listCases()).toHaveLength(1);
});

test("verify flags a handoff made while its publication was held, and a mark dropped or invented", async () => {
  const { s, engine, fire } = await published(true);
  await engine.advance();
  await engine.resume(human);
  fire();
  const copy = (name: string, edit: (es: Entry[]) => Entry[]): string => {
    const d = join(rig.dir, name);
    cpSync(s.dir, d, { recursive: true });
    rewrite(d, edit);
    expect(verifyCase(d).firstBad).toBeNull();
    return verifyValidation(d).problems.join("\n");
  };
  const isMade = (e: Entry): boolean => e.type === "handoff.made";
  // the handoff moved to before the person's resume: made while held
  const early = copy("early", (es) => { const m = es.find(isMade)!; const rest = es.filter((e) => !isMade(e)); const at = rest.findIndex((e) => e.type === "publish.validated"); return [...rest.slice(0, at + 1), { ...m, ts: rest[at]!.ts }, ...rest.slice(at + 1)]; });
  expect(early).toContain("was made while publication 1 was held: failed validation");
  const dropped = copy("dropped", (es) => es.map((e) => { if (!isMade(e)) return e; const { failed_validation: _gone, ...p } = e.payload as unknown as Record<string, unknown>; return { ...e, payload: p } as unknown as Entry; }));
  expect(dropped).toContain("does not carry the mark");
});
