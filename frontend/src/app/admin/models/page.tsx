"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, Plus, Power, PowerOff, Trash2 } from "lucide-react";
import { api, fmtBytes, streamNdjson, type LlmHost, type ModelInfo, type Settings } from "@/lib/api";
import { PageTitle } from "@/components/admin/AdminShell";
import { Badge, Button, Card, CardFooter, CardHeader, Field, Input, Select, SettingRow, Switch, toast } from "@/components/ui";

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

  const diskTotal = models?.reduce((a, m) => a + m.size, 0) ?? 0;

  return (
    <>
      <PageTitle title="Modele AI" />
      <AiServers />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="flex flex-col">
          <CardHeader title="Configurație activă" hint="Se aplică tuturor utilizatorilor." />
          <div className="flex-1 space-y-4 p-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Model de chat">
                <Select value={chat} onChange={(e) => setChat(e.target.value)}>
                  {chatModels.map((m) => <option key={m.name} value={m.name}>{m.name} · {m.parameters}</option>)}
                </Select>
              </Field>
              <Field label="Model de embedding" hint="Schimbarea lui reindexează toate documentele.">
                <Select value={emb} onChange={(e) => setEmb(e.target.value)}>
                  {embModels.map((m) => <option key={m.name} value={m.name.replace(":latest", "")}>{m.name}</option>)}
                </Select>
              </Field>
            </div>
            <SettingRow title="Mod de raționament" hint={canThink ? "Răspunsuri mai bune la întrebări complexe, dar mai lente." : "Modelul selectat nu suportă acest mod."}>
              <Switch checked={!!think && canThink} disabled={!canThink} onChange={(v) => canThink && setThink(v)} />
            </SettingRow>
          </div>
          <CardFooter>
            {dirty && <span className="mr-auto text-[12.5px] text-warn">Modificări nesalvate</span>}
            <Button variant="primary" size="sm" disabled={!dirty} loading={saving} onClick={saveActive}>Aplică</Button>
          </CardFooter>
        </Card>

        <Card className="flex flex-col">
          <CardHeader title="Descărcare model" hint="Din biblioteca Ollama (ollama.com/library)." />
          <div className="flex-1 space-y-4 p-4">
            <Field label="Nume model">
              <div className="flex gap-2">
                <Input value={pullName} onChange={(e) => setPullName(e.target.value)} placeholder="ex. gemma3:4b" disabled={!!pull}
                  onKeyDown={(e) => e.key === "Enter" && startPull()} className="font-mono text-[13px]" />
                <Button variant="primary" onClick={startPull} disabled={!pullName.trim() || !!pull}><Download className="size-4" /> Descarcă</Button>
              </div>
            </Field>
            {pull ? (
              <div>
                <div className="mb-1.5 flex justify-between text-[12px]"><span className="truncate text-fg-2">{pull.status}</span><span className="tabular-nums">{pull.pct ?? 0}%</span></div>
                <div className="h-1.5 overflow-hidden rounded-sm bg-surface-3"><div className="h-full bg-brand" style={{ width: `${pull.pct ?? 0}%` }} /></div>
              </div>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {SUGGEST.filter((s) => !models?.some((m) => m.name === s || m.name === s + ":latest")).map((s) => (
                  <button key={s} onClick={() => setPullName(s)} className="rounded-sm border border-line bg-surface-2 px-2 py-0.5 font-mono text-[12px] text-fg-2 hover:border-brand/50 hover:text-fg">{s}</button>
                ))}
              </div>
            )}
          </div>
        </Card>
      </div>

      <Card className="mt-4">
        <CardHeader title="Modele instalate" action={models && <span className="text-[12px] text-fg-3">{models.length} · {fmtBytes(diskTotal)}</span>} />
        <div className="overflow-x-auto">
          <table className="data-table">
            <thead>
              <tr><th>Model</th><th>Tip</th><th>Parametri</th><th className="num">Dimensiune</th><th>Stare</th><th className="num">Acțiuni</th></tr>
            </thead>
            <tbody>
              {models?.map((m) => {
                const base = m.name.replace(":latest", "");
                const active = settings && (m.name === settings.chat_model || base === settings.embed_model || m.name === settings.embed_model);
                return (
                  <tr key={m.name}>
                    <td>
                      <div className="flex items-center gap-2 font-medium">{m.name} {active && <Badge tone="brand">Activ</Badge>}</div>
                      <div className="text-[12px] text-fg-3">{m.family} · {m.capabilities.filter((c) => c !== "completion").join(", ") || "text"}</div>
                    </td>
                    <td className="text-fg-2">{m.kind === "chat" ? "Chat" : "Embedding"}</td>
                    <td className="text-fg-2">{m.parameters} <span className="text-fg-3">· {m.quantization}</span></td>
                    <td className="num text-fg-2">{fmtBytes(m.size)}</td>
                    <td>{m.loaded ? <Badge tone="ok">În VRAM · {fmtBytes(m.vram)}</Badge> : <Badge>Pe disc</Badge>}</td>
                    <td>
                      <div className="flex justify-end gap-1">
                        {m.kind === "chat" && !active && (
                          <Button size="sm" loading={busy === m.name + "activate"} onClick={() => activate(m.name)}>Activează</Button>
                        )}
                        {m.loaded
                          ? <Button size="sm" variant="ghost" loading={busy === m.name + "unload"} onClick={() => action(m.name, "unload")} title="Eliberează memoria GPU"><PowerOff className="size-3.5" /> Descarcă</Button>
                          : <Button size="sm" variant="ghost" loading={busy === m.name + "load"} onClick={() => action(m.name, "load")} title="Încarcă în GPU"><Power className="size-3.5" /> Încarcă</Button>}
                        <Button size="sm" variant="ghost" disabled={!!active} loading={busy === m.name + "delete"} onClick={() => action(m.name, "delete")}
                          title={active ? "Modelul este activ" : "Șterge"} className="hover:text-err"><Trash2 className="size-3.5" /></Button>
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

/** Serverele Ollama (ex. două Mac-uri): întrebările sunt distribuite pe serverul cel mai liber; un server căzut e ocolit automat. */
function AiServers() {
  const [hosts, setHosts] = useState<LlmHost[]>([]);
  const [urls, setUrls] = useState<string[]>([]);
  const [parallel, setParallel] = useState(1);
  const [queue, setQueue] = useState(0);
  const [saved, setSaved] = useState("");
  const [newUrl, setNewUrl] = useState("");
  const [tests, setTests] = useState<Record<string, { ok: boolean; error?: string; tokens_per_sec?: number | null; load_and_reply_s?: number }>>({});
  const [busy, setBusy] = useState("");

  const load = useCallback(async (initial = false) => {
    try {
      const r = await api<{ hosts: LlmHost[]; parallel: number; queue: number }>("/api/admin/llm");
      setHosts(r.hosts); setQueue(r.queue);
      if (initial) { setUrls(r.hosts.map((h) => h.url)); setParallel(r.parallel); setSaved(JSON.stringify([r.hosts.map((h) => h.url), r.parallel])); }
    } catch (e) { toast((e as Error).message, "err"); }
  }, []);
  useEffect(() => { const f = setTimeout(() => load(true), 0); const t = setInterval(() => load(false), 5000); return () => { clearTimeout(f); clearInterval(t); }; }, [load]);

  const dirty = JSON.stringify([urls, parallel]) !== saved;
  const byUrl = Object.fromEntries(hosts.map((h) => [h.url, h]));

  async function test(url: string) {
    setBusy(url);
    try { const r = await api<{ ok: boolean; error?: string }>("/api/admin/llm/test", { method: "POST", json: { url } }); setTests((t) => ({ ...t, [url]: r })); }
    catch (e) { setTests((t) => ({ ...t, [url]: { ok: false, error: (e as Error).message } })); }
    setBusy("");
  }
  async function save() {
    setBusy("save");
    try {
      await api("/api/admin/settings", { method: "PUT", json: { llm_hosts: urls, llm_parallel: parallel } });
      setSaved(JSON.stringify([urls, parallel]));
      toast("Serverele AI au fost salvate. Modelul se încarcă pe fiecare server.");
      load(false);
    } catch (e) { toast((e as Error).message, "err"); }
    setBusy("");
  }

  return (
    <Card className="mb-4">
      <CardHeader title="Servere AI" hint="Fiecare întrebare merge la serverul cel mai liber; un server indisponibil e ocolit automat."
        action={<Badge tone={queue ? "warn" : "ok"}>{queue ? `${queue} în așteptare` : "Fără coadă"}</Badge>} />
      <div className="overflow-x-auto">
        <table className="data-table">
          <thead><tr><th>Server</th><th>Stare</th><th>Încărcare</th><th>Test</th><th className="num">Acțiuni</th></tr></thead>
          <tbody>
            {urls.map((u) => {
              const h = byUrl[u]; const t = tests[u];
              return (
                <tr key={u}>
                  <td className="font-mono text-[12.5px]">{u}</td>
                  <td>{!h ? <Badge>Nesalvat</Badge> : !h.up ? <Badge tone="err">Indisponibil</Badge> : !h.has_chat_model ? <Badge tone="err">Lipsește modelul</Badge> : <Badge tone="ok">Activ</Badge>}</td>
                  <td className="text-fg-2">{h?.up ? `${h.active}/${h.capacity} · ${h.served} răspunsuri${h.avg_ms ? ` · ${(h.avg_ms / 1000).toFixed(1)} s` : ""}` : <span className="text-fg-3">{h?.last_error || "—"}</span>}</td>
                  <td className="max-w-[260px] truncate">{t ? <span className={t.ok ? "text-ok" : "text-err"}>{t.ok ? `${t.tokens_per_sec ?? "?"} tok/s` : t.error}</span> : <span className="text-fg-3">—</span>}</td>
                  <td>
                    <div className="flex justify-end gap-1">
                      <Button size="sm" variant="ghost" loading={busy === u} onClick={() => test(u)}>Testează</Button>
                      <Button size="sm" variant="ghost" disabled={urls.length === 1} className="hover:text-err" onClick={() => setUrls(urls.filter((x) => x !== u))} title="Elimină"><Trash2 className="size-3.5" /></Button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="grid gap-3 border-t border-line p-4 sm:grid-cols-[1fr_180px_auto_auto] sm:items-end">
        <Field label="Server nou"><Input value={newUrl} onChange={(e) => setNewUrl(e.target.value)} placeholder="http://mac2.local:11434" className="font-mono text-[13px]" /></Field>
        <Field label="Simultan / server" hint="Corespunde OLLAMA_NUM_PARALLEL pe fiecare server."><Input type="number" min={1} max={16} value={parallel} onChange={(e) => setParallel(Math.max(1, +e.target.value))} /></Field>
        <Button onClick={() => { const u = newUrl.trim().replace(/\/$/, ""); if (u && !urls.includes(u)) setUrls([...urls, u]); setNewUrl(""); }} disabled={!newUrl.trim()}><Plus className="size-4" /> Adaugă</Button>
        <Button variant="primary" disabled={!dirty} loading={busy === "save"} onClick={save}>Salvează</Button>
      </div>
    </Card>
  );
}
