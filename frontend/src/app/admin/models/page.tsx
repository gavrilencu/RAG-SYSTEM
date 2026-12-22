"use client";

import { useCallback, useEffect, useState } from "react";
import { Boxes, Brain, Cpu, Download, HardDrive, Power, PowerOff, Star, Trash2 } from "lucide-react";
import { api, fmtBytes, streamNdjson, type ModelInfo, type Settings } from "@/lib/api";
import { PageTitle } from "@/components/admin/AdminShell";
import { Badge, Button, Card, CardHeader, Field, Input, Select, Switch, cx, toast } from "@/components/ui";

const SUGGEST = ["qwen3.5:4b", "qwen3.5:9b", "llama3.2:3b", "gemma3:4b", "mistral:7b", "nomic-embed-text", "bge-m3"];

export default function ModelsPage() {
  const [models, setModels] = useState<ModelInfo[] | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [chat, setChat] = useState("");
  const [emb, setEmb] = useState("");
  const [think, setThink] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [pullName, setPullName] = useState("");
  const [pull, setPull] = useState<{ status: string; pct: number | null } | null>(null);

  const load = useCallback(async () => {
    try {
      const [m, s] = await Promise.all([api<{ models: ModelInfo[] }>("/api/admin/models"), api<Settings>("/api/admin/settings")]);
      setModels(m.models);
      setSettings(s);
      setChat((c) => c || s.chat_model);
      setEmb((e) => e || s.embed_model);
      setThink((t) => t ?? s.think);
    } catch (e) { toast((e as Error).message, "err"); }
  }, []);
  useEffect(() => { const first = setTimeout(load, 0); const t = setInterval(load, 8000); return () => { clearTimeout(first); clearInterval(t); }; }, [load]);

  const chatModels = models?.filter((m) => m.kind === "chat") ?? [];
  const embModels = models?.filter((m) => m.kind === "embedding") ?? [];
  const chatInfo = chatModels.find((m) => m.name === chat);
  const canThink = !!chatInfo?.capabilities.includes("thinking");
  const dirty = settings && (chat !== settings.chat_model || emb !== settings.embed_model || think !== settings.think);

  async function saveActive() {
    if (!settings) return;
    if (emb !== settings.embed_model && !confirm("Schimbarea modelului de embedding reindexează toate documentele. Continui?")) return;
    setSaving(true);
    try {
      const r = await api<{ settings: Settings; reindexing: boolean }>("/api/admin/settings", { method: "PUT", json: { chat_model: chat, embed_model: emb, think: !!think } });
      setSettings(r.settings);
      toast(r.reindexing ? "Configurație salvată. Reindexarea documentelor a pornit." : "Configurație aplicată pentru toți utilizatorii.");
      load();
    } catch (e) { toast((e as Error).message, "err"); }
    setSaving(false);
  }

  async function action(name: string, kind: "load" | "unload" | "delete") {
    if (kind === "delete" && !confirm(`Ștergi definitiv modelul ${name} de pe disc?`)) return;
    setBusy(name + kind);
    try {
      if (kind === "delete") await api(`/api/admin/models/${encodeURIComponent(name)}`, { method: "DELETE" });
      else await api(`/api/admin/models/${kind}`, { method: "POST", json: { name } });
      toast(kind === "load" ? `${name} încărcat în memorie` : kind === "unload" ? `${name} descărcat din memorie` : `${name} șters`);
      await load();
    } catch (e) { toast((e as Error).message, "err"); }
    setBusy(null);
  }

  async function activate(name: string) {
    setChat(name);
    setBusy(name + "activate");
    try {
      const r = await api<{ settings: Settings }>("/api/admin/settings", { method: "PUT", json: { chat_model: name } });
      setSettings(r.settings);
      toast(`${name} este acum modelul activ pentru toți utilizatorii`);
      await load();
    } catch (e) { toast((e as Error).message, "err"); }
    setBusy(null);
  }

  async function startPull() {
    const name = pullName.trim();
    if (!name) return;
    setPull({ status: "Se conectează…", pct: null });
    let failed = "";
    try {
      await streamNdjson<{ status: string; completed?: number; total?: number; error?: string }>("/api/admin/models/pull", { name }, (e) => {
        if (e.error) failed = e.error;
        setPull({ status: e.status, pct: e.total ? Math.round(((e.completed ?? 0) / e.total) * 100) : null });
      });
    } catch (e) { failed = (e as Error).message; }
    setPull(null);
    if (failed) toast(`Descărcare eșuată: ${failed}`, "err");
    else { toast(`${name} descărcat cu succes`); setPullName(""); load(); }
  }

  const vram = models?.reduce((a, m) => a + m.vram, 0) ?? 0;

  return (
    <>
      <PageTitle title="Modele AI" desc="Alege modelele active, gestionează memoria GPU și descarcă modele noi din Ollama." />

      <div className="grid gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader icon={<Star className="size-4" />} title="Configurație activă" desc="Se aplică tuturor utilizatorilor. Utilizatorii nu pot schimba modelul din chat." />
          <div className="grid gap-4 p-5 sm:grid-cols-2">
            <Field label="Model de chat (generare)" hint="Modelele mai mici răspund mai repede.">
              <Select value={chat} onChange={(e) => setChat(e.target.value)}>
                {chatModels.map((m) => <option key={m.name} value={m.name}>{m.name} · {m.parameters}</option>)}
              </Select>
            </Field>
            <Field label="Model de embedding (căutare)" hint="Schimbarea lui declanșează reindexarea completă.">
              <Select value={emb} onChange={(e) => setEmb(e.target.value)}>
                {embModels.map((m) => <option key={m.name} value={m.name.replace(":latest", "")}>{m.name}</option>)}
              </Select>
            </Field>
          </div>
          <div className="px-5 pb-5">
            <div className={cx("flex items-center gap-4 rounded-lg border px-4 py-3", think && canThink ? "border-violet-500/40 bg-violet-500/5" : "border-line bg-surface-2/50")}>
              <div className={cx("grid size-9 place-items-center rounded-lg", think && canThink ? "bg-violet-500/15 text-violet-500" : "bg-surface-3 text-fg-3")}><Brain className="size-[18px]" /></div>
              <div className="flex-1">
                <div className="flex items-center gap-2 text-[13px] font-medium">
                  Mod de raționament (thinking)
                  <Badge tone={think && canThink ? "brand" : "neutral"}>{think && canThink ? "Pornit" : "Oprit"}</Badge>
                </div>
                <div className="mt-0.5 text-xs text-fg-3">
                  {canThink
                    ? "Modelul gândește înainte să răspundă: răspunsuri mai bune la întrebări complexe, dar de câteva ori mai lent. Utilizatorii văd raționamentul în timp real."
                    : `${chat || "Modelul selectat"} nu suportă modul thinking — va răspunde direct.`}
                </div>
              </div>
              <Switch checked={!!think && canThink} onChange={(v) => canThink && setThink(v)} />
            </div>
          </div>
          <div className="flex items-center justify-end gap-2 border-t border-line px-5 py-3">
            {dirty && <span className="mr-auto text-xs text-warn">Modificări nesalvate</span>}
            <Button variant="primary" size="sm" disabled={!dirty} loading={saving} onClick={saveActive}>Aplică</Button>
          </div>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader icon={<Download className="size-4" />} title="Descarcă model nou" desc="Din biblioteca Ollama (ollama.com/library)" />
          <div className="p-5">
            <div className="flex gap-2">
              <Input value={pullName} onChange={(e) => setPullName(e.target.value)} placeholder="ex. gemma3:4b" disabled={!!pull}
                onKeyDown={(e) => e.key === "Enter" && startPull()} />
              <Button variant="primary" onClick={startPull} disabled={!pullName.trim() || !!pull}><Download className="size-4" /></Button>
            </div>
            {pull ? (
              <div className="mt-4">
                <div className="mb-1.5 flex justify-between text-xs"><span className="truncate text-fg-2">{pull.status}</span><span className="tabular-nums">{pull.pct ?? 0}%</span></div>
                <div className="h-2 overflow-hidden rounded-full bg-surface-2"><div className="h-full rounded-full bg-brand transition-all" style={{ width: `${pull.pct ?? 0}%` }} /></div>
              </div>
            ) : (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {SUGGEST.filter((s) => !models?.some((m) => m.name === s || m.name === s + ":latest")).map((s) => (
                  <button key={s} onClick={() => setPullName(s)} className="rounded-md border border-line bg-surface-2 px-2 py-0.5 font-mono text-[11.5px] text-fg-2 hover:border-brand/50 hover:text-fg">{s}</button>
                ))}
              </div>
            )}
          </div>
        </Card>
      </div>

      <Card className="mt-4">
        <CardHeader icon={<Boxes className="size-4" />} title="Modele instalate"
          desc={models ? `${models.length} modele · ${fmtBytes(models.reduce((a, m) => a + m.size, 0))} pe disc · ${fmtBytes(vram)} încărcat în VRAM` : "Se încarcă…"} />
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead>
              <tr className="border-b border-line text-left text-xs text-fg-3">
                <th className="px-5 py-2.5 font-medium">Model</th>
                <th className="px-3 py-2.5 font-medium">Tip</th>
                <th className="px-3 py-2.5 font-medium">Parametri</th>
                <th className="px-3 py-2.5 font-medium">Dimensiune</th>
                <th className="px-3 py-2.5 font-medium">Stare</th>
                <th className="px-5 py-2.5 text-right font-medium">Acțiuni</th>
              </tr>
            </thead>
            <tbody>
              {models?.map((m) => {
                const base = m.name.replace(":latest", "");
                const active = settings && (m.name === settings.chat_model || base === settings.embed_model || m.name === settings.embed_model);
                return (
                  <tr key={m.name} className="border-b border-line last:border-0 hover:bg-surface-2/50">
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-2.5">
                        <div className={cx("grid size-8 place-items-center rounded-lg", m.kind === "chat" ? "bg-brand-soft text-brand" : "bg-surface-2 text-fg-2")}>
                          {m.kind === "chat" ? <Cpu className="size-4" /> : <HardDrive className="size-4" />}
                        </div>
                        <div>
                          <div className="flex items-center gap-2 font-medium">{m.name} {active && <Badge tone="brand"><Star className="size-2.5 fill-current" /> Activ</Badge>}</div>
                          <div className="text-xs text-fg-3">{m.family} · {m.capabilities.filter((c) => c !== "completion").join(", ") || "text"}</div>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-3"><Badge tone={m.kind === "chat" ? "brand" : "neutral"}>{m.kind === "chat" ? "Chat" : "Embedding"}</Badge></td>
                    <td className="px-3 py-3 text-fg-2">{m.parameters} <span className="text-fg-3">· {m.quantization}</span></td>
                    <td className="px-3 py-3 text-fg-2 tabular-nums">{fmtBytes(m.size)}</td>
                    <td className="px-3 py-3">
                      {m.loaded ? <Badge tone="ok"><span className="size-1.5 rounded-full bg-ok" /> În VRAM · {fmtBytes(m.vram)}</Badge> : <Badge>Pe disc</Badge>}
                    </td>
                    <td className="px-5 py-3">
                      <div className="flex justify-end gap-1.5">
                        {m.kind === "chat" && !active && (
                          <Button size="sm" variant="secondary" loading={busy === m.name + "activate"} onClick={() => activate(m.name)} title="Folosește acest model pentru toți utilizatorii">
                            <Star className="size-3.5" /> Activează
                          </Button>
                        )}
                        {m.loaded
                          ? <Button size="sm" variant="ghost" loading={busy === m.name + "unload"} onClick={() => action(m.name, "unload")} title="Eliberează memoria GPU"><PowerOff className="size-3.5" /> Descarcă</Button>
                          : <Button size="sm" variant="ghost" loading={busy === m.name + "load"} onClick={() => action(m.name, "load")} title="Încarcă în GPU"><Power className="size-3.5" /> Încarcă</Button>}
                        <Button size="sm" variant="ghost" disabled={!!active} loading={busy === m.name + "delete"} onClick={() => action(m.name, "delete")}
                          title={active ? "Modelul este activ" : "Șterge modelul"} className="hover:text-err"><Trash2 className="size-3.5" /></Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
