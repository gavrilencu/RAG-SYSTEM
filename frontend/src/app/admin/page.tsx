"use client";

import { useEffect, useState } from "react";
import { Activity, Database, FileStack, Gauge, MessageSquareText, Zap } from "lucide-react";
import { api, fmtBytes, fmtMs, fmtTime, type Stats } from "@/lib/api";
import { PageTitle } from "@/components/admin/AdminShell";
import { Card, CardHeader, Empty, cx } from "@/components/ui";
import { CountUp, Tilt } from "@/components/fx";

export default function Dashboard() {
  const [s, setS] = useState<Stats | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    const load = () => api<Stats>("/api/admin/stats").then(setS).catch((e) => setErr(e.message));
    load();
    const t = setInterval(load, 10000);
    return () => clearInterval(t);
  }, []);

  if (err) return <p className="text-err">{err}</p>;
  if (!s) return <div className="h-96 animate-pulse rounded-xl bg-surface-2" />;

  const kpis = [
    { label: "Interogări totale", value: <CountUp value={s.queries_total} />, sub: `${s.queries_today} astăzi`, icon: MessageSquareText, tint: "from-blue-500 to-indigo-500" },
    { label: "Timp până la primul token", value: <CountUp value={s.avg_first_token_ms} suffix=" ms" />, sub: `căutare ${fmtMs(s.avg_retrieval_ms)} în medie`, icon: Zap, tint: "from-amber-400 to-orange-500" },
    { label: "Viteză generare", value: s.avg_tokens_per_sec ? <CountUp value={s.avg_tokens_per_sec} decimals={1} suffix=" tok/s" /> : "—", sub: `răspuns complet ${fmtMs(s.avg_total_ms)}`, icon: Gauge, tint: "from-emerald-400 to-teal-500" },
    { label: "Bază de cunoștințe", value: <><CountUp value={s.documents} /> documente</>, sub: `${s.chunks.toLocaleString("ro")} fragmente · ${fmtBytes(s.storage_bytes)}`, icon: Database, tint: "from-violet-500 to-fuchsia-500" },
  ];
  const max = Math.max(1, ...s.per_day.map((d) => d.count));
  const topMax = Math.max(1, ...s.top_sources.map(([, n]) => n));

  return (
    <>
      <PageTitle title="Dashboard" desc="Activitatea și performanța sistemului RAG în timp real." />

      <div className="stagger grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {kpis.map((k) => (
          <Tilt key={k.label} max={9} className="glass overflow-hidden rounded-2xl p-5 shadow-card hover:shadow-pop">
            <div className={`pointer-events-none absolute -top-10 -right-10 size-32 rounded-full bg-gradient-to-br ${k.tint} opacity-20 blur-2xl`} />
            <div className="flex items-center gap-2.5 text-[13px] text-fg-2" style={{ transform: "translateZ(20px)" }}>
              <span className={`grid size-8 place-items-center rounded-lg bg-gradient-to-br ${k.tint} text-white shadow-lg`}><k.icon className="size-4" /></span>
              {k.label}
            </div>
            <div className="mt-4 text-[28px] leading-none font-semibold tracking-tight tabular-nums" style={{ transform: "translateZ(30px)" }}>{k.value}</div>
            <div className="mt-2 text-xs text-fg-3">{k.sub}</div>
          </Tilt>
        ))}
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader icon={<Activity className="size-4" />} title="Interogări pe zi" desc="Ultimele 14 zile" />
          <div className="px-5 pt-6 pb-4">
            <div className="relative flex h-48 items-end gap-[2px] border-b border-line">
              {[0.5, 1].map((f) => (
                <div key={f} className="pointer-events-none absolute inset-x-0 border-t border-dashed border-line" style={{ bottom: `${f * 100}%` }}>
                  <span className="absolute -top-2 -left-0.5 -translate-x-full pr-2 text-[10.5px] text-fg-3 tabular-nums">{Math.round(max * f)}</span>
                </div>
              ))}
              {s.per_day.map((d) => (
                <div key={d.day} className="group relative flex h-full flex-1 items-end justify-center">
                  <div className="w-full max-w-7 rounded-t-[4px] bg-gradient-to-t from-brand to-violet-500 transition-opacity group-hover:opacity-80"
                    style={{ height: d.count ? `${Math.max(2, (d.count / max) * 100)}%` : 0 }} />
                  <div className="pointer-events-none absolute bottom-full mb-1 hidden rounded-md border border-line bg-surface px-2 py-1 text-[11.5px] whitespace-nowrap shadow-pop group-hover:block">
                    <b className="tabular-nums">{d.count}</b> <span className="text-fg-3">interogări · {new Date(d.day).toLocaleDateString("ro-RO", { day: "numeric", month: "short" })}</span>
                  </div>
                </div>
              ))}
            </div>
            <div className="mt-2 flex gap-[2px] text-[10.5px] text-fg-3">
              {s.per_day.map((d, i) => (
                <span key={d.day} className="flex-1 text-center tabular-nums">{i % 2 === 1 ? new Date(d.day).getDate() : ""}</span>
              ))}
            </div>
          </div>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader icon={<FileStack className="size-4" />} title="Cele mai citate documente" desc="După numărul de răspunsuri în care apar" />
          <div className="space-y-3.5 p-5">
            {s.top_sources.length === 0 && <p className="py-8 text-center text-[13px] text-fg-3">Nicio interogare încă.</p>}
            {s.top_sources.map(([name, n]) => (
              <div key={name}>
                <div className="mb-1 flex justify-between gap-3 text-[13px]"><span className="truncate" title={name}>{name}</span><span className="text-fg-2 tabular-nums">{n}</span></div>
                <div className="h-1.5 overflow-hidden rounded-full bg-surface-2"><div className="h-full rounded-full bg-brand" style={{ width: `${(n / topMax) * 100}%` }} /></div>
              </div>
            ))}
          </div>
        </Card>
      </div>

      <Card className="mt-4">
        <CardHeader icon={<MessageSquareText className="size-4" />} title="Interogări recente" desc="Jurnalul ultimelor întrebări adresate asistentului" />
        {s.recent.length === 0 ? (
          <Empty icon={<MessageSquareText className="size-5" />} title="Nicio interogare" desc="Întrebările utilizatorilor vor apărea aici." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="border-b border-line text-left text-xs text-fg-3">
                  <th className="px-5 py-2.5 font-medium">Întrebare</th>
                  <th className="px-3 py-2.5 font-medium">Model</th>
                  <th className="px-3 py-2.5 font-medium">Surse</th>
                  <th className="px-3 py-2.5 text-right font-medium">Primul token</th>
                  <th className="px-3 py-2.5 text-right font-medium">Total</th>
                  <th className="px-5 py-2.5 text-right font-medium">Când</th>
                </tr>
              </thead>
              <tbody>
                {s.recent.map((q, i) => (
                  <tr key={i} className="border-b border-line last:border-0 hover:bg-surface-2/60">
                    <td className="max-w-[340px] px-5 py-3"><div className="truncate font-medium" title={q.q}>{q.q}</div>
                      <div className="truncate text-xs text-fg-3" title={q.answer}>{q.answer}</div></td>
                    <td className="px-3 py-3 whitespace-nowrap text-fg-2">{q.model}</td>
                    <td className="px-3 py-3 text-fg-2 tabular-nums">{q.sources.length}</td>
                    <td className={cx("px-3 py-3 text-right tabular-nums", q.first_token_ms > 3000 ? "text-warn" : "text-fg-2")}>{fmtMs(q.first_token_ms)}</td>
                    <td className="px-3 py-3 text-right text-fg-2 tabular-nums">{fmtMs(q.total_ms)}</td>
                    <td className="px-5 py-3 text-right whitespace-nowrap text-fg-3">{fmtTime(q.ts)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
