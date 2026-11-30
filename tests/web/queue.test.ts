// Slice 18, Task 8: the queue view (#/queue): the triage cases as a table with status, and once published the disposition, the route and the seats it
// reaches; filters by status and disposition; a row opens its case; the summary once answers are set. Nothing of a disposition before publication.
import { afterEach, expect, test } from "bun:test";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import type { AnswerPart } from "../../src/core/parts";
import type { CaseSession } from "../../src/core/session";
import type { Disposition, Route } from "../../src/core/triage";
import type { Actor, Product } from "../../src/core/types";
import { setKnownAnswer } from "../../src/pipeline/improve/answers";
import { page } from "../helpers/dom";
import type { Page } from "../helpers/dom";

let p: Page;
afterEach(async () => { await p.close(); });

const human: Actor = { kind: "human", id: "analyst" };
const agent: Actor = { kind: "agent", id: "analyst", stage: "assemble-triage", profile: "intake-triage", model: "m", effort: null, where: "machine" };
let n = 0;
function triageCase(): CaseSession {
  n++;
  const id = p.s.wb.createCase({
    title: `[synthetic] Alerts on ws-${n}: a rule`, asked: `Is the alert group q-20260301-${String(n).padStart(4, "0")} on ws-${n} (1 alerts: a rule) malicious, and what should happen next?`, why: "synthetic task, seed 1",
    starting: [{ type: "alert", value: `17000000${n}0.00000${n}` }], window: { from: "2026-03-01T00:00:00.000Z", to: "2026-03-02T00:00:00.000Z" }, objective: null, marking: "TLP:GREEN",
  }, human, { loop: "intake-triage" }).id;
  return p.s.app.hub.read(id);
}
function publish(x: CaseSession, disposition: Disposition, route: Route, seats: string[]): void {
  const product = {
    objective: "o", question: "q", marking: "TLP:GREEN", summary: "s", key_findings: [{ id: "f1", statement: "x", likelihood: "likely", confidence: "low", confidence_basis: "b", cites: [], assumptions: [], reasoning: "r" }],
    gaps_and_limits: "g", alternatives: "a", assessment: "x", sources: [], assumptions: [], change: "first judgment", kind: "triage-note", variant: "alert", disposition, route, route_seats: seats,
    alerts: [x.state.meta!.starting[0]!.value], cause: { text: "a routine job", cites: ["c1"] },
    ...(disposition === "tp-escalate" ? { entities: [{ role: "affected", type: "host", value: "ws-1", cites: ["c1"] }] } : {}),
  } as unknown as Product;
  const hash = sha256Hex(canonical(product as unknown as Json));
  x.commit(() => [{ type: "draft.revised", actor: agent, payload: { draft: { n: 1, hash, author: agent, product, reason: "triage" } } }]);
  const bundle = x.blobs.put(canonical({}));
  x.commit(() => [{ type: "product.published", actor: human, payload: { n: 1, draft_hash: hash, head_hash: "0".repeat(64), dir: "published/1", bundle } }]);
}
const costs = { fp: { "benign-tp": 100, "tp-escalate": 300, duplicate: 300, "needs-info": 200 }, "tp-escalate": { fp: 1000, "benign-tp": 1000, duplicate: 1000, "needs-info": 500 } };
const answer = (x: CaseSession, truth: "fp" | "tp-escalate"): void => {
  const parts = [{ id: "disposition", scorer: "cost", field: "disposition", truth, costs: costs[truth] }] as unknown as AnswerPart[];
  setKnownAnswer(x, { runner: p.s.app.hub.deps.runner }, { product: 1, text: "the claim stays out of the view", findings: [], marking: "TLP:GREEN", actor: human, parts, claims_weight: 50 });
};
const open = async (): Promise<void> => {
  p.win.location.hash = "#/queue";
  await p.settle();
  for (let i = 0; i < 50 && p.root.querySelector("[data-screen=queue] .queue-table") === null; i++) await new Promise((r) => setTimeout(r, 4));
};
const rows = (): string[] => p.all(".queue-table tbody tr").map((r) => r.dataset.case!);
const cell = (id: string, name: string): string => p.q(`.queue-table tbody tr[data-case='${id}'] [data-cell=${name}]`).textContent ?? "";

