// The family's canonical JSON: keys sorted by code point, separators "," and ":", non-ASCII as it is, integers only. src/core/canonical.ts is the
// ledger's and sorts keys by UTF-16 unit, which differs for a key outside the basic plane; this writer is the family's and the ledger's is not touched.
import { createHash } from "node:crypto";
import type { Strict } from "./json";

const byCodePoint = (a: string, b: string): number => {
  const x = [...a], y = [...b];
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = x[i]!.codePointAt(0)! - y[i]!.codePointAt(0)!;
    if (d !== 0) return d;
  }
  return x.length - y.length;
};

export function familyCanonical(v: Strict): string {
  if (v === null) return "null";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") {
    if (!Number.isSafeInteger(v)) throw new Error("not an integer the family's hash can carry");
    return String(v);
  }
  if (typeof v === "string") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(familyCanonical).join(",")}]`;
  return `{${Object.keys(v).sort(byCodePoint).map((k) => `${JSON.stringify(k)}:${familyCanonical(v[k]!)}`).join(",")}}`;
}

export const familySha256 = (v: Strict): string => createHash("sha256").update(familyCanonical(v), "utf8").digest("hex");
