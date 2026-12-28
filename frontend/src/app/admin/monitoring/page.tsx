"use client";

import { useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";
import { api, fmtBytes, fmtMs, type Monitoring } from "@/lib/api";
import { PageTitle } from "@/components/admin/AdminShell";
import { LineChart } from "@/components/admin/LineChart";
import { Load } from "@/components/admin/Load";
import { Badge, Card, CardHeader, Segmented, Skeleton, Stat, cx } from "@/components/ui";

const WINDOWS = [[3600, "1 oră"], [86400, "24 ore"], [7 * 86400, "7 zile"]] as const;
const hhmm = (t: number) => new Date(t * 1000).toLocaleTimeString("ro-RO", { hour: "2-digit", minute: "2-digit" });
const dayhm = (t: number) => new Date(t * 1000).toLocaleString("ro-RO", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

type Tone = "ok" | "warn" | "err";
const toneOf = (v: number, warn: number, err: number): Tone => (v >= err ? "err" : v >= warn ? "warn" : "ok");

export default function MonitoringPage() {
  const [win, setWin] = useState<number>(3600);
  const [m, setM] = useState<Monitoring | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    const load = () => api<Monitoring>(`/api/admin/monitoring?window=${win}`).then((r) => { setM(r); setErr(""); }).catch((e) => setErr(e.message));
    const first = setTimeout(load, 0);
    const t = setInterval(load, 5000);
    return () => { clearTimeout(first); clearInterval(t); };
  }, [win]);

  if (err && !m) return <p className="text-err">{err}</p>;
  if (!m) return <Skeleton className="h-96" />;

  const g = m.now.gpu;
  const vramPct = g ? (g.mem_used / g.mem_total) * 100 : 0;
  const diskFreePct = (m.now.disk_free / m.now.disk_total) * 100;
  const errRate = m.requests.total ? (m.requests.errors_5xx / m.requests.total) * 100 : 0;
  const ft = m.chat.first_token;
  const times = m.samples.map((s) => s.ts);
  const timeFmt = win <= 3600 ? hhmm : dayhm;

  const kpis: { label: string; value: string; sub: string; tone: Tone }[] = [
    { label: "Primul token p50", value: ft.p50 == null ? "—" : fmtMs(ft.p50), sub: ft.p95 == null ? `${m.chat.count} întrebări` : `p95 ${fmtMs(ft.p95)} · ${m.chat.count} întrebări`, tone: toneOf(ft.p95 ?? 0, 3000, 8000) },
    { label: "Erori 5xx", value: `${errRate.toFixed(errRate && errRate < 1 ? 2 : 0)}%`, sub: `${m.requests.errors_5xx} din ${m.requests.total} cereri`, tone: toneOf(errRate, 1, 5) },
    { label: "GPU", value: g ? `${g.util}%` : "—", sub: g ? `${g.temp}°C · ${g.power_w} W` : "indisponibil", tone: g ? toneOf(g.temp, 80, 88) : "warn" },
    { label: "VRAM", value: g ? fmtBytes(g.mem_used) : "—", sub: g ? `din ${fmtBytes(g.mem_total)} · ${vramPct.toFixed(0)}%` : "", tone: toneOf(vramPct, 85, 95) },
    { label: "Disc liber", value: fmtBytes(m.now.disk_free), sub: `${diskFreePct.toFixed(0)}% din ${fmtBytes(m.now.disk_total)}`, tone: diskFreePct < 5 ? "err" : diskFreePct < 15 ? "warn" : "ok" },
  ];

  return (
    <>
      <PageTitle title="Monitorizare"
        action={<Segmented value={win} onChange={setWin} options={WINDOWS.map(([w, label]) => ({ value: w as number, label }))} />} />

      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
        {kpis.map((k, i) => (
          <div key={k.label} className={cx(i === 4 && "col-span-2 md:col-span-1")}><Stat label={k.label} value={k.value} sub={k.sub} tone={k.tone} /></div>
        ))}
      </div>

      <Card className="mt-4">
        <CardHeader title="Servere AI" action={<Badge tone={m.queue ? "warn" : "ok"}>{m.queue ? `${m.queue} în așteptare` : "Fără coadă"}</Badge>}
          hint="Starea fiecărui server Ollama: rol, model, cereri active, memorie GPU ocupată de modele, timp mediu de răspuns." />
        <div className="overflow-x-auto">
          <table className="data-table">
            <thead><tr><th>Server</th><th>Stare</th><th>Rol</th><th>Model de chat</th><th>Încărcare</th><th className="num">VRAM</th><th>Modele încărcate</th><th className="num">Răspunsuri</th><th className="num">Medie</th><th className="num">Erori</th></tr></thead>
            <tbody>
              {m.llm_hosts.map((h) => (
                <tr key={h.url}>
                  <td><div className="font-medium">{h.name || h.url}</div>{h.name && <div className="font-mono text-[11.5px] text-fg-3">{h.url}</div>}</td>
                  <td>{h.up ? <Badge tone="ok">Activ</Badge> : <span title={h.last_error}><Badge tone="err">Indisponibil</Badge></span>}</td>
                  <td className="whitespace-nowrap text-fg-2">{[h.chat && "Chat", h.embed && "Embedding"].filter(Boolean).join(" + ")}</td>
                  <td className="text-fg-2">{h.chat ? h.chat_model : "—"}</td>
                  <td>{h.up ? <Load active={h.active} capacity={h.capacity} /> : "—"}</td>
                  <td className="num">{h.reachable ? fmtBytes(h.vram_used || 0) : "—"}</td>
                  <td className="max-w-[260px]">
                    {h.loaded?.length ? h.loaded.map((x) => <div key={x.name} className="truncate text-[12px] text-fg-2">{x.name} <span className="text-fg-3">· {fmtBytes(x.vram)}</span></div>) : <span className="text-fg-3">—</span>}
                  </td>
                  <td className="num text-fg-2">{h.served ?? 0}</td>
                  <td className="num text-fg-2">{h.avg_ms ? fmtMs(h.avg_ms) : "—"}</td>
                  <td className="num">{h.errors ? <Badge tone="err">{h.errors}</Badge> : <span className="text-fg-3">0</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {m.gpu_worker && (
        <Card className="mt-4">
          <CardHeader title="Server GPU (reranker și OCR)" action={m.gpu_worker.ok ? <Badge tone="ok">Activ</Badge> : <Badge tone="err">Indisponibil</Badge>} />
          <table className="data-table">
            <thead><tr><th>Adresă</th><th>GPU</th><th className="num">VRAM</th><th className="num">Reordonări</th><th className="num">Medie</th><th className="num">Pagini OCR</th><th className="num">Medie</th></tr></thead>
            <tbody>
              <tr>
                <td className="font-mono text-[12.5px]">{m.gpu_worker.url}</td>
                <td className="text-fg-2">{m.gpu_worker.ok ? (m.gpu_worker.cuda ? m.gpu_worker.gpu : "Procesor (fără CUDA)") : <span className="text-err">{m.gpu_worker.error}</span>}</td>
                <td className="num">{m.gpu_worker.vram_total ? `${fmtBytes(m.gpu_worker.vram_used ?? 0)} / ${fmtBytes(m.gpu_worker.vram_total)}` : "—"}</td>
                <td className="num text-fg-2">{m.gpu_worker.requests?.rerank ?? "—"}</td>
                <td className="num text-fg-2">{m.gpu_worker.avg_ms?.rerank != null ? fmtMs(m.gpu_worker.avg_ms.rerank) : "—"}</td>
                <td className="num text-fg-2">{m.gpu_worker.requests?.ocr ?? "—"}</td>
                <td className="num text-fg-2">{m.gpu_worker.avg_ms?.ocr != null ? fmtMs(m.gpu_worker.avg_ms.ocr) : "—"}</td>
              </tr>
            </tbody>
          </table>
        </Card>
      )}

      <Card className="mt-4">
        <CardHeader title="Timp până la primul token"
          action={<span className="hidden text-[12px] text-fg-3 sm:inline">căutare p50 {fmtMs(m.chat.retrieval.p50 ?? 0)} · răspuns p50 {fmtMs(m.chat.total.p50 ?? 0)}</span>}
          hint="p50: jumătate din răspunsuri sunt mai rapide. p95: 95% din răspunsuri sunt mai rapide." />
        <div className="p-4">
          <LineChart times={m.chat.series.map((s) => s.ts)} timeFormat={timeFmt} format={(v) => fmtMs(Math.round(v))}
            series={[{ name: "p50", color: "var(--series-1)", values: m.chat.series.map((s) => s.p50) }, { name: "p95", color: "var(--series-2)", values: m.chat.series.map((s) => s.p95) }]} />
        </div>
      </Card>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        {([
          ["Utilizare GPU", m.samples.map((s) => s.gpu?.util ?? null)],
          ["Memorie GPU", m.samples.map((s) => (s.gpu ? (s.gpu.mem_used / s.gpu.mem_total) * 100 : null))],
          ["Procesor", m.samples.map((s) => s.cpu)],
          ["Memorie RAM", m.samples.map((s) => s.ram)],
        ] as const).map(([title, values]) => (
          <Card key={title}>
            <CardHeader title={title} action={<span className="text-[12px] text-fg-3">ultima oră</span>} />
            <div className="p-4">
              <LineChart height={130} times={times} timeFormat={hhmm} yMax={100} format={(v) => `${Math.round(v)}%`}
                series={[{ name: title, color: "var(--series-1)", values: [...values] }]} />
            </div>
          </Card>
        ))}
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Modele încărcate" action={<Badge tone={m.ollama ? "ok" : "err"}>{m.ollama ? "Ollama activ" : "Ollama oprit"}</Badge>} />
          <table className="data-table">
            <thead><tr><th>Model</th><th className="num">VRAM</th></tr></thead>
            <tbody>
              {m.models.length === 0 && <tr><td colSpan={2} className="text-fg-3">Niciun model încărcat</td></tr>}
              {m.models.map((x) => <tr key={x.name}><td className="font-medium">{x.name}</td><td className="num text-fg-2">{fmtBytes(x.vram)}</td></tr>)}
            </tbody>
          </table>
        </Card>
        <Card>
          <CardHeader title="Surse și indexare" />
          <table className="data-table">
            <thead><tr><th>Element</th><th>Stare</th></tr></thead>
            <tbody>
              {m.sources.length === 0 && m.indexing_errors.length === 0 && <tr><td colSpan={2} className="text-fg-3">Fără erori</td></tr>}
              {m.sources.map((s) => (
                <tr key={s.name}>
                  <td className="font-medium">{s.name}</td>
                  <td className="max-w-[280px] truncate">{s.state === "error" ? <span className="text-err">{s.last_error}</span> : s.state === "syncing" ? "Sincronizare…" : <span className="text-fg-2">{s.objects} documente</span>}</td>
                </tr>
              ))}
              {m.indexing_errors.map((x) => (
                <tr key={x.name}><td className="font-medium">{x.name}</td><td className="max-w-[280px] truncate text-err">{x.error}</td></tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>

      <Card className="mt-4">
        <CardHeader title="Cereri API" />
        <div className="overflow-x-auto">
          <table className="data-table">
            <thead><tr><th>Endpoint</th><th className="num">Cereri</th><th className="num">p50</th><th className="num">p95</th><th className="num">Erori 5xx</th></tr></thead>
            <tbody>
              {m.endpoints.slice(0, 15).map((e) => (
                <tr key={e.route}>
                  <td className="font-mono text-[12px]">{e.route}</td>
                  <td className="num">{e.count}</td>
                  <td className="num text-fg-2">{e.p50 == null ? "—" : fmtMs(e.p50)}</td>
                  <td className="num text-fg-2">{e.p95 == null ? "—" : fmtMs(e.p95)}</td>
                  <td className="num">{e.errors ? <Badge tone="err">{e.errors}</Badge> : <span className="text-fg-3">0</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card className="mt-4">
        <CardHeader title="Erori recente" action={<span className="text-[12px] text-fg-3">{m.errors.length}</span>} />
        {m.errors.length === 0 ? (
          <p className="px-4 py-5 text-[13px] text-fg-3">Nicio eroare înregistrată</p>
        ) : (
          <div className="divide-y divide-line">
            {m.errors.map((e, i) => <ErrorRow key={i} e={e} />)}
          </div>
        )}
      </Card>
    </>
  );
}

function ErrorRow({ e }: { e: Monitoring["errors"][number] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="px-4 py-2.5 text-[13px]">
      <button onClick={() => e.detail && setOpen(!open)} className="flex w-full items-center gap-3 text-left">
        <span className="w-28 shrink-0 text-fg-3 tabular-nums">{dayhm(e.ts)}</span>
        <Badge tone="err">{e.source}</Badge>
        <span className="flex-1 truncate">{e.message}</span>
        {e.detail && <ChevronDown className={cx("size-4 text-fg-3", open && "rotate-180")} />}
      </button>
      {open && <pre className="mt-2 max-h-64 overflow-auto rounded-md border border-line bg-surface-2 p-3 font-mono text-[11px] text-fg-2">{e.detail}</pre>}
    </div>
  );
}