test("the queue lists the triage cases with their status; a published one shows its disposition, route and seat kinds; an unpublished one shows none", async () => {
  p = await page();
  const fresh = triageCase();
  const done = triageCase(); publish(done, "tp-escalate", "incident-response", ["incident-commander"]);
  await p.s.newCase({ title: "Odd traffic" });
  await open();
  expect(rows()).toEqual([fresh.id, done.id]);
  expect(cell(fresh.id, "status")).toBe("new");
  expect(cell(fresh.id, "disposition")).toBe("");
  expect(cell(fresh.id, "route")).toBe("");
  expect(cell(done.id, "status")).toBe("published");
  expect(cell(done.id, "disposition")).toBe("tp-escalate");
  expect(cell(done.id, "route")).toBe("incident-response");
  expect(cell(done.id, "seats")).toContain("incident-commander");
  expect(cell(done.id, "item")).toBe("q-20260301-0002");
  // no summary while nothing is scored
  expect(p.all(".queue-summary").length).toBe(0);
  expect(fresh.state.skipped).toEqual([]);
  expect(done.state.skipped).toEqual([]);
});

test("filters by status and by disposition; a row's link opens its case", async () => {
  p = await page();
  const a = triageCase(); publish(a, "fp", "close", []);
  const b = triageCase(); publish(b, "tp-escalate", "investigation", ["soc-analyst"]);
  const c = triageCase();
  await open();
  expect(rows()).toEqual([a.id, b.id, c.id]);
  const status = p.q("select[aria-label='Filter by status']") as HTMLSelectElement;
  status.value = "new"; status.dispatchEvent(new p.win.Event("change", { bubbles: true }) as unknown as Event);
  expect(rows()).toEqual([c.id]);
  status.value = "published"; status.dispatchEvent(new p.win.Event("change", { bubbles: true }) as unknown as Event);
  expect(rows()).toEqual([a.id, b.id]);
  const disposition = p.q("select[aria-label='Filter by disposition']") as HTMLSelectElement;
  disposition.value = "fp"; disposition.dispatchEvent(new p.win.Event("change", { bubbles: true }) as unknown as Event);
  expect(rows()).toEqual([a.id]);
  p.click(`.queue-table tbody tr[data-case='${a.id}'] button[data-action=open-case]`);
  await p.settle();
  expect(p.win.location.hash).toBe(`#/case/${a.id}`);
});

test("with answers set, the summary shows the matrix, the cost and the score, and a row its score", async () => {
  p = await page();
  const a = triageCase(); publish(a, "fp", "close", []); answer(a, "fp");
  const b = triageCase(); publish(b, "fp", "close", []); answer(b, "tp-escalate");
  await open();
  expect(cell(a.id, "score")).toBe("1000");
  expect(cell(b.id, "score")).toBe("0");
  const summary = p.q(".queue-summary");
  expect(summary.textContent).toContain("2 scored");
  expect(summary.textContent).toContain("cost 1000");
  expect(summary.textContent).toContain("score 500");
  const matrix = p.q(".queue-summary table");
  expect(matrix.querySelector("tr[data-truth=fp] [data-answered=fp]")!.textContent).toBe("1");
  expect(matrix.querySelector("tr[data-truth=tp-escalate] [data-answered=fp]")!.textContent).toBe("1");
  // nothing of an answer's text or parts
  expect(p.text()).not.toContain("the claim stays out of the view");
});

test("a view that may not read the case list is taken home", async () => {
  p = await page({ role: "requester" });
  p.win.location.hash = "#/queue";
  await p.settle();
  expect(p.all("[data-screen=queue]").length).toBe(0);
});
