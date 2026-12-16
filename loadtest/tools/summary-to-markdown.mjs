// Renders a k6 --summary-export JSON file as a Markdown table (for the GitHub
// job summary). Aggregates only: no tokens or IDs.
//   node loadtest/tools/summary-to-markdown.mjs <summary.json> [title]
import { readFileSync } from 'node:fs';

const [file, title = 'k6 results'] = process.argv.slice(2);
const { metrics } = JSON.parse(readFileSync(file, 'utf8'));
const ms = (v) => (v === undefined ? '' : `${v.toFixed(1)} ms`);

const lines = [`### ${title}`, ''];
const totals = [
  ['Requests', metrics.http_reqs && `${metrics.http_reqs.count} (${metrics.http_reqs.rate.toFixed(1)}/s)`],
  ['Failed requests', metrics.http_req_failed && `${(metrics.http_req_failed.value * 100).toFixed(2)}%`],
  ['Checks passed', metrics.checks && `${(metrics.checks.value * 100).toFixed(2)}%`],
  ['Dropped iterations', metrics.dropped_iterations?.count ?? 0],
  ['WebSocket sessions', metrics.ws_sessions?.count],
  ['Alerts received', metrics.alerts_received?.count],
].filter(([, v]) => v !== undefined);
lines.push('| | |', '|---|---|', ...totals.map(([k, v]) => `| ${k} | ${v} |`), '');

const trends = Object.entries(metrics)
  .filter(([name, m]) => m['p(95)'] !== undefined && (/^http_req_duration/.test(name) || /_ms$|^ws_connecting$/.test(name)))
  .sort(([a], [b]) => a.localeCompare(b));
lines.push('| Metric | median | p95 | p99 | max |', '|---|---|---|---|---|');
for (const [name, m] of trends) lines.push(`| \`${name}\` | ${ms(m.med)} | ${ms(m['p(95)'])} | ${ms(m['p(99)'])} | ${ms(m.max)} |`);
console.log(lines.join('\n'));
