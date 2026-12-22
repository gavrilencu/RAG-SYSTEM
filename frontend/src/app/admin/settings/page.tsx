"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Brain, KeyRound, Layers, MessageSquareQuote, Search, SlidersHorizontal } from "lucide-react";
import { api, type Settings } from "@/lib/api";
import { PageTitle } from "@/components/admin/AdminShell";
import { Button, Card, CardHeader, Field, Input, Switch, Textarea, toast } from "@/components/ui";

const DEFAULT_PROMPT =
  "Ești un asistent enterprise care răspunde STRICT pe baza contextului furnizat.\n- Răspunde concis și structurat, în limba întrebării.\n- Citează sursele folosite între paranteze drepte, ex. [1] sau [2].\n- Dacă informația nu se află în context, spune clar că nu o găsești în documente. Nu inventa.";

export default function SettingsPage() {
  const [orig, setOrig] = useState<Settings | null>(null);
  const [s, setS] = useState<Settings | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => { api<Settings>("/api/admin/settings").then((r) => { setOrig(r); setS(r); }).catch((e) => toast(e.message, "err")); }, []);
  if (!s || !orig) return <div className="h-96 animate-pulse rounded-xl bg-surface-2" />;

  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setS({ ...s, [k]: v });
  const changed = (Object.keys(s) as (keyof Settings)[]).filter((k) => JSON.stringify(s[k]) !== JSON.stringify(orig[k]));
  const needsReindex = changed.some((k) => k === "chunk_size" || k === "chunk_overlap");

  async function save() {
    if (needsReindex && !confirm("Modificarea fragmentării reindexează toate documentele. Continui?")) return;
    setSaving(true);
    try {
      const patch = Object.fromEntries(changed.map((k) => [k, s![k]]));
      const r = await api<{ settings: Settings; reindexing: boolean }>("/api/admin/settings", { method: "PUT", json: patch });
      setOrig(r.settings); setS(r.settings);
      toast(r.reindexing ? "Setări salvate. Reindexarea a pornit." : "Setări salvate și aplicate imediat.");
    } catch (e) { toast((e as Error).message, "err"); }
    setSaving(false);
  }

  return (
    <>
      <PageTitle title="Setări RAG" desc="Controlează comportamentul căutării și al generării. Modificările se aplică imediat, fără repornire." />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader icon={<Brain className="size-4" />} title="Generare" desc="Parametrii modelului de limbaj" />
          <div className="space-y-5 p-5">
            <Range label="Temperatură" hint="Mic = răspunsuri precise și consecvente. Mare = mai creativ." value={s.temperature} min={0} max={1.5} step={0.05} onChange={(v) => set("temperature", v)} />
            <div className="grid grid-cols-2 gap-4">
              <Field label="Lungime max. răspuns" hint="tokeni"><Input type="number" value={s.max_tokens} min={64} max={16384} onChange={(e) => set("max_tokens", +e.target.value)} /></Field>
              <Field label="Fereastră de context" hint="tokeni (num_ctx)"><Input type="number" value={s.num_ctx} min={1024} step={1024} onChange={(e) => set("num_ctx", +e.target.value)} /></Field>
            </div>
            <Range label="Memorie conversație" hint="Câte schimburi anterioare primește modelul (0 = fără memorie)." value={s.history_turns} min={0} max={10} step={1} onChange={(v) => set("history_turns", v)} />
            <Row title="Mod de raționament (thinking)" desc="Modelele compatibile gândesc înainte să răspundă. Calitate mai bună, dar mult mai lent.">
              <Switch checked={s.think} onChange={(v) => set("think", v)} />
            </Row>
          </div>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader icon={<Search className="size-4" />} title="Căutare" desc="Ce fragmente ajung la model" />
            <div className="space-y-5 p-5">
              <Range label="Fragmente returnate (top-k)" hint="Mai multe = context mai bogat, dar răspuns mai lent." value={s.top_k} min={1} max={15} step={1} onChange={(v) => set("top_k", v)} />
              <Row title="Căutare hibridă" desc="Combină căutarea după sens cu cea după cuvinte exacte (denumiri de carduri, coduri, furnizori).">
                <Switch checked={s.hybrid_search} onChange={(v) => set("hybrid_search", v)} />
              </Row>
              <Row title="Completează întrebările de continuare" desc="„Și pentru cardul Premium?” e transformată într-o întrebare completă înainte de căutare.">
                <Switch checked={s.rewrite_followups} onChange={(v) => set("rewrite_followups", v)} />
              </Row>
              <Row title="Întrebări sugerate după răspuns" desc="„Te-ar mai putea interesa…” — 3 întrebări generate din documentele găsite. Apar după răspuns, fără să-l întârzie.">
                <Switch checked={s.suggest_followups} onChange={(v) => set("suggest_followups", v)} />
              </Row>
              <Row title="Perioade de valabilitate" desc="Marchează tarifele în vigoare azi, expirate sau viitoare, ca asistentul să citeze valoarea actuală.">
                <Switch checked={s.date_awareness} onChange={(v) => set("date_awareness", v)} />
              </Row>
              <div>
                <div className="mb-2 text-[13px] font-medium">Reordonarea rezultatelor (reranker)</div>
                <div className="grid grid-cols-3 gap-2">
                  {([["gpu", "GPU", "bge-reranker-v2-m3 · precis, ~120 ms"], ["off", "Oprit", "doar căutarea hibridă"], ["llm", "Model chat", "experimental, +0,7 s"]] as const).map(([v, t, d]) => (
                    <button key={v} onClick={() => set("rerank_mode", v)}
                      className={`rounded-lg border px-3 py-2 text-left transition ${s.rerank_mode === v ? "border-brand bg-brand-soft/60 ring-[3px] ring-brand/15" : "border-glass-line hover:border-brand/40"}`}>
                      <div className="text-[13px] font-semibold">{t}</div><div className="text-[11.5px] text-fg-3">{d}</div>
                    </button>
                  ))}
                </div>
              </div>
              <Row title="OCR pentru PDF-uri scanate" desc="Paginile fără text (scanate) sunt recunoscute automat pe GPU. Se aplică la indexarea următoare.">
                <Switch checked={s.ocr_enabled} onChange={(v) => set("ocr_enabled", v)} />
              </Row>
              <Range label="Prag minim de relevanță" hint="Fragmentele sub acest scor sunt ignorate." value={s.min_score} min={0} max={0.9} step={0.05} onChange={(v) => set("min_score", v)} format={(v) => `${Math.round(v * 100)}%`} />
            </div>
          </Card>
          <Card>
            <CardHeader icon={<Layers className="size-4" />} title="Fragmentare documente" desc="Modificarea declanșează reindexarea" />
            <div className="grid grid-cols-2 gap-4 p-5">
              <Field label="Dimensiune fragment" hint="caractere"><Input type="number" value={s.chunk_size} min={200} max={4000} step={50} onChange={(e) => set("chunk_size", +e.target.value)} /></Field>
              <Field label="Suprapunere" hint="caractere"><Input type="number" value={s.chunk_overlap} min={0} max={1000} step={25} onChange={(e) => set("chunk_overlap", +e.target.value)} /></Field>
            </div>
          </Card>
        </div>
      </div>

      <Card className="mt-4">
        <CardHeader icon={<MessageSquareQuote className="size-4" />} title="Prompt de sistem" desc="Instrucțiunile permanente primite de model la fiecare întrebare"
          action={<Button size="sm" variant="ghost" onClick={() => set("system_prompt", DEFAULT_PROMPT)}>Restaurează implicit</Button>} />
        <div className="p-5"><Textarea rows={7} value={s.system_prompt} onChange={(e) => set("system_prompt", e.target.value)} className="font-mono text-[12.5px]" /></div>
      </Card>

      <PasswordCard />

      <div className={`sticky bottom-0 z-10 -mx-8 mt-6 flex items-center gap-3 border-t px-8 py-3.5 shadow-[0_-8px_24px_-12px_rgb(16_24_40/0.15)] transition ${changed.length ? "border-brand/30 bg-surface" : "border-line bg-surface"}`}>
        <SlidersHorizontal className="size-4 text-fg-3" />
        <span className="text-[13px] text-fg-2">
          {changed.length ? <>{changed.length} modificări nesalvate{needsReindex && <span className="text-warn"> · necesită reindexare</span>}</> : "Toate modificările sunt salvate"}
        </span>
        <div className="flex-1" />
        <Button variant="ghost" disabled={!changed.length} onClick={() => setS(orig)}>Renunță</Button>
        <Button variant="primary" disabled={!changed.length} loading={saving} onClick={save}>Salvează modificările</Button>
      </div>
    </>
  );
}

