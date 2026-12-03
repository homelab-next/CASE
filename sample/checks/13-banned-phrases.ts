// A form check: JSON on standard input, one JSON object on standard output. It judges form only and calls nothing.
// SAMPLE LIST, THE OWNER'S TO REPLACE (hedges that say nothing the likelihood terms do not). The fold rule: ASCII A to Z are read as lower case and a run of spaces, tabs and line breaks as one space; nothing else is folded (a lookalike
// letter is a different word). A phrase counts only as whole words: not preceded or followed by a letter or a digit. Looked for in summary, assessment, alternatives, gaps_and_limits and each finding's statement.
const input = JSON.parse(await Bun.stdin.text());
const product = input.draft.product;
const findings: { where: string; message: string }[] = [];
const BANNED = ["arguably", "cannot be ruled out", "in some ways", "it is possible that", "it seems", "may or may not", "needless to say"];
const fold = (s: string): string => s.replace(/[A-Z]/g, (c) => c.toLowerCase()).replace(/[ \t\r\n]+/g, " ");
const texts: [string, string][] = [
  ["summary", product.summary], ["assessment", product.assessment], ["alternatives", product.alternatives], ["gaps_and_limits", product.gaps_and_limits],
  ...product.key_findings.map((f: { id: string; statement: string }): [string, string] => [f.id, f.statement]),
];
for (const [where, text] of texts) {
  const read = fold(text);
  for (const phrase of BANNED) {
    if (new RegExp(`(?<![\\p{L}\\p{N}])${phrase}(?![\\p{L}\\p{N}])`, "u").test(read)) findings.push({ where, message: `the banned phrase "${phrase}" is used: say what the evidence supports` });
  }
}
console.log(JSON.stringify({ pass: findings.length === 0, findings }));
