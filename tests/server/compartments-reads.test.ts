// Slice 23, Task 3 (step 3, ruling R3 and the owner's Q5): compartments are LABELS. Nothing refuses a read because of one: every read route answers a labelled case exactly as it answers an
// unlabelled copy, whoever asks (every view), and no refusal text or status of the server mentions a compartment. Who may see what is a future layer's (401 and 403 are its own): docs/compartments.md.
import { afterEach, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Actor } from "../../src/core/types";
import { SAMPLE_START, SAMPLE_WINDOW } from "../../scripts/make-sample-data";
import { served } from "../helpers/served";
import type { Served } from "../helpers/served";

let s: Served | undefined;
afterEach(async () => { await s?.close(); s = undefined; });

const human: Actor = { kind: "human", id: "analyst" };
const INPUT = { title: "Sample", asked: "Who is behind the traffic to 198.51.100.77?", why: "test", starting: [SAMPLE_START], window: SAMPLE_WINDOW, objective: "sample-objective", marking: "TLP:GREEN" as const };
const READS = (id: string): string[] => ["", "/models", "/agent", "/entries", "/gate", "/custody", "/links", "/memory", "/preview"].map((p) => `/api/cases/${id}${p}`);
/** A body with the parts that differ between two cases (their ids, hashes and times) and the labels themselves taken out. */
const plain = (text: string, ids: string[]): string => {
  let t = text;
  for (const id of ids) t = t.split(id).join("CASE-X");
  return t.replace(/[0-9a-f]{64}/g, "H").replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g, "T").replace(/,?"compartments":\[[^\]]*\]/g, "");
};

for (const role of ["analyst", "requester", "leader"] as const) {
  test(`${role}: every read route answers a labelled case as it answers an unlabelled copy (status and body)`, async () => {
    s = await served({ role });
    const labelled = s.wb.createCase({ ...INPUT, compartments: ["insider", "privileged-legal"] }, human, { default_loop: s.config.loops.default }).id;
    const copy = s.wb.createCase(INPUT, human, { default_loop: s.config.loops.default }).id;
    expect(s.wb.listCases().find((c) => c.id === labelled)).toBeDefined();
    const a = READS(labelled);
    const b = READS(copy);
    for (let i = 0; i < a.length; i++) {
      const [x, y] = [await s.get(a[i]!), await s.get(b[i]!)];
      expect(x.status, `${role} ${a[i]}`).toBe(y.status);
      if (role === "analyst") expect([401, 403]).not.toContain(x.status);
      if (x.headers.get("content-type")?.includes("json") ?? false) expect(plain(await x.text(), [labelled]), `${role} ${a[i]}`).toBe(plain(await y.text(), [copy]));
    }
    // the case list shows both, whoever asks
    const one = await s.get("/api/cases");
    const two = await s.get("/api/cases");
    expect(one.status).toBe(two.status);
    if (one.status === 200) {
      const text = await one.text();
      expect(text).toContain(labelled);
      expect(text).toContain(copy);
    }
  });
}

test("the server's code never refuses on a label: no 401 or 403 or refusal text names a compartment, and the guard, the app and the hub know none", () => {
  const dir = join(import.meta.dir, "..", "..", "src", "server");
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".ts"))) {
    const text = readFileSync(join(dir, f), "utf8");
    for (const line of text.split("\n")) {
      if (/compartment/i.test(line)) expect(line, `${f}: ${line}`).not.toMatch(/\b(401|403)\b|forbidden|unauthori[sz]ed|refused\(/i);
    }
    if (["app.ts", "guard.ts", "hub.ts", "commands.ts"].includes(f)) expect(text, f).not.toMatch(/compartment/i);
  }
});
