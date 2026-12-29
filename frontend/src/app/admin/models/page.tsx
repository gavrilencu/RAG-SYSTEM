"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, Plus, Power, PowerOff, Trash2 } from "lucide-react";
import { api, fmtBytes, streamNdjson, type LlmHost, type LlmServer, type ModelInfo, type Settings } from "@/lib/api";
import { PageTitle } from "@/components/admin/AdminShell";
import { Load } from "@/components/admin/Load";
import { Badge, Button, Card, CardFooter, CardHeader, Field, Input, Select, SettingRow, Switch, cx, toast } from "@/components/ui";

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
    if (kind === "delete" && !confirm(`Ștergi definitiv modelul ${name} de pe toate serverele AI?`)) return;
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
          <CardHeader title="Descărcare model" hint="Din biblioteca Ollama (ollama.com/library), pe toate serverele AI disponibile." />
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

/** Serverele Ollama: fiecare cu rolurile lui (chat / embedding), model de chat propriu și capacitate; starea și încărcarea live. */
function AiServers() {
  const [hosts, setHosts] = useState<LlmHost[]>([]);
  const [servers, setServers] = useState<LlmServer[]>([]);
  const [parallel, setParallel] = useState(1);
  const [queue, setQueue] = useState(0);
  const [globalModel, setGlobalModel] = useState("");
  const [saved, setSaved] = useState("");
  const [newUrl, setNewUrl] = useState("");
  const [tests, setTests] = useState<Record<string, { ok: boolean; error?: string; tokens_per_sec?: number | null; load_and_reply_s?: number }>>({});
  const [busy, setBusy] = useState("");

  const load = useCallback(async (initial = false) => {
    try {
      const r = await api<{ hosts: LlmHost[]; servers: LlmServer[]; parallel: number; queue: number; chat_model: string }>("/api/admin/llm");
      setHosts(r.hosts); setQueue(r.queue); setGlobalModel(r.chat_model);
      if (initial) { setServers(r.servers); setParallel(r.parallel); setSaved(JSON.stringify([r.servers, r.parallel])); }
    } catch (e) { toast((e as Error).message, "err"); }
  }, []);
  useEffect(() => { const f = setTimeout(() => load(true), 0); const t = setInterval(() => load(false), 5000); return () => { clearTimeout(f); clearInterval(t); }; }, [load]);

  const dirty = JSON.stringify([servers, parallel]) !== saved;
  const byUrl = Object.fromEntries(hosts.map((h) => [h.url, h]));
  const upd = (url: string, patch: Partial<LlmServer>) => setServers(servers.map((x) => (x.url === url ? { ...x, ...patch } : x)));

  async function test(x: LlmServer) {
    setBusy(x.url);
    try {
      const r = await api<{ ok: boolean; error?: string }>("/api/admin/llm/test", { method: "POST", json: { url: x.url, chat_model: x.chat_model, chat: x.chat } });
      setTests((t) => ({ ...t, [x.url]: r }));
    } catch (e) { setTests((t) => ({ ...t, [x.url]: { ok: false, error: (e as Error).message } })); }
    setBusy("");
  }
  async function save() {
    if (!servers.some((x) => x.chat)) { toast("Cel puțin un server trebuie să răspundă la întrebări (rolul Chat).", "err"); return; }
    if (!servers.some((x) => x.embed)) { toast("Cel puțin un server trebuie să calculeze embedding-uri.", "err"); return; }
    setBusy("save");
    try {
      await api("/api/admin/settings", { method: "PUT", json: { llm_servers: servers, llm_hosts: [], llm_parallel: parallel } });
      setSaved(JSON.stringify([servers, parallel]));
      toast("Serverele AI au fost salvate. Modelele se încarcă pe fiecare server.");
      load(false);
    } catch (e) { toast((e as Error).message, "err"); }
    setBusy("");
  }
  const add = () => {
    const u = newUrl.trim().replace(/\/$/, "");
    if (u && !servers.some((x) => x.url === u)) setServers([...servers, { url: u, name: "", chat: true, embed: true, chat_model: "", parallel: 0 }]);
    setNewUrl("");
  };

  return (
    <Card className="mb-4">
      <CardHeader title="Servere AI" hint="Fiecare întrebare merge la serverul de chat cel mai liber; un server indisponibil e ocolit automat. Modelul de embedding e comun (indexul depinde de el)."
        action={<Badge tone={queue ? "warn" : "ok"}>{queue ? `${queue} în așteptare` : "Fără coadă"}</Badge>} />
      <div className="overflow-x-auto">
        <table className="data-table">
          <thead>
            <tr><th>Server</th><th>Chat</th><th>Embedding</th><th>Model de chat</th><th>Simultan</th><th>Stare</th><th>Încărcare</th><th className="num">VRAM</th><th className="num">Acțiuni</th></tr>
          </thead>
          <tbody>
            {servers.map((x) => {
              const h = byUrl[x.url]; const t = tests[x.url];
              const models = h?.models ?? [];
              return (
                <tr key={x.url}>
                  <td className="min-w-[220px]">
                    <Input value={x.name} onChange={(e) => upd(x.url, { name: e.target.value })} placeholder="Nume (ex. Mac 1)" className="h-8 text-[13px]" />
                    <div className="mt-1 truncate font-mono text-[11.5px] text-fg-3" title={x.url}>{x.url}{h?.version && <> · v{h.version}</>}</div>
                  </td>
                  <td><input type="checkbox" checked={x.chat} onChange={(e) => upd(x.url, { chat: e.target.checked })} className="size-4 accent-[var(--brand)]" /></td>
                  <td><input type="checkbox" checked={x.embed} onChange={(e) => upd(x.url, { embed: e.target.checked })} className="size-4 accent-[var(--brand)]" /></td>
                  <td className="min-w-[200px]">
                    <Select value={x.chat_model} disabled={!x.chat} onChange={(e) => upd(x.url, { chat_model: e.target.value })} className="h-8 text-[13px]">
                      <option value="">Global ({globalModel})</option>
                      {models.filter((m) => !/embed|bge|minilm|e5-/i.test(m)).map((m) => <option key={m} value={m}>{m}</option>)}
                      {x.chat_model && !models.includes(x.chat_model) && <option value={x.chat_model}>{x.chat_model}</option>}
                    </Select>
                    {h?.reachable && x.chat && !h.has_chat_model && <div className="mt-1 text-[11.5px] text-err">Modelul lipsește pe server</div>}
                    {h?.reachable && x.embed && !h.has_embed_model && <div className="mt-1 text-[11.5px] text-err">Lipsește modelul de embedding</div>}
                  </td>
                  <td className="w-24"><Input type="number" min={0} max={16} value={x.parallel || ""} placeholder={String(parallel)} onChange={(e) => upd(x.url, { parallel: Math.max(0, +e.target.value || 0) })} className="h-8 text-[13px]" /></td>
                  <td>
                    {!h ? <Badge>Nesalvat</Badge> : !h.up ? <span title={h.last_error}><Badge tone="err">Indisponibil</Badge></span> : <Badge tone="ok">Activ</Badge>}
                    {t && <div className={cx("mt-1 max-w-[180px] truncate text-[11.5px]", t.ok ? "text-ok" : "text-err")} title={t.error}>{t.ok ? (t.tokens_per_sec ? `${t.tokens_per_sec} tok/s` : `OK · ${t.load_and_reply_s}s`) : t.error}</div>}
                  </td>
                  <td className="min-w-[120px]">{h?.up ? <Load active={h.active} capacity={h.capacity} /> : <span className="text-fg-3">—</span>}</td>
                  <td className="num whitespace-nowrap" title={h?.loaded?.map((m) => `${m.name}: ${fmtBytes(m.vram)}`).join("\n")}>{h?.reachable ? fmtBytes(h.vram_used || 0) : "—"}</td>
                  <td>
                    <div className="flex justify-end gap-1">
                      <Button size="sm" variant="ghost" loading={busy === x.url} onClick={() => test(x)}>Testează</Button>
                      <Button size="sm" variant="ghost" disabled={servers.length === 1} className="hover:text-err" onClick={() => setServers(servers.filter((y) => y.url !== x.url))} title="Elimină"><Trash2 className="size-3.5" /></Button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="grid gap-3 border-t border-line p-4 sm:grid-cols-[1fr_180px_auto_auto] sm:items-end">
        <Field label="Server nou"><Input value={newUrl} onChange={(e) => setNewUrl(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} placeholder="http://mac2.local:11434" className="font-mono text-[13px]" /></Field>
        <Field label="Simultan implicit" hint="Pentru serverele fără valoare proprie. Corespunde OLLAMA_NUM_PARALLEL."><Input type="number" min={1} max={16} value={parallel} onChange={(e) => setParallel(Math.max(1, +e.target.value))} /></Field>
        <Button onClick={add} disabled={!newUrl.trim()}><Plus className="size-4" /> Adaugă</Button>
        <Button variant="primary" disabled={!dirty} loading={busy === "save"} onClick={save}>Salvează</Button>
      </div>
    </Card>
  );
}
