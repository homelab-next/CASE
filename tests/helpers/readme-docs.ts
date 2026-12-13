import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const REPO = join(import.meta.dir, "..", "..");

/** The README alone: a short front page. */
export const README_ONLY = readFileSync(join(REPO, "README.md"), "utf8");

/** The pages the old README's sections moved to (whole), under docs/. */
export const MOVED_PAGES = [
  "about.md", "own-data.md", "the-person.md", "custody-and-cases.md", "loops.md", "memory.md", "improve.md",
  "seats.md", "handoffs.md", "triggers.md", "registers.md", "synthetic-company.md", "org-data.md", "insider-legal.md",
  "evidence.md", "effects.md", "nice-roles.md", "family-modules.md", "known-limits.md", "releases.md",
];

/** The README and every page its sections moved to, as one text: what the README used to say alone. */
export const README = [README_ONLY, ...MOVED_PAGES.map((p) => readFileSync(join(REPO, "docs", p), "utf8"))].join("\n\n");

/** The docs pages (and other files) the README links to that do not exist. */
export function missingLinks(): string[] {
  return [...README_ONLY.matchAll(/\]\(((?!https?:)[^)#\s]+)(?:#[^)\s]*)?\)/g)].map((m) => m[1]!).filter((p) => !existsSync(join(REPO, p)));
}
