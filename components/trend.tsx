"use client";

import { useId, useState } from "react";

// Stat tile: latest value, change vs the previous session, and a small
// single-series sparkline (history in a recessive gray, the latest point in
// the accent). Hover or keyboard focus on a point shows its date and value;
// the same numbers are available as a table.

export type TrendDatum = { label: string; value: number | null; demo?: boolean };

const W = 280;
const H = 64;
const PAD = { l: 6, r: 10, t: 10, b: 8 };

export function TrendTile({
  title,
  unit,
  data,
  lowerIsBetter = true,
  fmt = (v: number) => String(v),
  note,
}: {
  title: string;
  unit: string;
  data: TrendDatum[];
  lowerIsBetter?: boolean;
  fmt?: (v: number) => string;
  note?: string;
}) {
  const pts = data.filter((d): d is TrendDatum & { value: number } => d.value !== null);
  const [hover, setHover] = useState<number | null>(null);
  const tableId = useId();
  if (pts.length < 2) return null;

  const latest = pts[pts.length - 1];
  const prev = pts[pts.length - 2];
  const diff = Math.round((latest.value - prev.value) * 10) / 10;
  const better = diff === 0 ? null : diff < 0 === lowerIsBetter;
  const max = Math.max(...pts.map((p) => p.value), 0.1);
  const x = (i: number) => PAD.l + (i * (W - PAD.l - PAD.r)) / (pts.length - 1);
  const y = (v: number) => PAD.t + (1 - v / max) * (H - PAD.t - PAD.b);
  const path = pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(" ");
  const h = hover !== null ? pts[hover] : null;

  return (
    <section className="rounded-2xl border border-line bg-card p-4" aria-label={title}>
      <p className="text-base font-semibold text-muted">{title}</p>
      <div className="mt-1 flex items-baseline gap-3">
        <span className="text-3xl font-semibold tabular-nums text-ink">
          {fmt(latest.value)}
          <span className="ml-1 text-base font-normal text-muted">{unit}</span>
        </span>
        {better !== null && (
          <span className={`text-base font-semibold ${better ? "text-good" : "text-bad"}`}>
            <span aria-hidden>{diff < 0 ? "▼" : "▲"}</span> {fmt(Math.abs(diff))} {better ? "better" : "worse"}
            <span className="font-normal text-muted"> vs previous session</span>
          </span>
        )}
        {better === null && <span className="text-base text-muted">same as previous session</span>}
      </div>

      <div className="relative mt-2">
        <svg viewBox={`0 0 ${W} ${H}`} className="h-16 w-full overflow-visible" role="img" aria-label={`${title}, last ${pts.length} sessions`} aria-describedby={tableId}>
          {/* baseline */}
          <line x1={PAD.l} x2={W - PAD.r} y1={H - PAD.b} y2={H - PAD.b} stroke="var(--color-line)" strokeWidth={1} />
          {h && hover !== null && <line x1={x(hover)} x2={x(hover)} y1={PAD.t - 4} y2={H - PAD.b} stroke="var(--color-line)" strokeWidth={1} />}
          <path d={path} fill="none" stroke="#8a8f98" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
          {pts.map((p, i) => {
            const last = i === pts.length - 1;
            const active = hover === i;
            return (
              <g key={i}>
                {(last || active) && (
                  <circle cx={x(i)} cy={y(p.value)} r={4.5} fill={last ? "var(--color-brand)" : "#8a8f98"} stroke="var(--color-card)" strokeWidth={2} />
                )}
                {/* hit target, wider than the mark */}
                <rect
                  x={x(i) - (W - PAD.l - PAD.r) / (pts.length - 1) / 2}
                  y={0}
                  width={(W - PAD.l - PAD.r) / (pts.length - 1)}
                  height={H}
                  fill="transparent"
                  tabIndex={0}
                  aria-label={`${p.label}: ${fmt(p.value)} ${unit}`}
                  onPointerEnter={() => setHover(i)}
                  onPointerLeave={() => setHover(null)}
                  onFocus={() => setHover(i)}
                  onBlur={() => setHover(null)}
                  className="outline-none"
                />
              </g>
            );
          })}
        </svg>
        {h && hover !== null && (
          <div
            className="pointer-events-none absolute -top-9 rounded-lg border border-line bg-card px-2 py-1 text-sm whitespace-nowrap shadow-sm"
            style={{ left: `${(x(hover) / W) * 100}%`, transform: "translateX(-50%)" }}
            role="status"
          >
            <span className="text-muted">{h.label}</span> <span className="font-semibold tabular-nums">{fmt(h.value)} {unit}</span>
            {h.demo && <span className="text-muted"> · demo</span>}
          </div>
        )}
      </div>
      <div className="mt-1 flex justify-between text-xs text-muted">
        <span>{pts[0].label}</span>
        <span>{latest.label}</span>
      </div>
      {note && <p className="mt-2 text-sm text-muted">{note}</p>}

      <details className="mt-2 text-sm">
        <summary className="min-h-8 cursor-pointer text-brand">Show as table</summary>
        <table id={tableId} className="mt-1 w-full text-left">
          <thead>
            <tr className="text-muted">
              <th className="py-1 font-semibold">Session</th>
              <th className="py-1 text-right font-semibold">{unit}</th>
            </tr>
          </thead>
          <tbody>
            {pts.map((p, i) => (
              <tr key={i} className="border-t border-line">
                <td className="py-1">
                  {p.label}
                  {p.demo ? " (demo)" : ""}
                </td>
                <td className="py-1 text-right tabular-nums">{fmt(p.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}
