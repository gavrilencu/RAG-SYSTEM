"use client";

import { useEffect, useState } from "react";
import { ChevronDown, Eye, Lock, Plus, Trash2 } from "lucide-react";
import { api, fmtBytes, type GpuWorker, type Settings } from "@/lib/api";
import { PageTitle } from "@/components/admin/AdminShell";
import { Badge, Button, Card, CardHeader, Field, Hint, Input, Modal, Segmented, SettingRow, Skeleton, Switch, Textarea, toast } from "@/components/ui";

const DEFAULT_PROMPT =
  "- Răspunde în limba întrebării, profesionist, clar și concis.\n- Începe direct cu răspunsul; folosește liste sau tabele când informația are mai multe elemente.\n- Păstrează exact valorile, unitățile și condițiile din documente (comisioane, termene, limite).\n- Dacă întrebarea este ambiguă, răspunde pentru varianta cea mai probabilă și menționează pe scurt celelalte.";

export default function SettingsPage() {
  const [orig, setOrig] = useState<Settings | null>(null);
  const [s, setS] = useState<Settings | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => { api<Settings>("/api/admin/settings").then((r) => { setOrig(r); setS(r); }).catch((e) => toast(e.message, "err")); }, []);
  if (!s || !orig) return <Skeleton className="h-96" />;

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
      <PageTitle title="Setări RAG" />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Generare" />
          <div className="space-y-5 p-4">
            <Range label="Temperatură" hint="Valoare mică: răspunsuri precise și consecvente." value={s.temperature} min={0} max={1.5} step={0.05} onChange={(v) => set("temperature", v)} />
            <Range label="Memorie conversație" hint="Schimburi anterioare trimise modelului (0 = fără memorie)." value={s.history_turns} min={0} max={10} step={1} onChange={(v) => set("history_turns", v)} />
            <div className="grid grid-cols-2 gap-4">
              <Field label="Lungime maximă răspuns" hint="Tokeni."><Input type="number" value={s.max_tokens} min={64} max={16384} onChange={(e) => set("max_tokens", +e.target.value)} /></Field>
              <Field label="Fereastră de context" hint="Tokeni (num_ctx). Recomandat 8192."><Input type="number" value={s.num_ctx} min={1024} step={1024} onChange={(e) => set("num_ctx", +e.target.value)} /></Field>
            </div>
          </div>
        </Card>

        <Card>
          <CardHeader title="Căutare" />
          <div className="space-y-5 p-4">
            <Range label="Fragmente returnate" hint="Mai multe: context mai bogat, răspuns mai lent." value={s.top_k} min={1} max={15} step={1} onChange={(v) => set("top_k", v)} />
            <Range label="Prag minim de relevanță" hint="Fragmentele sub acest scor sunt ignorate." value={s.min_score} min={0} max={0.9} step={0.05} onChange={(v) => set("min_score", v)} format={(v) => `${Math.round(v * 100)}%`} />
            <Field label="Reordonare rezultate" hint="GPU: bge-reranker-v2-m3, precis (~120 ms). Model chat: experimental (+0,7 s).">
              <div><Segmented value={s.rerank_mode} onChange={(v) => set("rerank_mode", v)} options={[{ value: "gpu" as const, label: "GPU" }, { value: "off" as const, label: "Oprit" }, { value: "llm" as const, label: "Model chat" }]} /></div>
            </Field>
          </div>
        </Card>

        <Card>
          <CardHeader title="Funcții" />
          <div className="px-4 py-1">
            <SettingRow title="Căutare hibridă" hint="Combină căutarea după sens cu cea după termeni exacți (coduri, denumiri)."><Switch checked={s.hybrid_search} onChange={(v) => set("hybrid_search", v)} /></SettingRow>
            <SettingRow title="Completare întrebări de continuare" hint="„Și pentru cardul Premium?” devine o întrebare completă înainte de căutare."><Switch checked={s.rewrite_followups} onChange={(v) => set("rewrite_followups", v)} /></SettingRow>
            <SettingRow title="Întrebări înrudite" hint="Trei întrebări generate din documentele găsite, afișate după răspuns."><Switch checked={s.suggest_followups} onChange={(v) => set("suggest_followups", v)} /></SettingRow>
            <SettingRow title="Traducere completă a răspunsului" hint="Pornit: la o întrebare în rusă sau engleză se traduc și titlurile, termenii și formulările din documente. Dacă modelul lasă text netradus, răspunsul e tradus încă o dată (durează câteva secunde în plus). Oprit: termenii din documente pot rămâne în română."><Switch checked={s.translate_answers} onChange={(v) => set("translate_answers", v)} /></SettingRow>
            <SettingRow title="Perioade de valabilitate" hint="Marchează tarifele în vigoare, expirate sau viitoare."><Switch checked={s.date_awareness} onChange={(v) => set("date_awareness", v)} /></SettingRow>
          </div>
        </Card>

        <Card>
          <CardHeader title="Indexare" />
          <div className="space-y-4 p-4">
            <div className="grid grid-cols-2 gap-4">
              <Field label="Dimensiune fragment" hint="Caractere. Modificarea reindexează toate documentele."><Input type="number" value={s.chunk_size} min={200} max={4000} step={50} onChange={(e) => set("chunk_size", +e.target.value)} /></Field>
              <Field label="Suprapunere" hint="Caractere."><Input type="number" value={s.chunk_overlap} min={0} max={1000} step={25} onChange={(e) => set("chunk_overlap", +e.target.value)} /></Field>
            </div>
            <SettingRow title="OCR pentru PDF-uri scanate" hint="Paginile fără text sunt recunoscute automat. Se aplică la indexarea următoare."><Switch checked={s.ocr_enabled} onChange={(v) => set("ocr_enabled", v)} /></SettingRow>
          </div>
        </Card>
      </div>

      <GpuWorkerCard value={s.gpu_worker_url ?? ""} onChange={(v) => set("gpu_worker_url", v)} />

      <Instructions s={s} set={set} />

      <PasswordCard />

      {changed.length > 0 && (
        <div className="sticky bottom-4 z-10 mt-4 flex flex-wrap items-center gap-3 rounded-md border border-line bg-surface px-4 py-3 shadow-pop">
          <span className="flex-1 text-[13px] text-fg-2">
            {changed.length} modificări nesalvate{needsReindex && <span className="text-warn"> · necesită reindexare</span>}
          </span>
          <Button variant="ghost" onClick={() => setS(orig)}>Renunță</Button>
          <Button variant="primary" loading={saving} onClick={save}>Salvează</Button>
        </div>
      )}
    </>
  );
}

