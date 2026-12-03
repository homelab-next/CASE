// A form check: JSON on standard input, one JSON object on standard output. It judges form only and calls nothing.
// SAMPLE CAPS, THE OWNER'S TO REPLACE: the most characters (UTF-16 units) of each of the product's text sections.
const input = JSON.parse(await Bun.stdin.text());
const product = input.draft.product;
const findings: { where: string; message: string }[] = [];
const CAPS: [string, number][] = [["summary", 600], ["assessment", 4000], ["alternatives", 1500], ["gaps_and_limits", 2000]];
for (const [field, cap] of CAPS) {
  const n = product[field].length;
  if (n > cap) findings.push({ where: field, message: `${field} is ${n} characters; the most is ${cap}` });
}
console.log(JSON.stringify({ pass: findings.length === 0, findings }));
