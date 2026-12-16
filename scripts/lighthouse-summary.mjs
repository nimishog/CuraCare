// Markdown table of Lighthouse CI scores (lighthouse-report/manifest.json).
//   node scripts/lighthouse-summary.mjs <manifest.json>
import { readFileSync } from 'node:fs';

const runs = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const score = (v) => (v === undefined || v === null ? '—' : Math.round(v * 100));
const lines = ['### Lighthouse (desktop, production builds)', '', '| Page | Performance | Accessibility | Best practices | SEO |', '|---|---|---|---|---|'];
for (const r of runs) {
  const s = r.summary ?? {};
  lines.push(`| ${r.url} | ${score(s.performance)} | ${score(s.accessibility)} | ${score(s['best-practices'])} | ${score(s.seo)} |`);
}
console.log(lines.join('\n'));
