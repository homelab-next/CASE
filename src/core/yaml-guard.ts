// The work of reading YAML, bounded. Bun.YAML.parse answers an alias (`*a`) or a merge key with the very array or object the anchor made, so a few
// hundred bytes can be a tree of billions of nodes once something walks it (canonical() does, in pivot's manifest parser). This reads the text once,
// then walks the result once with a visited set and refuses at the first collection reached twice, at the node limit and at the depth limit. The
// size limit holds for plain input too. pivot has the same guard (v0.18.1, `pivot/base/yaml`) for the manifests, secrets and service configuration it reads; the seam keeps `base/` out of `src/`, so this is the workbench's own copy for the YAML the workbench reads itself.

export const YAML_MAX_BYTES = 1_048_576;
export const YAML_MAX_NODES = 100_000;
export const YAML_MAX_DEPTH = 64;

export class YamlLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "YamlLimitError";
  }
}

export type YamlLimits = { maxBytes?: number; maxNodes?: number; maxDepth?: number };

export function checkYamlTree(value: unknown, limits: YamlLimits = {}): void {
  const maxNodes = limits.maxNodes ?? YAML_MAX_NODES;
  const maxDepth = limits.maxDepth ?? YAML_MAX_DEPTH;
  const seen = new Set<object>();
  let nodes = 0;
  const stack: Array<[unknown, number]> = [[value, 0]];
  while (stack.length > 0) {
    const [v, depth] = stack.pop()!;
    if (++nodes > maxNodes) throw new YamlLimitError(`more than ${maxNodes} values; refused`);
    if (typeof v !== "object" || v === null) continue;
    if (depth > maxDepth) throw new YamlLimitError(`nested deeper than ${maxDepth} levels; refused`);
    if (seen.has(v)) throw new YamlLimitError("an alias or merge key reuses a value (anchors and aliases are not read); refused");
    seen.add(v);
    for (const child of Array.isArray(v) ? v : Object.values(v)) stack.push([child, depth + 1]);
  }
}

/** Bun.YAML.parse of `text`, or YamlLimitError over the size, node or depth limit or for a reused collection. A parse error is thrown as the parser gives it. */
export function parseYamlBounded(text: string, limits: YamlLimits = {}): unknown {
  const maxBytes = limits.maxBytes ?? YAML_MAX_BYTES;
  if (text.length > maxBytes || Buffer.byteLength(text, "utf8") > maxBytes) throw new YamlLimitError(`more than ${maxBytes} bytes of YAML; refused`);
  const parsed: unknown = Bun.YAML.parse(text);
  checkYamlTree(parsed, limits);
  return parsed;
}
