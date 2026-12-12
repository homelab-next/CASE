// Text a module printed, made safe to show: it is only ever put on the page as a text node, and before that it loses what could hide or reorder
// it. Control characters, format characters (bidirectional marks and isolates, zero-width characters, the byte-order mark), lone surrogates, private
// use and unassigned code points are removed; for a cell, white space is folded to single spaces and the text is cut.

export const CELL_MAX = 400;
export const BLOCK_MAX = 60_000;

const STRIP = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}]/gu;

/** One line of text: no control or format characters, white space folded, cut at `max` characters. `cut` says it was cut. */
export function oneLine(x: unknown, max = CELL_MAX): { text: string; cut: boolean } {
  const raw = typeof x === "string" ? x : "";
  const text = raw.replace(/[\p{Zl}\p{Zp}\t\n\r\f\v]/gu, " ").replace(STRIP, "").replace(/\s+/g, " ").trim();
  const chars = [...text];
  return chars.length > max ? { text: `${chars.slice(0, max).join("")}…`, cut: true } : { text, cut: false };
}

/** Preformatted text: line breaks and tabs kept, every other control and format character removed, cut at `max` characters. */
export function block(x: unknown, max = BLOCK_MAX): { text: string; cut: boolean } {
  const raw = typeof x === "string" ? x : "";
  const text = raw.replace(/\r\n?/g, "\n").replace(/[\u2028\u2029]/g, "\n").replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}]/gu, (c) => (c === "\n" || c === "\t" ? c : ""));
  const chars = [...text];
  return chars.length > max ? { text: chars.slice(0, max).join(""), cut: true } : { text, cut: false };
}

/** A plain token: what may stand as an id, a section or a platform name and be placed on a command line when the module itself listed it. */
export const PLAIN_TOKEN = /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,99}$/;
export const isPlainToken = (x: unknown): x is string => typeof x === "string" && PLAIN_TOKEN.test(x);
