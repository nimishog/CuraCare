import { useState } from 'react';
import { Table2, BarChart3 } from 'lucide-react';
import { cn } from './cn.js';
import { Card } from './primitives.jsx';
import { DataTable } from './data.jsx';

// Rounded, even maximum so the mid tick is a whole number (counts never show "3.5").
const niceMax = (v) => {
  if (v <= 4) return 4;
  const step = 10 ** Math.floor(Math.log10(v));
  const max = Math.ceil(v / step) * step;
  return max % 2 ? max + 1 : max;
};

/**
 * Single-series column chart (counts over time). One hue, no legend (the title
 * names the series), recessive grid, 4px rounded tops on the baseline, 2px gaps,
 * a hover tooltip per column, and a table view for screen readers / exact values.
 */
export function ColumnChart({ title, subtitle, data, valueKey, valueLabel, formatX }) {
  const [asTable, setAsTable] = useState(false);
  const [hover, setHover] = useState(null);
  const max = niceMax(Math.max(0, ...data.map((d) => d[valueKey])));
  const ticks = [max, max / 2, 0];
  const peak = data.reduce((best, d, i) => (d[valueKey] > (data[best]?.[valueKey] ?? -1) ? i : best), 0);

  return (
    <Card>
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold text-fg">{title}</h3>
          {subtitle && <p className="text-sm text-muted">{subtitle}</p>}
        </div>
        <button
          onClick={() => setAsTable(!asTable)}
          className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-line px-2.5 py-1 text-xs text-muted hover:text-fg"
          aria-pressed={asTable}
        >
          {asTable ? <BarChart3 className="size-3.5" /> : <Table2 className="size-3.5" />} {asTable ? 'Chart' : 'Table'}
        </button>
      </div>

      {asTable ? (
        <DataTable rowKey="x" rows={data.map((d) => ({ x: d.day, label: formatX(d.day), v: d[valueKey] }))}
          columns={[{ key: 'label', header: 'Day' }, { key: 'v', header: valueLabel, className: 'text-right tabular-nums' }]} />
      ) : (
        <div className="relative flex gap-2 pt-5" role="img" aria-label={`${title}: column chart, ${data.length} days`}>
          {/* y axis labels */}
          <div className="flex h-48 flex-col justify-between pb-0 text-right text-[11px] text-muted tabular-nums">
            {ticks.map((t) => <span key={t} className="-translate-y-1/2 leading-none first:translate-y-0 last:translate-y-0">{t}</span>)}
          </div>
          <div className="relative flex-1">
            {/* recessive grid */}
            <div className="pointer-events-none absolute inset-x-0 top-0 flex h-48 flex-col justify-between">
              {ticks.map((t) => <div key={t} className={cn('border-t', t === 0 ? 'border-line' : 'border-line/40 border-dashed')} />)}
            </div>
            <div className="relative flex h-48 items-end gap-[2px]">
              {data.map((d, i) => {
                const v = d[valueKey];
                return (
                  <div
                    key={d.day}
                    className="relative flex h-full flex-1 cursor-default items-end"
                    onMouseEnter={() => setHover(i)}
                    onMouseLeave={() => setHover(null)}
                  >
                    <div
                      className={cn('w-full rounded-t-[4px] bg-chart transition-opacity', hover !== null && hover !== i && 'opacity-50')}
                      style={{ height: `${(v / max) * 100}%`, minHeight: v > 0 ? 2 : 0 }}
                    />
                    {i === peak && v > 0 && hover === null && (
                      <span className="absolute left-1/2 -translate-x-1/2 text-[11px] font-medium text-fg tabular-nums" style={{ bottom: `calc(${(v / max) * 100}% + 4px)` }}>{v}</span>
                    )}
                    {hover === i && (
                      <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 -translate-x-1/2 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs whitespace-nowrap shadow-lg">
                        <p className="text-muted">{formatX(d.day)}</p>
                        <p className="font-semibold text-fg tabular-nums">{v} {valueLabel.toLowerCase()}</p>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="mt-2 flex justify-between text-[11px] text-muted">
              <span>{formatX(data[0]?.day)}</span>
              <span>{formatX(data[Math.floor(data.length / 2)]?.day)}</span>
              <span>{formatX(data.at(-1)?.day)}</span>
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}

/** Ranked horizontal bars with direct value labels (one hue). */
export function RankedBars({ title, subtitle, data, labelKey, valueKey }) {
  const max = Math.max(1, ...data.map((d) => d[valueKey]));
  return (
    <Card>
      <h3 className="font-semibold text-fg">{title}</h3>
      {subtitle && <p className="text-sm text-muted">{subtitle}</p>}
      <div className="mt-4 space-y-2.5">
        {data.length === 0 && <p className="py-6 text-center text-sm text-muted">No data yet.</p>}
        {data.map((d) => (
          <div key={d[labelKey]} className="grid grid-cols-[8.5rem_1fr_2.5rem] items-center gap-3 text-sm" title={`${d[labelKey]}: ${d[valueKey]}`}>
            <span className="truncate text-fg">{d[labelKey]}</span>
            <div className="h-3 rounded-r-[4px] bg-chart" style={{ width: `${(d[valueKey] / max) * 100}%`, minWidth: 2 }} />
            <span className="text-right text-muted tabular-nums">{d[valueKey]}</span>
          </div>
        ))}
      </div>
    </Card>
  );
}
