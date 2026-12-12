// Moved to pivot as pivot/catalogue/manifests; re-exported here so the workbench's imports are unchanged.
// parseManifestFile is the one exception: pivot's (at the pinned release) walks an alias bomb in full, so the file is read here first with
// the bounded reader, and pivot's parser only sees a file whose tree is plain. Drop the guard when the pin moves to a pivot that bounds it.
import { ManifestError, parseManifestFile as pivotParseManifestFile } from "pivot/catalogue/manifests";
import { parseYamlBounded, YamlLimitError } from "../core/yaml-guard";

export * from "pivot/catalogue/manifests";

const FRONT_MATTER = /^---\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/;

export function parseManifestFile(path: string, bytes: Uint8Array): ReturnType<typeof pivotParseManifestFile> {
  let source: string | null = null;
  try { source = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { /* pivot says it is not UTF-8 */ }
  if (source !== null) {
    let yaml = source;
    if (/\.md$/i.test(path)) {
      const m = FRONT_MATTER.exec(source.replace(/^﻿/, ""));
      yaml = m === null ? "" : (m[1] ?? "");
    }
    try {
      parseYamlBounded(yaml);
    } catch (err) {
      if (err instanceof YamlLimitError) throw new ManifestError(err.message);
      /* a syntax error: pivot words it */
    }
  }
  return pivotParseManifestFile(path, bytes);
}
