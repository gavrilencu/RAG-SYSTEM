"use client";

import { useEffect, useState } from "react";
import { MessageSquareText } from "lucide-react";
import { api, docName, fmtBytes, fmtMs, fmtTime, type Stats } from "@/lib/api";
import { PageTitle } from "@/components/admin/AdminShell";
import { Card, CardHeader, Empty, Skeleton, Stat, cx } from "@/components/ui";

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
  if (!s) return <Skeleton className="h-96" />;

  const max = Math.max(1, ...s.per_day.map((d) => d.count));
  const topMax = Math.max(1, ...s.top_sources.map(([, n]) => n));

  return (
    <>
      <PageTitle title="Dashboard" />

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Interogări" value={s.queries_total.toLocaleString("ro")} sub={`${s.queries_today} astăzi`} />
        <Stat label="Primul token" value={fmtMs(s.avg_first_token_ms)} sub={`căutare ${fmtMs(s.avg_retrieval_ms)}`} />
        <Stat label="Viteză generare" value={s.avg_tokens_per_sec ? `${s.avg_tokens_per_sec.toFixed(1)} tok/s` : "—"} sub={`răspuns ${fmtMs(s.avg_total_ms)}`} />
        <Stat label="Documente" value={s.documents} sub={`${s.chunks.toLocaleString("ro")} fragmente · ${fmtBytes(s.storage_bytes)}`} />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Interogări pe zi" action={<span className="text-[12px] text-fg-3">14 zile</span>} />
          <div className="px-4 pt-5 pb-3 pl-12">
            <div className="relative flex h-48 items-end gap-[3px] border-b border-line">
              {[0.5, 1].map((f) => (
                <div key={f} className="pointer-events-none absolute inset-x-0 border-t border-dashed border-line" style={{ bottom: `${f * 100}%` }}>
                  <span className="absolute -top-2 -left-0.5 -translate-x-full pr-2 text-[11px] text-fg-3 tabular-nums">{Math.round(max * f)}</span>
                </div>
              ))}
              {s.per_day.map((d) => (
                <div key={d.day} className="group relative flex h-full flex-1 items-end justify-center">
                  <div className="w-full max-w-6 rounded-t-sm bg-[var(--series-1)] group-hover:opacity-80"
                    style={{ height: d.count ? `${Math.max(2, (d.count / max) * 100)}%` : 0 }} />
                  <div className="pointer-events-none absolute bottom-full mb-1 hidden rounded-md border border-line bg-surface px-2 py-1 text-[12px] whitespace-nowrap shadow-pop group-hover:block">
                    <b className="tabular-nums">{d.count}</b> <span className="text-fg-3">· {new Date(d.day).toLocaleDateString("ro-RO", { day: "numeric", month: "short" })}</span>
                  </div>
                </div>
              ))}
            </div>
            <div className="mt-1.5 flex gap-[3px] text-[11px] text-fg-3">
              {s.per_day.map((d, i) => (
                <span key={d.day} className="flex-1 text-center tabular-nums">{i % 2 === 1 ? new Date(d.day).getDate() : ""}</span>
              ))}
            </div>
          </div>
        </Card>

        <Card>
          <CardHeader title="Documente citate" />
          <div className="space-y-3.5 p-4">
            {s.top_sources.length === 0 && <p className="py-14 text-center text-[13px] text-fg-3">Fără date</p>}
            {s.top_sources.map(([name, n]) => (
              <div key={name}>
                <div className="mb-1 flex justify-between gap-3 text-[13px]"><span className="truncate" title={name}>{docName(name)}</span><span className="text-fg-2 tabular-nums">{n}</span></div>
                <div className="h-1.5 overflow-hidden rounded-sm bg-surface-3"><div className="h-full bg-[var(--series-1)]" style={{ width: `${(n / topMax) * 100}%` }} /></div>
              </div>
            ))}
          </div>
        </Card>
      </div>

      <Card className="mt-4">
        <CardHeader title="Interogări recente" />
        {s.recent.length === 0 ? (
          <Empty icon={<MessageSquareText className="size-5" />} title="Nicio interogare" />
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr><th>Întrebare</th><th>Model</th><th className="num">Surse</th><th className="num">Primul token</th><th className="num">Total</th><th className="num">Data</th></tr>
              </thead>
              <tbody>
                {s.recent.map((q, i) => (
                  <tr key={i}>
                    <td className="max-w-[420px]"><div className="truncate font-medium" title={q.q}>{q.q}</div>
                      <div className="truncate text-[12px] text-fg-3" title={q.answer}>{q.answer}</div></td>
                    <td className="whitespace-nowrap text-fg-2">{q.model}</td>
                    <td className="num text-fg-2">{q.sources.length}</td>
                    <td className={cx("num", q.first_token_ms > 3000 ? "text-warn" : "text-fg-2")}>{fmtMs(q.first_token_ms)}</td>
                    <td className="num text-fg-2">{fmtMs(q.total_ms)}</td>
                    <td className="num whitespace-nowrap text-fg-3">{fmtTime(q.ts)}</td>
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
