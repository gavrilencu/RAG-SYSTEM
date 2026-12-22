"use client";

import { useEffect, useState } from "react";
import { AlertCircle, AlertTriangle, CheckCircle2, ChevronDown, Cpu, Gauge, HardDrive, MemoryStick, Server, ServerCrash, Timer, Zap } from "lucide-react";
import { api, fmtBytes, fmtMs, type Monitoring } from "@/lib/api";
import { PageTitle } from "@/components/admin/AdminShell";
import { LineChart } from "@/components/admin/LineChart";
import { Badge, Card, CardHeader, cx } from "@/components/ui";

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
  if (!m) return <div className="h-96 animate-pulse rounded-2xl bg-surface-2/60" />;

  const g = m.now.gpu;
  const vramPct = g ? (g.mem_used / g.mem_total) * 100 : 0;
  const diskFreePct = (m.now.disk_free / m.now.disk_total) * 100;
  const errRate = m.requests.total ? (m.requests.errors_5xx / m.requests.total) * 100 : 0;
  const ft = m.chat.first_token;
  const times = m.samples.map((s) => s.ts);
  const timeFmt = win <= 3600 ? hhmm : dayhm;

  const kpis: { label: string; value: string; sub: string; icon: typeof Zap; tone: Tone }[] = [
    { label: "Primul token (p50 / p95)", value: ft.p50 == null ? "—" : `${fmtMs(ft.p50)}`, sub: ft.p95 == null ? `${m.chat.count} întrebări` : `p95 ${fmtMs(ft.p95)} · ${m.chat.count} întrebări`, icon: Zap, tone: toneOf(ft.p95 ?? 0, 3000, 8000) },
    { label: "Erori server (5xx)", value: `${errRate.toFixed(errRate && errRate < 1 ? 2 : 0)}%`, sub: `${m.requests.errors_5xx} din ${m.requests.total} cereri`, icon: ServerCrash, tone: toneOf(errRate, 1, 5) },
    { label: "GPU", value: g ? `${g.util}%` : "indisponibil", sub: g ? `${g.temp}°C · ${g.power_w} W` : "fără driver NVIDIA", icon: Cpu, tone: g ? toneOf(g.temp, 80, 88) : "warn" },
    { label: "Memorie GPU (VRAM)", value: g ? `${fmtBytes(g.mem_used)}` : "—", sub: g ? `din ${fmtBytes(g.mem_total)} · ${vramPct.toFixed(0)}%` : "", icon: MemoryStick, tone: toneOf(vramPct, 85, 95) },
    { label: "Spațiu disc (date)", value: fmtBytes(m.now.disk_free), sub: `liber · ${diskFreePct.toFixed(0)}% din ${fmtBytes(m.now.disk_total)}`, icon: HardDrive, tone: diskFreePct < 5 ? "err" : diskFreePct < 15 ? "warn" : "ok" },
  ];

  return (
    <>
      <PageTitle title="Monitorizare" desc="Latența asistentului, resursele serverului și erorile recente. Se actualizează la fiecare 5 secunde."
        action={
          <div className="flex items-center gap-1 rounded-xl border border-glass-line bg-surface/50 p-1">
            {WINDOWS.map(([w, label]) => (
              <button key={w} onClick={() => setWin(w)} className={cx("rounded-lg px-3 py-1.5 text-[13px] font-medium transition", win === w ? "bg-brand text-white" : "text-fg-2 hover:text-fg")}>{label}</button>
            ))}
          </div>
        } />

      {/* ---------- indicatori ---------- */}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {kpis.map((k) => (
          <Card key={k.label} className="p-4">
            <div className="flex items-center gap-2 text-[12.5px] text-fg-2"><k.icon className="size-4 text-brand" />{k.label}</div>
            <div className="mt-2.5 text-[24px] leading-none font-semibold tracking-tight tabular-nums">{k.value}</div>
            <div className="mt-2 flex items-center gap-1.5 text-xs text-fg-3">
              {k.tone === "ok" ? <CheckCircle2 className="size-3.5 text-ok" /> : k.tone === "warn" ? <AlertTriangle className="size-3.5 text-warn" /> : <AlertCircle className="size-3.5 text-err" />}
              <span>{k.tone === "ok" ? "Normal" : k.tone === "warn" ? "Atenție" : "Critic"}</span><span>·</span><span className="truncate">{k.sub}</span>
            </div>
          </Card>
        ))}
      </div>

      {/* ---------- latență ---------- */}
      <Card className="mt-4">
        <CardHeader icon={<Timer className="size-4" />} title="Latența asistentului — timp până la primul token"
          desc={`p50 = jumătate din răspunsuri sunt mai rapide; p95 = 95% sunt mai rapide. Căutare p50 ${fmtMs(m.chat.retrieval.p50 ?? 0)}, răspuns complet p50 ${fmtMs(m.chat.total.p50 ?? 0)}.`} />
        <div className="p-5">
          <LineChart times={m.chat.series.map((s) => s.ts)} timeFormat={timeFmt} format={(v) => fmtMs(Math.round(v))}
            series={[{ name: "p50", color: "var(--series-1)", values: m.chat.series.map((s) => s.p50) }, { name: "p95", color: "var(--series-2)", values: m.chat.series.map((s) => s.p95) }]} />
        </div>
      </Card>

      {/* ---------- resurse (ultima oră) ---------- */}
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        {([
          ["Utilizare GPU", Gauge, m.samples.map((s) => s.gpu?.util ?? null)],
          ["Memorie GPU (VRAM)", MemoryStick, m.samples.map((s) => (s.gpu ? (s.gpu.mem_used / s.gpu.mem_total) * 100 : null))],
          ["Procesor (CPU)", Cpu, m.samples.map((s) => s.cpu)],
          ["Memorie (RAM)", Server, m.samples.map((s) => s.ram)],
        ] as const).map(([title, Icon, values]) => (
          <Card key={title}>
            <CardHeader icon={<Icon className="size-4" />} title={title} desc="Ultima oră, la 5 secunde" />
            <div className="p-4">
              <LineChart height={130} times={times} timeFormat={hhmm} yMax={100} format={(v) => `${Math.round(v)}%`}
                series={[{ name: title, color: "var(--series-1)", values: [...values] }]} />
            </div>
          </Card>
        ))}
      </div>

      {/* ---------- componente ---------- */}
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader icon={<Cpu className="size-4" />} title="Modele încărcate în GPU" desc={m.ollama ? "Ollama funcționează" : "Ollama nu răspunde"} />
          <div className="divide-y divide-glass-line">
            {m.models.length === 0 && <p className="px-5 py-4 text-[13px] text-fg-3">Niciun model încărcat.</p>}
            {m.models.map((x) => (
              <div key={x.name} className="flex items-center justify-between px-5 py-2.5 text-[13px]"><span className="font-medium">{x.name}</span><span className="tabular-nums text-fg-2">{fmtBytes(x.vram)}</span></div>
            ))}
          </div>
        </Card>
        <Card>
          <CardHeader icon={<HardDrive className="size-4" />} title="Surse de date și indexare" desc="Starea sincronizărilor și documentele care nu au putut fi indexate" />
          <div className="divide-y divide-glass-line text-[13px]">
            {m.sources.length === 0 && m.indexing_errors.length === 0 && <p className="px-5 py-4 text-fg-3">Nicio sursă externă și nicio eroare de indexare.</p>}
            {m.sources.map((s) => (
              <div key={s.name} className="flex items-center gap-2 px-5 py-2.5">
                {s.state === "error" ? <AlertCircle className="size-4 text-err" /> : <CheckCircle2 className="size-4 text-ok" />}
                <span className="font-medium">{s.name}</span>
                <span className="ml-auto truncate text-fg-3">{s.state === "error" ? s.last_error : s.state === "syncing" ? "se sincronizează…" : `${s.objects} documente`}</span>
              </div>
            ))}
            {m.indexing_errors.map((x) => (
              <div key={x.name} className="flex items-center gap-2 px-5 py-2.5"><AlertCircle className="size-4 text-err" /><span className="font-medium">{x.name}</span><span className="ml-auto truncate text-err">{x.error}</span></div>
            ))}
          </div>
        </Card>
      </div>

      {/* ---------- endpoint-uri ---------- */}
      <Card className="mt-4">
        <CardHeader icon={<Timer className="size-4" />} title="Cereri API" desc="Latența până la primul octet, pe endpoint (chat-ul e măsurat separat, mai sus)" />
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead><tr className="border-b border-glass-line text-left text-xs text-fg-3">
              <th className="px-5 py-2.5 font-medium">Endpoint</th><th className="px-3 py-2.5 text-right font-medium">Cereri</th>
              <th className="px-3 py-2.5 text-right font-medium">p50</th><th className="px-3 py-2.5 text-right font-medium">p95</th><th className="px-5 py-2.5 text-right font-medium">Erori 5xx</th>
            </tr></thead>
            <tbody>
              {m.endpoints.slice(0, 15).map((e) => (
                <tr key={e.route} className="border-b border-glass-line last:border-0">
                  <td className="px-5 py-2 font-mono text-[12px]">{e.route}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{e.count}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-fg-2">{e.p50 == null ? "—" : fmtMs(e.p50)}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-fg-2">{e.p95 == null ? "—" : fmtMs(e.p95)}</td>
                  <td className="px-5 py-2 text-right tabular-nums">{e.errors ? <Badge tone="err">{e.errors}</Badge> : <span className="text-fg-3">0</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* ---------- erori ---------- */}
      <Card className="mt-4">
        <CardHeader icon={<AlertCircle className="size-4" />} title="Erori recente" desc="Din API, chat, indexare, sincronizări și Ollama (de la ultima pornire a serverului)" />
        {m.errors.length === 0 ? (
          <p className="flex items-center gap-2 px-5 py-5 text-[13px] text-fg-2"><CheckCircle2 className="size-4 text-ok" /> Nicio eroare înregistrată.</p>
        ) : (
          <div className="divide-y divide-glass-line">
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
    <div className="px-5 py-2.5 text-[13px]">
      <button onClick={() => e.detail && setOpen(!open)} className="flex w-full items-center gap-3 text-left">
        <span className="w-28 shrink-0 tabular-nums text-fg-3">{dayhm(e.ts)}</span>
        <Badge tone="err">{e.source}</Badge>
        <span className="flex-1 truncate">{e.message}</span>
        {e.detail && <ChevronDown className={cx("size-4 text-fg-3 transition", open && "rotate-180")} />}
      </button>
      {open && <pre className="mt-2 max-h-64 overflow-auto rounded-lg bg-surface-2/70 p-3 font-mono text-[11px] text-fg-2">{e.detail}</pre>}
    </div>
  );
}
