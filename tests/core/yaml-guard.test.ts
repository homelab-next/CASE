import { expect, test } from "bun:test";
import { parseManifestFile } from "../../src/modules/manifests";
import { parseYamlBounded, YamlLimitError } from "../../src/core/yaml-guard";
import { sourceShape } from "../../src/modules/loop-import";

const bomb = (levels: number): string =>
  "kind: source\na0: &a0 [1, 2]\n" + Array.from({ length: levels }, (_, i) => `a${i + 1}: &a${i + 1} [${Array(9).fill(`*a${i}`).join(", ")}]`).join("\n") + "\n";
const enc = (s: string) => new TextEncoder().encode(s);

test("a manifest that is an alias bomb is refused quickly, as a .yaml and as Markdown front matter", () => {
  const t = Date.now();
  expect(() => parseManifestFile("x.yaml", enc(bomb(9)))).toThrow(/alias or merge key/);
  expect(() => parseManifestFile("x.md", enc(`---\n${bomb(9)}---\nnotes\n`))).toThrow(/alias or merge key/);
  expect(Date.now() - t).toBeLessThan(2000);
});
test("a merge key is refused; a plain manifest is still read", () => {
  expect(() => parseManifestFile("x.yaml", enc("kind: source\nb: &b {x: [1]}\nd:\n  <<: *b\n"))).toThrow(/alias or merge key/);
  expect(parseManifestFile("x.yaml", enc("kind: source\nid: s1\n")).kind).toBe("source");
});
test("the size, node and depth limits hold for plain input", () => {
  expect(() => parseYamlBounded("a: " + "x".repeat(2000), { maxBytes: 1000 })).toThrow(YamlLimitError);
  expect(() => parseYamlBounded("a: [" + Array(500).fill("1").join(",") + "]", { maxNodes: 100 })).toThrow(YamlLimitError);
  expect(() => parseYamlBounded("a: " + "[".repeat(100) + "]".repeat(100))).toThrow(YamlLimitError);
});
test("the source shape export refuses a bomb", () => {
  expect(() => sourceShape(bomb(9))).toThrow();
});