/** Instrucțiunile asistentului: securitate (fixă) > regulile organizației > stil. */
function Instructions({ s, set }: { s: Settings; set: <K extends keyof Settings>(k: K, v: Settings[K]) => void }) {
  const [security, setSecurity] = useState<string | null>(null);
  const [showSecurity, setShowSecurity] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const rules = s.rules ?? [];
  const setRules = (r: string[]) => set("rules", r);
  const load = (then: (r: { system: string; security: string }) => void) =>
    api<{ system: string; security: string }>("/api/admin/prompt/preview", { method: "POST", json: { system_prompt: s.system_prompt, rules } })
      .then(then).catch((e) => toast((e as Error).message, "err"));
  const add = () => { if (draft.trim()) { setRules([...rules, draft.trim()]); setDraft(""); } };

  return (
    <Card className="mt-4">
      <CardHeader title="Instrucțiuni pentru asistent" hint="Ordinea priorității: securitate, regulile organizației, stil, întrebarea utilizatorului."
        action={<Button size="sm" variant="ghost" onClick={() => load((r) => setPreview(r.system))}><Eye className="size-3.5" /> Prompt complet</Button>} />
      <div className="space-y-5 p-5">
        {/* 1. securitate — fixă */}
        <div className="rounded-md border border-line">
          <button className="flex h-11 w-full items-center gap-3 px-4 text-left" onClick={() => { if (!security) load((r) => setSecurity(r.security)); setShowSecurity(!showSecurity); }}>
            <Lock className="size-4 text-fg-3" />
            <span className="flex-1 text-[13.5px] font-medium">Reguli de securitate</span>
            <Badge>Fixe</Badge>
            <ChevronDown className={`size-4 text-fg-3 ${showSecurity ? "rotate-180" : ""}`} />
          </button>
          {showSecurity && <pre className="max-h-72 overflow-auto border-t border-line bg-surface-2 px-4 py-3 font-mono text-[12px] leading-relaxed whitespace-pre-wrap text-fg-2">{security ?? "…"}</pre>}
        </div>

        {/* 2. regulile organizației */}
        <div>
          <div className="mb-2 flex items-center gap-2">
            <span className="text-[13.5px] font-medium">Regulile organizației</span>
            <Hint text="Obligatorii la fiecare răspuns. Formulați instrucțiuni clare și verificabile („Încheie fiecare răspuns cu…”, „Nu menționa…”). O regulă nu poate slăbi regulile de securitate." />
            <span className="ml-auto text-[12px] text-fg-3 tabular-nums">{rules.length}/50</span>
          </div>
          <div className="space-y-2">
            {rules.map((r, i) => (
              <div key={i} className="flex items-start gap-2">
                <span className="mt-2 w-6 shrink-0 text-right text-xs font-semibold text-fg-3 tabular-nums">{i + 1}.</span>
                <Textarea rows={1} value={r} maxLength={1000} onChange={(e) => setRules(rules.map((x, j) => (j === i ? e.target.value : x)))} className="min-h-9 text-[13px]" />
                <Button size="icon" variant="ghost" title="Șterge regula" onClick={() => setRules(rules.filter((_, j) => j !== i))} className="hover:text-err"><Trash2 className="size-3.5" /></Button>
              </div>
            ))}
            {rules.length < 50 && (
              <div className="flex items-start gap-2">
                <span className="mt-2 w-6 shrink-0 text-right text-xs font-semibold text-fg-3 tabular-nums">{rules.length + 1}.</span>
                <Input value={draft} maxLength={1000} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()}
                  placeholder="Regulă nouă…" className="text-[13px]" />
                <Button size="icon" variant="secondary" title="Adaugă regula" onClick={add} disabled={!draft.trim()}><Plus className="size-4" /></Button>
              </div>
            )}
          </div>
        </div>

        {/* 3. stil */}
        <div>
          <div className="mb-2 flex items-center gap-2">
            <span className="text-[13.5px] font-medium">Stil și ton</span>
            <div className="flex-1" />
            <Button size="sm" variant="ghost" onClick={() => set("system_prompt", DEFAULT_PROMPT)}>Restaurează implicit</Button>
          </div>
          <Textarea rows={5} maxLength={4000} value={s.system_prompt} onChange={(e) => set("system_prompt", e.target.value)} className="font-mono text-[12.5px]" />
        </div>
      </div>

      {preview !== null && (
        <Modal title="Prompt complet" size="lg" onClose={() => setPreview(null)}>
          <pre className="font-mono text-[12px] leading-relaxed whitespace-pre-wrap text-fg-2">{preview}</pre>
        </Modal>
      )}
    </Card>
  );
}

