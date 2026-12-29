"use client";

import { useCallback, useEffect, useState } from "react";
import { Brain, Download, Pencil, Plus, Power, PowerOff, Search, Server, Trash2 } from "lucide-react";
import { api, fmtBytes, streamNdjson, type LlmCheck, type LlmHost, type LlmServer, type ModelInfo } from "@/lib/api";
import { PageTitle } from "@/components/admin/AdminShell";
import { Load } from "@/components/admin/Load";
import { Badge, Button, Card, CardHeader, Empty, Field, Input, Modal, Select, SettingRow, Skeleton, Switch, cx, toast } from "@/components/ui";

const SUGGEST = ["qwen3.5:4b", "qwen3.5:9b", "llama3.2:3b", "gemma3:4b", "mistral:7b", "nomic-embed-text", "bge-m3"];

type ServerList = { servers: LlmServer[]; implicit: boolean; embed_model: string };
const sameModel = (a: string, b: string) => a.replace(/:latest$/, "") === b.replace(/:latest$/, "");

/** Reia `fn` la `ms` după ce s-a terminat apelul anterior (răspunsurile lente nu se suprapun). */
function usePolling(fn: () => Promise<unknown>, ms: number) {
  useEffect(() => {
    let stop = false; let t: ReturnType<typeof setTimeout>;
    const run = async () => { await fn(); if (!stop) t = setTimeout(run, ms); };
    t = setTimeout(run, 0);
    return () => { stop = true; clearTimeout(t); };
  }, [fn, ms]);
}

