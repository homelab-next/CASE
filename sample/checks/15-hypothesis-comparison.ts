// A form check: JSON on standard input, one JSON object on standard output. It judges form only and calls nothing.
// The workbench computes what is wrong (src/core/senior.ts, the same code verify uses) and hands it in as senior.hypotheses; this script reports it.
const input = JSON.parse(await Bun.stdin.text());
const facts: string[] | undefined = input.senior?.hypotheses;
const findings = facts === undefined
  ? [{ where: "hypotheses", message: "the facts this check reports were not given to it" }]
  : facts.map((message) => ({ where: "hypotheses", message }));
console.log(JSON.stringify({ pass: findings.length === 0, findings }));