/** Reranker + OCR: local (în backend) sau pe un serviciu GPU separat (gpu_worker.py). */
function GpuWorkerCard({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [res, setRes] = useState<GpuWorker | null>(null);
  const [busy, setBusy] = useState(false);
  const test = async () => {
    setBusy(true);
    try { setRes(await api<GpuWorker>("/api/admin/gpu-worker/test", { method: "POST", json: { url: value } })); }
    catch (e) { setRes({ url: value, ok: false, error: (e as Error).message }); }
    setBusy(false);
  };
  return (
    <Card className="mt-4">
      <CardHeader title="Procesare GPU (reranker și OCR)"
        hint="Gol: reranker-ul și OCR-ul rulează în backend. Cu adresă: rulează pe serviciul gpu_worker.py de pe o mașină cu GPU. Dacă serviciul nu răspunde, căutarea continuă fără reordonare." />
      <div className="grid gap-3 p-4 sm:grid-cols-[1fr_auto] sm:items-end">
        <Field label="Adresa serviciului GPU">
          <Input value={value} onChange={(e) => { onChange(e.target.value); setRes(null); }} placeholder="Local (în backend) · ex. http://gpu-01.banca.local:8020" className="font-mono text-[13px]" />
        </Field>
        <Button onClick={test} loading={busy} disabled={!value.trim()}>Testează</Button>
      </div>
      {res && (
        <div className={`border-t border-line px-4 py-3 text-[13px] ${res.ok ? "text-fg-2" : "text-err"}`}>
          {res.ok
            ? <>{res.cuda ? <>GPU: <b className="text-fg">{res.gpu}</b> · VRAM {fmtBytes(res.vram_used ?? 0)} din {fmtBytes(res.vram_total ?? 0)}</> : <span className="text-warn">Fără CUDA: rulează pe procesor</span>} · reordonare {res.rerank_ms} ms</>
            : res.error}
        </div>
      )}
    </Card>
  );
}

function Range({ label, hint, value, min, max, step, onChange, format }: {
  label: string; hint: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; format?: (v: number) => string;
}) {
  return (
    <div>
      <div className="mb-1.5 flex items-center gap-1.5 text-[12.5px] font-medium text-fg-2">{label}<Hint text={hint} />
        <span className="ml-auto rounded-sm border border-line bg-surface-2 px-1.5 font-mono text-[12px] text-fg tabular-nums">{format ? format(value) : value}</span></div>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)} className="w-full accent-[var(--brand)]" />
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
      <CardHeader title="Parolă administrator" />
      <div className="grid gap-4 p-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <Field label="Parola curentă"><Input type="password" value={cur} onChange={(e) => setCur(e.target.value)} /></Field>
        <Field label="Parola nouă" hint="Minim 8 caractere."><Input type="password" value={nw} onChange={(e) => setNw(e.target.value)} /></Field>
        <Button onClick={submit} loading={loading} disabled={!cur || nw.length < 8}>Schimbă parola</Button>
      </div>
    </Card>
  );
}
