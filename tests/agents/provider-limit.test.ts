// CTI flow, task 1: a model manifest's `max_concurrent` is a process-wide limit of requests in flight to that provider, across cases and stages. First come, first served; a call that
// throws frees its slot; a limit that is not a whole number of at least 1 is refused when the provider loads; no limit is today's behaviour.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadProviders } from "../../src/agents/providers";
import { limitProvider } from "../../src/agents/providers/limit";
import { ScriptedProvider } from "../../src/agents/providers/scripted";
import type { ModelInfo, Provider, TurnRequest, TurnResult } from "../../src/agents/providers/types";
import { loadRegistry } from "../../src/modules/registry-record";
import { Secrets } from "../../src/modules/secrets";

/** A provider whose every call waits to be released, counting how many are in flight at once. */
class Fake implements Provider {
  readonly kind = "scripted" as const;
  readonly where = "machine" as const;
  readonly count: { inflight: number; most: number };
  readonly started: number[] = [];
  readonly finished: number[] = [];
  #gates = new Map<number, { release: () => void; fail: () => void }>();
  constructor(readonly id: string, shared?: Fake) { this.count = shared?.count ?? { inflight: 0, most: 0 }; }
  models(): Promise<ModelInfo[]> { return Promise.resolve([]); }
  body(): Uint8Array { return new Uint8Array(); }
  async turn(req: TurnRequest): Promise<TurnResult> {
    this.count.inflight++;
    this.count.most = Math.max(this.count.most, this.count.inflight);
    this.started.push(req.ordinal);
    try {
      await new Promise<void>((res, rej) => { this.#gates.set(req.ordinal, { release: res, fail: () => rej(new Error("boom")) }); });
    } finally {
      this.count.inflight--;
    }
    this.finished.push(req.ordinal);
    return { kind: "declined", reason: `done ${req.ordinal}`, served_by: this.id, raw: new Uint8Array() };
  }
  release(n: number): void { this.#gates.get(n)!.release(); }
  fail(n: number): void { this.#gates.get(n)!.fail(); }
}
const req = (ordinal: number): TurnRequest => ({ model: "m", effort: null, messages: [], tools: [], key: `case-${ordinal}`, ordinal });
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 5));

test("six concurrent calls from different cases, a limit of 2: never more than 2 in flight, and all six complete in order of arrival", async () => {
  const fake = new Fake("limit-order");
  const limited = limitProvider(fake, 2);
  const calls = [0, 1, 2, 3, 4, 5].map((i) => limited.turn(req(i)));
  await tick();
  expect(fake.started).toEqual([0, 1]);
  const seen: number[] = [];
  const watch = calls.map((p, i) => p.then((r) => { seen.push(i); return r; }));
  for (let i = 0; i < 6; i++) { fake.release(i); await tick(); expect(fake.count.inflight).toBeLessThanOrEqual(2); }
  const results = await Promise.all(watch);
  expect(fake.started).toEqual([0, 1, 2, 3, 4, 5]);
  expect(fake.count.most).toBeLessThanOrEqual(2);
  expect(seen).toEqual([0, 1, 2, 3, 4, 5]);
  expect(results.map((r) => (r.kind === "declined" ? r.reason : "?"))).toEqual(["done 0", "done 1", "done 2", "done 3", "done 4", "done 5"]);
});

test("a call that throws frees its slot, and the error reaches its caller", async () => {
  const fake = new Fake("limit-throw");
  const limited = limitProvider(fake, 1);
  const a = limited.turn(req(0));
  const b = limited.turn(req(1));
  await tick();
  expect(fake.started).toEqual([0]);
  fake.fail(0);
  await expect(a).rejects.toThrow("boom");
  await tick();
  expect(fake.started).toEqual([0, 1]);
  fake.release(1);
  expect((await b).kind).toBe("declined");
});

test("the limit is the process's: two providers of one id share it, and its properties pass through", async () => {
  const a = new Fake("limit-shared");
  const b = new Fake("limit-shared", a);
  const la = limitProvider(a, 2);
  const lb = limitProvider(b, 2);
  const calls = [la.turn(req(0)), lb.turn(req(1)), la.turn(req(2)), lb.turn(req(3))];
  await tick();
  expect(a.started.length + b.started.length).toBe(2);
  a.release(0); b.release(1); await tick();
  a.release(2); b.release(3);
  await Promise.all(calls);
  expect(a.count.most).toBe(2);
  expect(la.id).toBe("limit-shared");
  expect(la.kind).toBe("scripted");
  expect(la.where).toBe("machine");
  expect(la.body(req(0))).toEqual(new Uint8Array());
  expect(await la.models()).toEqual([]);
});

// ---- the manifest

const secrets = new Secrets({}, null);
let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "prov-limit-")); mkdirSync(join(dir, "root")); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });
const model = (extra: string): string => `kind: model\nid: scripted\ntitle: T\nprovider: scripted\nwhere: machine\n${extra}`;
const load = (text: string) => {
  writeFileSync(join(dir, "root", "m.yaml"), text);
  const registry = loadRegistry([{ path: join(dir, "root"), trusted: true, credentials: [] }]);
  const out = loadProviders(registry, secrets);
  return { ...out, all: [...registry.problems, ...out.problems].map((p) => p.error) };
};

test("max_concurrent: 2 wraps the provider; no limit leaves it as it was", () => {
  const limited = load(model("max_concurrent: 2\n"));
  expect(limited.all).toEqual([]);
  expect(limited.providers.get("scripted")).not.toBeNull();
  expect(limited.providers.get("scripted") instanceof ScriptedProvider).toBe(false);
  const plain = load(model(""));
  expect(plain.all).toEqual([]);
  expect(plain.providers.get("scripted") instanceof ScriptedProvider).toBe(true);
});

test("a limit of 0, a negative or non-integer one, a string, and a padded key are refused when the provider loads", () => {
  for (const [spelling, shown] of [["0", "0"], ["-1", "-1"], ["1.5", "1.5"], ['"2"', '"2"'], ["true", "true"]] as const) {
    const r = load(model(`max_concurrent: ${spelling}\n`));
    expect(r.providers.get("scripted")).toBeNull();
    expect(r.all).toContain(`model "scripted": max_concurrent must be a whole number of at least 1, not ${shown}`);
  }
  const padded = load(model('"max_concurrent ": 2\n'));
  expect(padded.all.join("\n")).toContain('model "scripted": the key "max_concurrent " is not max_concurrent');
});
