import { expect, test } from "bun:test";
import { canonical } from "../../src/core/canonical";
import { familyCanonical, familySha256 } from "../../src/family/hash";
import { parseStrictJson } from "../../src/family/json";
import type { Strict } from "../../src/family/json";
import { block, isPlainToken, oneLine } from "../../src/family/text";

// the expected hashes were made by Python's json.dumps(v, sort_keys=True, separators=(",", ":"), ensure_ascii=False), the family's own rule
const VECTORS: [Strict, string][] = [
  [{ b: 1, a: [true, null, "x"], "￿": 2, "\u{10000}": 3 }, "b4ef10bea444e91a950e33980f9730d1442c245cdfbf7e0b0eeb19c68921e3e4"],
  [{ "é": "ü", 'q"uote': "back\\slash", nl: "a\nb\t\u0001\u007f " }, "c0dfb3b9cc18533e0d2b0eb74d173179699951db64c63703267839e7bdd5d226"],
  [{ n: [0, -1, 9007199254740991, {}], e: [] }, "c564f98d3dea4acf2e3e7d2466368ca9efb125cf4a951f91fcf1bfa355e23804"],
  [{ k: { z: 1, y: { x: [{ b: 1, a: 2 }] } } }, "fa9584ba773b55c75ac048a6433d7f6b11652fb1e57f89af411337621cd26a75"],
];

test("the family's canonical JSON hashes to what Python's rule gives on shared vectors", () => {
  for (const [v, hash] of VECTORS) expect(familySha256(v)).toBe(hash);
});

test("the ledger's canonical writer sorts keys by UTF-16 unit and so differs from the family's for a key outside the basic plane: the family carries its own", () => {
  const v: Strict = { "\u{10000}": 3, "￿": 2 };
  expect(canonical(v)).not.toBe(familyCanonical(v));
  expect(familyCanonical(v)).toBe('{"￿":2,"\u{10000}":3}');
  for (const [w] of VECTORS.slice(1)) expect(familyCanonical(w)).toBe(canonical(w));
});

test("a float or an integer past 2^53 cannot be hashed", () => {
  expect(() => familyCanonical({ x: 1.5 })).toThrow();
  expect(() => familyCanonical({ x: 2 ** 53 })).toThrow();
});

test("strict JSON: a key twice, deep nesting, trailing text, a bare control character and a __proto__ key", () => {
  expect(parseStrictJson('{"a":1,"a":2}')).toEqual({ ok: false, why: "key-twice" });
  expect(parseStrictJson('{"a":{"b":1,"b":1}}')).toEqual({ ok: false, why: "key-twice" });
  expect(parseStrictJson("[".repeat(25) + "]".repeat(25))).toEqual({ ok: false, why: "too-deep" });
  expect(parseStrictJson("[".repeat(30000))).toEqual({ ok: false, why: "too-deep" });
  expect(parseStrictJson("[".repeat(24) + "]".repeat(24)).ok).toBe(true);
  for (const bad of ['{"a":1} x', '{"a":1,}', "[1,]", '{"a":"\t"}', "{'a':1}", "01", "NaN", "1e999", "", "  ", '"\\x"']) expect(parseStrictJson(bad).ok, bad).toBe(false);
  const r = parseStrictJson('{"__proto__":{"polluted":true},"a":[1,2.5,"\\u00e9"]}');
  if (!r.ok) throw new Error("not read");
  expect(Object.hasOwn(r.value as object, "__proto__")).toBe(true);
  expect(({} as Record<string, unknown>).polluted).toBeUndefined();
});

test("text: control, format and bidirectional characters go; a cell is one line cut at 400; a block keeps line breaks and tabs", () => {
  expect(oneLine("a‮b⁦c​d\u0007e\u0000f﻿g h\nI\t J").text).toBe("abcdefg h I J");
  expect(oneLine("x".repeat(500))).toEqual({ text: `${"x".repeat(400)}…`, cut: true });
  expect(oneLine(42 as never).text).toBe("");
  expect(oneLine("\ud800 lone").text).toBe("lone");
  expect(block("a\r\nb c\u0007\td‮").text).toBe("a\nb\nc\td");
  expect(block("y".repeat(70000)).cut).toBe(true);
  for (const t of ["T1003.001", "a:b@c-d_x".replace("_", "."), "0"]) expect(isPlainToken(t)).toBe(true);
  for (const t of ["", " T1", "T 1", "-x", "--help", "a/b", "a;b", "$(x)", "x".repeat(101), "é"]) expect(isPlainToken(t), t).toBe(false);
});
