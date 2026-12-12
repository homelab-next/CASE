// The one file that starts a family command. Everything a module prints is untrusted: this starts it, bounds it and hands back bytes, and nothing else.
// No shell: the words are an argument array. Standard input is closed, the process has its own group (the whole group is killed at a limit), the
// environment is PATH and LANG only, the working folder is the configured `cwd` or a new empty folder. What may stand on the command line is CASE's
// own verbs and options, the configured data folder, and an id, section or platform the module itself listed that is a plain token.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tokenInfo } from "./tokens";
import { isPlainToken } from "./text";

export const RUN_TIMEOUT_MS = 20_000;
export const SMALL_LIMIT = 1_048_576;
export const CATALOGUE_LIMIT = 16_777_216;
export const STDERR_KEPT = 4096;

/** CASE's own verbs and options. Nothing else is a word of a family command line but these, the data folder, the configured command and a listed token. */
export type Verb = "describe" | "catalogue" | "get" | "list" | "gaps";
export type Flag = "--section" | "--platform";
const VERBS: readonly string[] = ["describe", "catalogue", "get", "list", "gaps"];
const FLAGS: readonly string[] = ["--section", "--platform"];

const made = new WeakSet<object>();
/** A value the module listed itself in this session and that is a plain token; only `listed()` makes one. */
export interface Listed { readonly value: string }
/** The value as a Listed when it is a plain token that `from` (what the module's own catalogue or describe listed) holds; otherwise null. */
export function listed(value: unknown, from: ReadonlySet<string>): Listed | null {
  if (!isPlainToken(value) || !from.has(value)) return null;
  const l: Listed = Object.freeze({ value });
  made.add(l);
  return l;
}

export interface Spec { token: string; command: readonly string[]; cwd?: string; data?: string }
export interface Call { verb: Verb; id?: Listed; options?: readonly { flag: Flag; value: Listed }[] }
export interface Limits { timeoutMs?: number; maxBytes?: number; keepStderr?: boolean }
export type Ran =
  | { kind: "done"; code: number; out: Uint8Array; stderr: string }
  | { kind: "failed"; why: "cannot-start" | "timeout" | "too-big"; stderr: string };

/** The whole command line. Refuses anything not CASE's own, the configured data folder or a Listed. */
export function argv(spec: Spec, call: Call): string[] {
  const info = tokenInfo(spec.token);
  if (info === null) throw new Error("not a module CASE knows");
  if (!VERBS.includes(call.verb)) throw new Error("not a verb CASE passes");
  const rest: string[] = [call.verb];
  const take = (l: Listed): string => {
    if (!made.has(l) || !isPlainToken(l.value)) throw new Error("not a value the module listed");
    return l.value;
  };
  if (call.id !== undefined) rest.push(take(call.id));
  for (const o of call.options ?? []) {
    if (!FLAGS.includes(o.flag)) throw new Error("not an option CASE passes");
    rest.push(o.flag, take(o.value));
  }
  rest.push("--json");
  const data = spec.data === undefined ? [] : ["--data", spec.data];
  return info.data === "before" ? [...spec.command, ...data, ...rest] : [...spec.command, ...rest, ...data];
}

export async function runModule(spec: Spec, call: Call, limits: Limits = {}): Promise<Ran> {
  const timeoutMs = limits.timeoutMs ?? RUN_TIMEOUT_MS;
  const maxBytes = limits.maxBytes ?? SMALL_LIMIT;
  const words = argv(spec, call);
  let own: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let killGroup = (): void => {};
  let stderr = "";
  try {
    const cwd = spec.cwd ?? (own = mkdtempSync(join(tmpdir(), "family-")));
    const proc = Bun.spawn(words, { cwd, env: { PATH: process.env.PATH ?? "", LANG: "C.UTF-8" }, stdin: "ignore", stdout: "pipe", stderr: limits.keepStderr === true ? "pipe" : "ignore", detached: true });
    killGroup = (): void => { try { process.kill(-proc.pid, "SIGKILL"); } catch { /* the group is gone */ } try { proc.kill("SIGKILL"); } catch { /* so is the program */ } };
    let timedOut = false;
    let tooBig = false;
    const stop = new Promise<"stop">((resolve) => { timer = setTimeout(() => { timedOut = true; killGroup(); resolve("stop"); }, timeoutMs); });
    const errs = limits.keepStderr === true ? (async (): Promise<void> => {
      const kept: Uint8Array[] = [];
      let n = 0;
      const reader = (proc.stderr as ReadableStream<Uint8Array>).getReader();
      for (;;) {
        const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined }));
        if (done || value === undefined) break;
        if (n < STDERR_KEPT) { kept.push(value.subarray(0, STDERR_KEPT - n)); n += Math.min(value.length, STDERR_KEPT - n); }
      }
      stderr = new TextDecoder().decode(Buffer.concat(kept));
    })() : Promise.resolve();
    const chunks: Uint8Array[] = [];
    let total = 0;
    const reader = (proc.stdout as ReadableStream<Uint8Array>).getReader();
    const readAll = async (): Promise<void> => {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        if (total + value.length > maxBytes) { tooBig = true; killGroup(); return; }
        chunks.push(value);
        total += value.length;
      }
    };
    await Promise.race([readAll().catch(() => {}), stop]);
    if (timedOut || tooBig) void reader.cancel().catch(() => {});
    let code = -1;
    if (!timedOut && !tooBig) {
      const ended = await Promise.race([proc.exited, stop]);
      if (ended === "stop") timedOut = true;
      else code = ended;
    }
    killGroup();
    await Promise.race([errs, new Promise((r) => setTimeout(r, 200))]);
    if (timedOut) return { kind: "failed", why: "timeout", stderr };
    if (tooBig) return { kind: "failed", why: "too-big", stderr };
    return { kind: "done", code, out: Buffer.concat(chunks), stderr };
  } catch {
    return { kind: "failed", why: "cannot-start", stderr };
  } finally {
    clearTimeout(timer);
    killGroup();
    if (own !== null) rmSync(own, { recursive: true, force: true });
  }
}
