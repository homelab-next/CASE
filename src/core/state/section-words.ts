// The words of a loop's named sections, which the page may import (src/core/sections.ts holds the rule). Pure and browser safe.

/** The section code builds from the cited cards; a model or a person never writes it. */
export const SOURCES_SECTION = "sources";
/** The heading a section is rendered under: its id in words. */
export const sectionTitle = (id: string): string => { const words = id.replace(/_/g, " "); return words.charAt(0).toUpperCase() + words.slice(1); };
/** The one way an omission is said, in verify, the product's page and Markdown, and the case list. */
export const omittedLine = (ids: readonly string[]): string => `sections omitted: ${ids.join(", ")}`;
