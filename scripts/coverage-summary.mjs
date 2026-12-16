// Markdown summary of an lcov coverage report (for the GitHub job summary).
//   node scripts/coverage-summary.mjs <lcov.info> [title] [strip-prefix]
import { readFileSync } from 'node:fs';

const [file, title = 'Coverage', strip = ''] = process.argv.slice(2);
const files = [];
let cur;
for (const line of readFileSync(file, 'utf8').split('\n')) {
  const [key, value = ''] = line.split(/:(.*)/s);
  if (key === 'SF') cur = { name: value.replace(strip, ''), lf: 0, lh: 0, brf: 0, brh: 0, fnf: 0, fnh: 0 };
  else if (cur && ['LF', 'LH', 'BRF', 'BRH', 'FNF', 'FNH'].includes(key)) cur[key.toLowerCase()] = Number(value);
  else if (key === 'end_of_record' && cur) files.push(cur);
}

const sum = (k) => files.reduce((s, f) => s + f[k], 0);
const pct = (hit, found) => (found ? `${((hit / found) * 100).toFixed(1)}%` : '—');
const lines = [
  `### ${title}`,
  '',
  '| Lines | Branches | Functions | Files |',
  '|---|---|---|---|',
  `| ${pct(sum('lh'), sum('lf'))} | ${pct(sum('brh'), sum('brf'))} | ${pct(sum('fnh'), sum('fnf'))} | ${files.length} |`,
  '',
  '<details><summary>Least covered files</summary>',
  '',
  '| File | Lines | Branches |',
  '|---|---|---|',
  ...files
    .filter((f) => f.lf)
    .sort((a, b) => a.lh / a.lf - b.lh / b.lf)
    .slice(0, 10)
    .map((f) => `| \`${f.name}\` | ${pct(f.lh, f.lf)} | ${pct(f.brh, f.brf)} |`),
  '',
  '</details>',
];
console.log(lines.join('\n'));
