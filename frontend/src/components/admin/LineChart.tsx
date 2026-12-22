"use client";

import { useEffect, useMemo, useRef, useState } from "react";

export type Series = { name: string; color: string; values: (number | null)[] };

/** Grafic de linie SVG: o singură axă, grilă discretă, linii de 2px, cursor + tooltip la hover,
 *  etichete directe la capătul liniilor (≤ 4 serii) și legendă pentru ≥ 2 serii. */
export function LineChart({ times, series, height = 180, yMax, format = (v) => String(Math.round(v)), timeFormat }: {
  times: number[]; series: Series[]; height?: number; yMax?: number;
  format?: (v: number) => string; timeFormat: (t: number) => string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [W, setW] = useState(640);                       // lățimea reală în pixeli (text nedeformat)
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.max(200, el.clientWidth)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = height, L = 44, R = series.length > 1 ? 56 : 12, T = 10, B = 22;
  const max = useMemo(() => {
    const m = Math.max(0, ...series.flatMap((s) => s.values.filter((v): v is number => v != null)));
    return yMax ?? (m <= 0 ? 1 : niceMax(m));
  }, [series, yMax]);
  const n = times.length;
  const x = (i: number) => L + (n <= 1 ? 0 : (i / (n - 1)) * (W - L - R));
  const y = (v: number) => T + (1 - v / max) * (H - T - B);
  const path = (vals: (number | null)[]) => {
    let d = "", pen = false;
    vals.forEach((v, i) => {
      if (v == null) { pen = false; return; }
      d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };
  const onMove = (e: React.PointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    setHover(n ? Math.max(0, Math.min(n - 1, Math.round(((px - L) / (W - L - R)) * (n - 1)))) : null);
  };
  const lastIdx = (vals: (number | null)[]) => { for (let i = vals.length - 1; i >= 0; i--) if (vals[i] != null) return i; return -1; };
  const empty = series.every((s) => s.values.every((v) => v == null));

  return (
    <div>
      {series.length > 1 && (
        <div className="mb-2 flex flex-wrap gap-4 text-[12px] text-fg-2">
          {series.map((s) => <span key={s.name} className="flex items-center gap-1.5"><span className="h-0.5 w-4 rounded" style={{ background: s.color }} />{s.name}</span>)}
        </div>
      )}
      <div ref={box} className="relative" onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
        <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="block" role="img">
          {[0, 0.5, 1].map((f) => (
            <g key={f}>
              <line x1={L} x2={W - R} y1={y(max * f)} y2={y(max * f)} stroke="var(--line)" strokeDasharray={f ? "3 4" : undefined} />
              <text x={L - 6} y={y(max * f) + 3.5} textAnchor="end" fontSize="10" fill="var(--fg-3)">{format(max * f)}</text>
            </g>
          ))}
          {n > 1 && [0, Math.floor((n - 1) / 2), n - 1].map((i) => (
            <text key={i} x={x(i)} y={H - 6} textAnchor={i === 0 ? "start" : i === n - 1 ? "end" : "middle"} fontSize="10" fill="var(--fg-3)">{timeFormat(times[i])}</text>
          ))}
          {series.map((s) => <path key={s.name} d={path(s.values)} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />)}
          {/* puncte izolate (fără vecini) — altfel nu s-ar vedea nicio linie */}
          {series.map((s) => s.values.map((v, i) => v != null && s.values[i - 1] == null && s.values[i + 1] == null && (
            <circle key={`${s.name}-${i}`} cx={x(i)} cy={y(v)} r={4} fill={s.color} stroke="var(--surface)" strokeWidth={2} />
          )))}
          {series.length > 1 && series.map((s) => {
            const i = lastIdx(s.values);
            return i < 0 ? null : <text key={s.name} x={x(i) + 6} y={y(s.values[i]!) + 3.5} fontSize="10.5" fontWeight="600" fill="var(--fg-2)">{s.name}</text>;
          })}
          {hover != null && (
            <g>
              <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} stroke="var(--fg-3)" strokeWidth={1} />
              {series.map((s) => s.values[hover] != null && (
                <circle key={s.name} cx={x(hover)} cy={y(s.values[hover]!)} r={4} fill={s.color} stroke="var(--surface)" strokeWidth={2} />
              ))}
            </g>
          )}
        </svg>
        {empty && <div className="absolute inset-0 grid place-items-center text-[12.5px] text-fg-3">Nu există date în acest interval</div>}
        {hover != null && !empty && (
          <div className="pointer-events-none absolute top-1 z-10 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-[11.5px] shadow-pop"
            style={{ left: `${(x(hover) / W) * 100}%`, transform: `translateX(${x(hover) > W / 2 ? "calc(-100% - 10px)" : "10px"})` }}>
            <div className="mb-0.5 text-fg-3">{timeFormat(times[hover])}</div>
            {series.map((s) => (
              <div key={s.name} className="flex items-center gap-1.5 whitespace-nowrap">
                <span className="size-2 rounded-full" style={{ background: s.color }} />
                {series.length > 1 && <span className="text-fg-2">{s.name}</span>}
                <b className="tabular-nums text-fg">{s.values[hover] == null ? "—" : format(s.values[hover]!)}</b>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function niceMax(m: number) {
  const p = Math.pow(10, Math.floor(Math.log10(m)));
  return [1, 2, 2.5, 5, 10].map((k) => k * p).find((v) => v >= m * 1.1) ?? 10 * p;
}
