// A form check: JSON on standard input, one JSON object on standard output. It judges form only and calls nothing.
// SAMPLE RULE, THE OWNER'S TO REPLACE. Bottom line up front: the first sentence of `summary` (up to the first . ! or ? that is followed by white space or the end) holds at least half, rounded up, of the claim words of the
// headline finding (the first). The claim is the finding's statement without its "We assess it is <likelihood> that" lead; its words are the distinct words not in STOP (a word is letters and digits, joined by hyphens).
// Words are compared exactly after folding ASCII A to Z to lower case: no other folding, so a lookalike letter makes a different word.
const input = JSON.parse(await Bun.stdin.text());
const product = input.draft.product;
const findings: { where: string; message: string }[] = [];
const STOP = new Set(["a", "an", "and", "are", "as", "at", "be", "been", "by", "for", "from", "had", "has", "have", "in", "into", "is", "it", "its", "of", "on", "or", "that", "the", "their", "there", "these", "this", "to", "was", "were", "will", "with"]);
const fold = (s: string): string => s.replace(/[A-Z]/g, (c) => c.toLowerCase());
const words = (s: string): string[] => fold(s).match(/[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*/gu) ?? [];

const head = product.key_findings[0];
if (head !== undefined) {
  const summary = product.summary.trim();
  if (summary === "") findings.push({ where: "summary", message: "the summary is empty: it opens with the headline judgment" });
  else {
    const first = /^[\s\S]*?[.!?](?=\s|$)/.exec(summary)?.[0] ?? summary;
    const claim = head.statement.replace(/^We [a-z]+ it is [a-z ]+? that /, "");
    const all = [...new Set(words(claim))];
    const content = all.filter((w) => !STOP.has(w));
    const want = content.length > 0 ? content : all;
    const have = new Set(words(first));
    const held = want.filter((w) => have.has(w)).length;
    const need = Math.ceil(want.length / 2);
    if (held < need) findings.push({ where: "summary", message: `the first sentence does not state the headline judgment: it holds ${held} of the ${want.length} claim words of ${head.id} and needs ${need}` });
  }
}
console.log(JSON.stringify({ pass: findings.length === 0, findings }));
