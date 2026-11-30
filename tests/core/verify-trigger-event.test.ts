// Slice 20: an event trigger's occurrence is the item's key (never an instant), so verify checks its firing's time against nothing before the occurrence; the rest of its
// checks hold. A forged time (not the entry's own) is still named. Synthetic only.
import { expect, test } from "bun:test";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verifyTriggers } from "../../src/core/verify";
import type { Entry } from "../../src/core/types";
import { Workbench } from "../../src/core/workbench";
import { fireTriggers } from "../../src/pipeline/triggers";
import type { EventSource, TriggerRef } from "../../src/pipeline/triggers";
import { readEntries, rewrite } from "../helpers/signed-case";

const START = "2026-11-30T00:00:00.000Z";
const source: EventSource = {
  due: (subject) => (subject === "alert.item" ? [{ key: "q-20261201-0001", at: "2026-12-01T05:00:00.000Z", title: "t", question: "Is the group q-20261201-0001 hostile?", observables: [], window: { from: "2026-11-30T23:00:00.000Z", to: "2026-12-01T05:00:00.000Z" } }] : []),
};
const refs: TriggerRef[] = [{ loop: "intake-triage", decl: { id: "new-item", event: "alert.item", overlap: "allow" } }];

test("an honest event firing verifies, and a time that is not the entry's own is still named", () => {
  const root = mkdtempSync(join(tmpdir(), "verify-trigger-event-"));
  const lie = mkdtempSync(join(tmpdir(), "verify-trigger-event-lie-"));
  try {
    const wb = Workbench.open(join(root, "wb"), { synthetic: true, sim_clock: { start: START }, now: () => "2026-12-01T05:00:00.000Z", onError: () => {} });
    try {
      fireTriggers(wb, refs, { now: "2026-12-01T05:00:00.000Z", since: START, cap: 16, source, mode: "sim" });
    } finally {
      wb.close();
    }
    const cases = join(root, "wb", "cases");
    const dir = join(cases, "CASE-1");
    const sim = { synthetic: true, orgHashes: new Set<string>() };
    expect(readEntries(dir).find((e) => e.type === "trigger.fired")!.payload).toMatchObject({ kind: "event", occurrence: "q-20261201-0001" });
    expect(verifyTriggers(dir, cases, sim)).toMatchObject({ ok: true, problems: [] });
    cpSync(root, lie, { recursive: true });
    rewrite(join(lie, "wb", "cases", "CASE-1"), (xs: Entry[]) => { (xs.find((e) => e.type === "trigger.fired")!.payload as unknown as { at: string }).at = "2026-12-01T06:00:00.000Z"; return xs; });
    expect(verifyTriggers(join(lie, "wb", "cases", "CASE-1"), join(lie, "wb", "cases"), sim).problems.join("\n")).toContain("is not the entry's own time");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(lie, { recursive: true, force: true });
  }
});
