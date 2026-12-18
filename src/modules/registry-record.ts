import { readFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import type { BlobStore } from "../core/blobs";
import { canonical } from "../core/canonical";
import type { Json } from "../core/canonical";
import { sha256Hex } from "../core/hash";
import type { Ledger } from "../core/ledger";
import type { Actor } from "../core/types";
import type { RootConfig, WorkbenchRoot } from "./config";
import { parseManifestFile, withoutNulls } from "./manifests";
import { applyLoadoutContext } from "../reference/context";
import { Registry } from "./registry";

const DEFAULT_ACTOR: Actor = { kind: "system", id: "registry" };

/**
 * Kinds whose text or schema is put in front of a model or decides what a run does; an untrusted root may not supply them.
 * The workbench's full list, passed to pivot's Registry.load (whose own default holds every one but `loop`: pivot's
 * tests/catalogue/trusted-only.test.ts; Registry.load adds the caller's list to its own). A loop names every component its runs are given.
 * An org says who may sign which gate; pivot checks no body of a kind it does not know, so the workbench checks it (src/modules/org.ts).
 */
export const WORKBENCH_TRUSTED_ONLY: readonly string[] = [
  "model", "script", "check", "stage", "profile", "rules", "persona", "procedure", "skill", "gate", "playbook", "inventory", "reference", "objective", "framework", "standard", "schema",
  "loop", "case-types", "lesson-seeds", "org", "controls", "baseline", "exercise-registry", "laneset",
];

/**
 * What an untrusted root may supply: sources and pivots, each held further by pivot's own rules. Every other kind, one this list has not heard
 * of among them, is rejected there, so a kind a later library adds is kept to trusted roots until someone says otherwise.
 */
export const UNTRUSTED_MAY_SUPPLY: readonly string[] = ["source", "pivot"];

/** The registry of these roots, with every kind found in an untrusted one that it may not supply refused as the listed kinds are. */
function loadHeld(from: RootConfig[]): Registry {
  const untrusted = new Set(from.filter((r) => !r.trusted).map((r) => r.path));
  const kept = new Set(WORKBENCH_TRUSTED_ONLY);
  for (;;) {
    const registry = Registry.load(from, { trustedOnlyKinds: [...kept] });
    const more = registry.manifests().filter((m) => untrusted.has(m.root) && !UNTRUSTED_MAY_SUPPLY.includes(m.kind) && !kept.has(m.kind));
    if (more.length === 0) return registry;
    for (const m of more) kept.add(m.kind);
  }
}

const key = (kind: string, id: string): string => `${kind}\0${id}`;

/** Appends module.loaded for each manifest whose content is new to the chain, and module.rejected for each problem not already recorded. */
export function recordRegistry(registry: Registry, chain: Ledger, actor: Actor = DEFAULT_ACTOR): void {
  const loadedHash = new Map<string, string>(); // kind, id, root -> latest hash
  const lastAbout = new Map<string, string>(); // root + path -> latest signature, loaded or rejected
  for (const e of chain.read()) {
    if (e.type === "module.loaded") {
      loadedHash.set(`${e.payload.root}\0${key(e.payload.kind, e.payload.id)}`, e.payload.hash);
      lastAbout.set(`${e.payload.root}\0${e.payload.path}`, "loaded");
    } else if (e.type === "module.rejected") {
      lastAbout.set(`${e.payload.root}\0${e.payload.path}`, `rejected:${e.payload.error}`);
    }
  }
  const inputs: Parameters<Ledger["appendMany"]>[0] = [];
  for (const m of registry.manifests()) {
    if (loadedHash.get(`${m.root}\0${key(m.kind, m.id)}`) === m.hash) continue;
    inputs.push({ type: "module.loaded", actor, payload: { kind: m.kind, id: m.id, hash: m.hash, root: m.root, path: m.path } });
  }
  const loadedPaths = new Set(inputs.map(i => (i.type === "module.loaded" ? `${i.payload.root}\0${i.payload.path}` : "")));
  for (const p of registry.problems) {
    const k = `${p.root}\0${p.path}`;
    if (lastAbout.get(k) === `rejected:${p.error}` && !loadedPaths.has(k)) continue;
    inputs.push({ type: "module.rejected", actor, payload: { root: p.root, path: p.path, error: p.error } });
  }
  if (inputs.length > 0) chain.appendMany(inputs);
}

/**
 * Holds every hash the registry carries (module.loaded, and a source's, pivot's, playbook's or inventory's, which the ledger records
 * as source_hash, pivot_hash and the manifest hashes) to the workbench's own sha256, so the ledger's meaning of those hashes does not
 * rest on pivot's copy. A manifest's, source's, playbook's and inventory's hash is its file's. A pivot's (PATH 0.17) is its own item's:
 * the sha256 of the canonical form of its entry (keys written with nothing after them left out) in the file's bytes, read here and held to the manifest's file hash first;
 * the entry must also be the one the registry holds. Throws when one differs; a file changed after pivot read it differs too.
 */
export function checkOwnHashes(registry: Registry): void {
  const files = new Map<string, { bytes: Uint8Array; hash: string }>();
  const fileOf = (path: string): { bytes: Uint8Array; hash: string } => {
    let f = files.get(path);
    if (f === undefined) { const bytes = new Uint8Array(readFileSync(path)); f = { bytes, hash: sha256Hex(bytes) }; files.set(path, f); }
    return f;
  };
  const refuse = (what: string, path: string): never => {
    throw new Error(`the hash of ${what} (${path}) is not the workbench's own sha256 of the file; it changed while loading, or pivot's hash differs. Nothing was recorded.`);
  };
  for (const m of registry.manifests()) if (m.hash !== fileOf(m.path).hash) refuse(`${m.kind} "${m.id}"`, m.path);
  const typed: [string, { id: string; hash: string }[]][] = [
    ["source", registry.sources()], ["playbook", registry.playbooks()], ["inventory", registry.inventories()],
  ];
  for (const [kind, items] of typed) {
    for (const x of items) {
      const m = registry.get(kind, x.id);
      if (m === null || x.hash !== fileOf(m.path).hash) refuse(`${kind} "${x.id}"`, m?.path ?? "no file");
    }
  }
  const itemsOf = new Map<string, Json[]>();
  for (const x of registry.pivots()) {
    const what = `pivot "${x.id}"`;
    const m = registry.get("pivot", x.id) ?? refuse(what, "no file");
    let items = itemsOf.get(m.path);
    if (items === undefined) {
      const listed = parseManifestFile(m.path, fileOf(m.path).bytes).body.pivots;
      items = Array.isArray(listed) ? listed : [];
      itemsOf.set(m.path, items);
    }
    const held = canonical(m.body as Json);
    if (x.hash !== sha256Hex(held) || !items.some((i) => canonical(withoutNulls(i)) === held)) refuse(what, m.path);
  }
}

/**
 * Puts every loaded manifest's bytes in `content` under the manifest's hash: each file is read once more and its sha256 held to the
 * manifest's hash before the put, so a file changed since the load throws (as checkOwnHashes does) and nothing else of it is stored.
 */
function storeManifests(registry: Registry, content: BlobStore): void {
  const read = registry.manifests().map((m) => {
    const bytes = new Uint8Array(readFileSync(m.path));
    if (sha256Hex(bytes) !== m.hash) {
      throw new Error(`the hash of ${m.kind} "${m.id}" (${m.path}) is not the workbench's own sha256 of the file; it changed while loading, or pivot's hash differs. Nothing was recorded.`);
    }
    return bytes;
  });
  for (const bytes of read) content.put(bytes);
}

/** Why a manifest of a staged root (an imported folder not yet trusted) is not loaded. */
export const stagedProblem = (kind: string): string => `a ${kind} manifest from an imported folder is used only once the folder is trusted`;

/**
 * Loads the roots with the workbench's trusted-only kinds, holds its hashes to the workbench's own, puts every loaded manifest's bytes in
 * `content` when one is given, then records what loaded and what was refused when a chain is given: module.loaded is appended only for
 * bytes the content store holds. A staged root (an imported folder the configuration does not list) supplies nothing: each of its
 * manifests is a problem, so it can be looked at and is never in the registry, the route finder or a query.
 */
export function loadRegistry(roots: WorkbenchRoot[], opts: { chain?: Ledger; actor?: Actor; content?: BlobStore } = {}): Registry {
  const live = roots.filter((r) => r.staged !== true).map(({ staged: _staged, ...r }) => r);
  const staged = roots.filter((r) => r.staged === true).map(({ staged: _staged, ...r }) => ({ ...r, trusted: false }));
  const load = loadHeld;
  const registry = load(live);
  if (staged.length > 0) {
    // looked at beside the live roots (whose types and sources its manifests may name); only what is in a staged root is reported
    const looked = load([...live, ...staged]);
    const inStaged = (path: string): boolean => staged.some((r) => resolve(path).startsWith(resolve(r.path) + sep));
    registry.problems.push(...looked.problems.filter((p) => inStaged(p.path)));
    const said = new Set<string>();
    for (const m of looked.manifests()) {
      if (!inStaged(m.path)) continue;
      if (said.has(`${m.path}\0${m.kind}`)) continue;
      said.add(`${m.path}\0${m.kind}`);
      registry.problems.push({ root: m.root, path: m.path, error: stagedProblem(m.kind) });
    }
  }
  checkOwnHashes(registry);
  applyLoadoutContext(registry.manifests()); // with CASE_LOADOUT_DIR set, says plainly where the copy differs from LOADOUT or LOADOUT lacks it
  if (opts.content !== undefined) storeManifests(registry, opts.content);
  if (opts.chain !== undefined) recordRegistry(registry, opts.chain, opts.actor ?? DEFAULT_ACTOR);
  return registry;
}

/** Whether the chain holds a module.loaded of this hash, kind and id from a root in `trusted`. */
export function recordedAs(chain: Ledger, hash: string, kind: string, id: string, trusted: readonly string[]): boolean {
  for (const e of chain.read()) {
    if (e.type !== "module.loaded") continue;
    const p = e.payload;
    if (p.hash === hash && p.kind === kind && p.id === id && trusted.includes(p.root)) return true;
  }
  return false;
}