function Range({ label, hint, value, min, max, step, onChange, format }: {
  label: string; hint: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; format?: (v: number) => string;
}) {
  return (
    <div>
      <div className="mb-2 flex items-center justify-between"><span className="text-[13px] font-medium">{label}</span>
        <span className="rounded-md bg-surface-2 px-2 py-0.5 font-mono text-xs tabular-nums">{format ? format(value) : value}</span></div>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)} className="w-full accent-[var(--brand)]" />
      <p className="mt-1 text-xs text-fg-3">{hint}</p>
    </div>
  );
}

function Row({ title, desc, children }: { title: string; desc: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-4 rounded-lg border border-line bg-surface-2/50 px-4 py-3">
      <div className="flex-1"><div className="text-[13px] font-medium">{title}</div><div className="mt-0.5 text-xs text-fg-3">{desc}</div></div>
      {children}
    </div>
  );
}

function PasswordCard() {
  const [cur, setCur] = useState("");
  const [nw, setNw] = useState("");
  const [loading, setLoading] = useState(false);
  const submit = async () => {
    setLoading(true);
    try {
      await api("/api/auth/password", { method: "POST", json: { current: cur, new: nw } });
      toast("Parola a fost schimbată");
      setCur(""); setNw("");
    } catch (e) { toast((e as Error).message, "err"); }
    setLoading(false);
  };
  return (
    <Card className="mt-4">
      <div id="securitate" />
      <CardHeader icon={<KeyRound className="size-4" />} title="Securitate" desc="Parola de acces la consola de administrare" />
      <div className="flex flex-wrap items-end gap-4 p-5">
        <div className="w-60"><Field label="Parola curentă"><Input type="password" value={cur} onChange={(e) => setCur(e.target.value)} /></Field></div>
        <div className="w-60"><Field label="Parola nouă" hint="minim 8 caractere"><Input type="password" value={nw} onChange={(e) => setNw(e.target.value)} /></Field></div>
        <Button className="mb-6" onClick={submit} loading={loading} disabled={!cur || nw.length < 8}>Schimbă parola</Button>
      </div>
    </Card>
  );
}