export default function ModelsPage() {
  const [models, setModels] = useState<ModelInfo[] | null>(null);
  const [servers, setServers] = useState<ServerList | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [pullName, setPullName] = useState("");
  const [pull, setPull] = useState<{ status: string; pct: number | null } | null>(null);

  const load = useCallback(async () => {
    try {
      const m = await api<{ models: ModelInfo[] }>("/api/admin/models");
      setModels((prev) => (m.models.length || !prev ? m.models : prev));      // un server care nu răspunde o clipă nu golește lista
    } catch (e) { toast((e as Error).message, "err"); }
  }, []);
  const loadServers = useCallback(() => api<ServerList>("/api/admin/llm").then(setServers).catch((e) => toast((e as Error).message, "err")), []);
  usePolling(load, 10000);
  useEffect(() => { loadServers(); }, [loadServers]);

  const used = (name: string) => !!servers && (sameModel(name, servers.embed_model) || servers.servers.some((x) => x.chat && sameModel(name, x.chat_model)));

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
      <AiServers list={servers} onChanged={() => { setModels(null); loadServers(); load(); }} />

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

      <Card className="mt-4">
        <CardHeader title="Modele instalate" action={models && <span className="text-[12px] text-fg-3">{models.length} · {fmtBytes(diskTotal)}</span>} />
        <div className="overflow-x-auto">
          <table className="data-table">
            <thead>
              <tr><th>Model</th><th>Tip</th><th>Parametri</th><th className="num">Dimensiune</th><th>Stare</th><th className="num">Acțiuni</th></tr>
            </thead>
            <tbody>
              {models?.map((m) => {
                const active = used(m.name);
                return (
                  <tr key={m.name}>
                    <td>
                      <div className="flex items-center gap-2 font-medium">{m.name} {active && <Badge tone="brand">Folosit</Badge>}</div>
                      <div className="text-[12px] text-fg-3">{m.family} · {m.capabilities.filter((c) => c !== "completion").join(", ") || "text"}</div>
                    </td>
                    <td className="text-fg-2">{m.kind === "chat" ? "Chat" : "Embedding"}</td>
                    <td className="text-fg-2">{m.parameters} <span className="text-fg-3">· {m.quantization}</span></td>
                    <td className="num text-fg-2">{fmtBytes(m.size)}</td>
                    <td>{m.loaded ? <Badge tone="ok">În VRAM · {fmtBytes(m.vram)}</Badge> : <Badge>Pe disc</Badge>}</td>
                    <td>
                      <div className="flex justify-end gap-1">
                        {m.loaded
                          ? <Button size="sm" variant="ghost" loading={busy === m.name + "unload"} onClick={() => action(m.name, "unload")} title="Eliberează memoria GPU"><PowerOff className="size-3.5" /> Descarcă</Button>
                          : <Button size="sm" variant="ghost" loading={busy === m.name + "load"} onClick={() => action(m.name, "load")} title="Încarcă în GPU"><Power className="size-3.5" /> Încarcă</Button>}
                        <Button size="sm" variant="ghost" disabled={!!active} loading={busy === m.name + "delete"} onClick={() => action(m.name, "delete")}
                          title={active ? "Modelul este folosit de un server" : "Șterge"} className="hover:text-err"><Trash2 className="size-3.5" /></Button>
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

/** Serverele Ollama. Lista salvată apare imediat; starea fiecăruia vine separat, ca un server oprit să nu golească pagina. */
function AiServers({ list, onChanged }: { list: ServerList | null; onChanged: () => void }) {
  const [hosts, setHosts] = useState<Record<string, LlmHost>>({});
  const [queue, setQueue] = useState(0);
  const [edit, setEdit] = useState<LlmServer | "new" | null>(null);
  const [tests, setTests] = useState<Record<string, { ok: boolean; error?: string; tokens_per_sec?: number | null; load_and_reply_s?: number }>>({});
  const [busy, setBusy] = useState("");

  const status = useCallback(async () => {
    try {
      const r = await api<{ hosts: LlmHost[]; queue: number }>("/api/admin/llm/status");
      setHosts(Object.fromEntries(r.hosts.map((h) => [h.url, h]))); setQueue(r.queue);
    } catch { /* rămâne ultima stare cunoscută */ }
  }, []);
  usePolling(status, 5000);

  async function test(x: LlmServer) {
    setBusy(x.url);
    let r;
    try { r = await api<{ ok: boolean; error?: string }>("/api/admin/llm/test", { method: "POST", json: { url: x.url, chat_model: x.chat_model, chat: x.chat } }); }
    catch (e) { r = { ok: false, error: (e as Error).message }; }
    setTests((t) => ({ ...t, [x.url]: r }));
    setBusy("");
  }
  async function remove(x: LlmServer) {
    if (!confirm(`Scoți serverul „${x.name || x.url}” din aplicație? Modelele de pe el nu se șterg.`)) return;
    try { await api(`/api/admin/llm/servers?url=${encodeURIComponent(x.url)}`, { method: "DELETE" }); toast("Serverul a fost scos"); onChanged(); }
    catch (e) { toast((e as Error).message, "err"); }
  }

  const add = <Button variant="primary" size="sm" onClick={() => setEdit("new")}><Plus className="size-4" /> Adaugă server GPU</Button>;
  const servers = list?.servers ?? [];
  return (
    <Card className="mb-4">
      <CardHeader title="Servere GPU (Ollama)" hint="Fiecare întrebare merge la serverul cel mai liber; un server oprit e ocolit automat."
        action={<div className="flex items-center gap-2">{queue > 0 && <Badge tone="warn">{queue} în așteptare</Badge>}{add}</div>} />
      {!list ? <div className="p-4"><Skeleton className="h-20" /></div> : servers.length === 0 ? (
        <Empty icon={<Server className="size-5" />} title="Niciun server adăugat" action={add} />
      ) : (
        <div className="overflow-x-auto">
          <table className="data-table">
            <thead><tr><th>Server</th><th>Stare</th><th>Model de chat</th><th>Embedding</th><th>Utilizatori simultan</th><th className="num">VRAM</th><th className="num">Acțiuni</th></tr></thead>
            <tbody>
              {servers.map((x) => {
                const h = hosts[x.url]; const t = tests[x.url];
                return (
                  <tr key={x.url}>
                    <td>
                      <div className="flex items-center gap-2 font-medium">{x.name || x.url.replace(/^https?:\/\//, "")}{list.implicit && <Badge>Implicit</Badge>}</div>
                      <div className="font-mono text-[11.5px] text-fg-3">{x.url}{h?.version && <> · v{h.version}</>}</div>
                    </td>
                    <td>
                      {!h ? <Badge>Se verifică…</Badge> : h.up ? <Badge tone="ok">Activ</Badge> : <span title={h.last_error}><Badge tone="err">Nu răspunde</Badge></span>}
                      {t && <div className={cx("mt-1 max-w-[220px] text-[11.5px]", t.ok ? "text-ok" : "text-err")}>{t.ok ? (t.tokens_per_sec ? `${t.tokens_per_sec} tok/s` : `OK · ${t.load_and_reply_s}s`) : t.error}</div>}
                    </td>
                    <td>
                      {x.chat ? <span className="flex items-center gap-1.5">{x.chat_model}{x.think && <Badge tone="brand"><Brain className="size-3" /> Raționament</Badge>}</span> : <span className="text-fg-3">—</span>}
                      {x.chat && h?.reachable && !h.has_chat_model && <div className="text-[11.5px] text-err">Modelul lipsește pe server</div>}
                    </td>
                    <td>
                      {x.embed ? list.embed_model : <span className="text-fg-3">—</span>}
                      {x.embed && h?.reachable && !h.has_embed_model && <div className="text-[11.5px] text-err">Modelul lipsește pe server</div>}
                    </td>
                    <td className="min-w-[120px]">{!x.chat ? <span className="text-fg-3">—</span> : h?.up ? <Load active={h.active} capacity={h.capacity} /> : x.parallel}</td>
                    <td className="num whitespace-nowrap" title={h?.loaded?.map((m) => `${m.name}: ${fmtBytes(m.vram)}`).join("\n")}>{h?.reachable ? fmtBytes(h.vram_used || 0) : "—"}</td>
                    <td>
                      <div className="flex justify-end gap-1">
                        <Button size="sm" variant="ghost" loading={busy === x.url} onClick={() => test(x)}>Testează</Button>
                        <Button size="sm" variant="ghost" title="Editează" onClick={() => setEdit(x)}><Pencil className="size-3.5" /></Button>
                        {!list.implicit && <Button size="sm" variant="ghost" title="Scoate serverul" className="hover:text-err" onClick={() => remove(x)}><Trash2 className="size-3.5" /></Button>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {list && servers.length > 0 && !servers.some((x) => x.chat) && <p className="border-t border-line px-4 py-2.5 text-[12.5px] text-warn">Niciun server nu are model de chat: asistentul nu poate răspunde.</p>}
      {list && servers.length > 0 && !servers.some((x) => x.embed) && <p className="border-t border-line px-4 py-2.5 text-[12.5px] text-warn">Niciun server nu are model de embedding: documentele nu pot fi indexate sau căutate.</p>}
      {edit && list && <ServerDialog initial={edit === "new" ? null : edit} embedModel={list.embed_model} needEmbed={!servers.some((x) => x.embed)}
        onClose={() => setEdit(null)} onSaved={() => { setEdit(null); onChanged(); status(); }} />}
    </Card>
  );
}

/** Adăugare / editare: adresă → verificare → modelele găsite pe server → salvare. */
function ServerDialog({ initial, embedModel, needEmbed, onClose, onSaved }: {
  initial: LlmServer | null; embedModel: string; needEmbed: boolean; onClose: () => void; onSaved: () => void;
}) {
  const [address, setAddress] = useState(initial?.url ?? "");
  const [name, setName] = useState(initial?.name ?? "");
  const [found, setFound] = useState<LlmCheck | null>(null);
  const [chat, setChat] = useState(initial?.chat ? initial.chat_model : "");
  const [emb, setEmb] = useState(initial?.embed ? embedModel : "");
  const [think, setThink] = useState(initial?.think ?? false);
  const [parallel, setParallel] = useState(initial?.parallel ?? 2);
  const [busy, setBusy] = useState("");

  const check = useCallback(async (addr: string, first: boolean) => {
    setBusy("check");
    try {
      const r = await api<LlmCheck>("/api/admin/llm/check", { method: "POST", json: { address: addr } });
      setFound(r);
      if (r.ok) {
        setAddress(r.url);
        const pick = (cur: string, kind: "chat" | "embedding", fallback: string) => r.models.find((m) => m.kind === kind && sameModel(m.name, cur))?.name ?? fallback;
        const embs = r.models.filter((m) => m.kind === "embedding");
        const same = embs.find((m) => sameModel(m.name, embedModel))?.name;
        setChat((c) => pick(c, "chat", first ? r.models.find((m) => m.kind === "chat")?.name ?? "" : ""));
        setEmb((c) => pick(c, "embedding", first ? same ?? (needEmbed ? embs[0]?.name ?? "" : "") : ""));
      }
    } catch (e) { setFound({ ok: false, error: (e as Error).message, url: "", models: [] }); }
    setBusy("");
  }, [embedModel, needEmbed]);
  useEffect(() => { if (!initial) return; const t = setTimeout(() => check(initial.url, false), 0); return () => clearTimeout(t); }, [initial, check]);

  const chats = found?.models?.filter((m) => m.kind === "chat") ?? [];
  const embs = found?.models?.filter((m) => m.kind === "embedding") ?? [];
  const canThink = !!chats.find((m) => m.name === chat)?.thinking;
  const embChanges = !!emb && !sameModel(emb, embedModel);

  async function save() {
    if (embChanges && !confirm(`Modelul de embedding se schimbă din ${embedModel} în ${emb} pentru toată aplicația și toate documentele se reindexează. Celelalte servere cu embedding trebuie să aibă și ele acest model. Continui?`)) return;
    setBusy("save");
    try {
      const r = await api<{ reindexing: boolean }>("/api/admin/llm/servers", { method: "POST", json: {
        old_url: initial?.url ?? null, url: found!.url, name, chat_model: chat, embed_model: emb, think: think && canThink, parallel } });
      toast(r.reindexing ? "Server salvat. Reindexarea documentelor a pornit." : "Server salvat. Modelele se încarcă pe el.");
      onSaved();
    } catch (e) { toast((e as Error).message, "err"); }
    setBusy("");
  }

  return (
    <Modal title={initial ? `Editare: ${initial.name || initial.url}` : "Adaugă server GPU"} onClose={onClose}
      footer={<>
        <Button size="sm" variant="ghost" onClick={onClose}>Renunță</Button>
        <Button size="sm" variant="primary" disabled={!found?.ok || (!chat && !emb) || !!busy} loading={busy === "save"} onClick={save}>{initial ? "Salvează" : "Adaugă"}</Button>
      </>}>
      <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
        <Field label="Adresa serverului Ollama" hint="IP sau domeniu, cu sau fără port (implicit 11434). Pe server: OLLAMA_HOST=0.0.0.0:11434.">
          <Input value={address} autoFocus={!initial} placeholder="192.168.1.20:11434 sau gpu.banca.local" className="font-mono text-[13px]"
            onChange={(e) => { setAddress(e.target.value); setFound(null); }} onKeyDown={(e) => { if (e.key === "Enter" && address.trim() && !busy) check(address, !initial); }} />
        </Field>
        <Button onClick={() => check(address, !initial)} loading={busy === "check"} disabled={!address.trim() || !!busy}><Search className="size-4" /> Verifică</Button>
      </div>
      {found && !found.ok && <p className="rounded-md border border-err/30 bg-err/5 px-3 py-2.5 text-[13px] text-err">{found.error}</p>}
      {found?.ok && <>
        <p className="rounded-md border border-ok/30 bg-ok/5 px-3 py-2.5 text-[13px]">Conectat la <span className="font-mono">{found.url}</span> · {found.models.length} modele găsite</p>
        <Field label="Nume (opțional)"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="ex. GPU 1" /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Model de chat" hint="Scrie răspunsurile pentru utilizatori.">
            <Select value={chat} onChange={(e) => setChat(e.target.value)}>
              <option value="">Fără chat pe acest server</option>
              {chats.map((m) => <option key={m.name} value={m.name}>{m.name}{m.parameters ? ` · ${m.parameters}` : ""}{m.thinking ? " · raționament" : ""}</option>)}
            </Select>
          </Field>
          <Field label="Model de embedding" hint="Pentru căutare și indexare. Este același pentru toată aplicația; schimbarea lui reindexează documentele.">
            <Select value={emb} onChange={(e) => setEmb(e.target.value)}>
              <option value="">Fără embedding pe acest server</option>
              {embs.map((m) => <option key={m.name} value={m.name}>{m.name}</option>)}
            </Select>
          </Field>
        </div>
        {embs.length === 0 && needEmbed && <p className="text-[12.5px] text-warn">Pe acest server nu există un model de embedding, necesar pentru documente. Rulați pe el: <span className="font-mono">ollama pull {embedModel}</span>, apoi apăsați din nou „Verifică”.</p>}
        {embChanges && <p className="text-[12.5px] text-warn">Aplicația folosește acum {embedModel}. Salvarea schimbă modelul peste tot și reindexează documentele.</p>}
        {chat && <div>
          <SettingRow title="Raționament (thinking)" hint={canThink ? "Răspunsuri mai bune la întrebări complexe, dar mai lente." : "Modelul ales nu suportă raționamentul."}>
            <Switch checked={think && canThink} disabled={!canThink} onChange={setThink} />
          </SettingRow>
          <SettingRow title="Utilizatori serviți simultan" hint="Câte răspunsuri scrie serverul în paralel; ceilalți așteaptă la coadă. Pe server setați aceeași valoare: OLLAMA_NUM_PARALLEL.">
            <div className="w-20 shrink-0"><Input type="number" min={1} max={64} value={parallel} onChange={(e) => setParallel(Math.min(64, Math.max(1, +e.target.value || 1)))} className="text-right" /></div>
          </SettingRow>
        </div>}
      </>}
    </Modal>
  );
}
