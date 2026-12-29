"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp, Brain, Check, ChevronDown, Clock, Copy, CornerDownRight, Gauge, Library, LogOut, Menu, Plus, RotateCcw, Search, Settings2, Square, Trash2, Zap,
} from "lucide-react";
import { api, goToLogin, setToken, streamNdjson, fmtMs, type ChatEvent, type Health, type PublicConfig, type Session, type Source } from "@/lib/api";
import { Brand, StatusDot, ThemeToggle, cx } from "@/components/ui";
import { Markdown } from "./Markdown";
import SourceViewer from "@/components/viewer/SourceViewer";
import { SourcesUsed, citedNumbers } from "./SourcesUsed";

type Metrics = { first_token_ms: number; total_ms: number; retrieval_ms: number; thinking_ms?: number | null; tokens_per_sec?: number };
type Msg = { role: "user" | "assistant"; content: string; queue?: number; thinking?: string; query?: string | null; suggestions?: string[]; suggesting?: boolean; sources?: Source[]; metrics?: Metrics; model?: string; error?: string };
type Convo = { id: string; title: string; messages: Msg[]; updated: number };

const STORE = "rag_conversations";
const newId = () => Math.random().toString(36).slice(2, 10);
const SUGGESTIONS = [
  "Ce subiecte acoperă documentele disponibile?",
  "Care sunt comisioanele pentru retragerea de numerar?",
  "Ce obligații are clientul privind contul curent?",
  "Care este procedura de închidere a unui cont?",
];

export default function ChatApp() {
  const [convos, setConvos] = useState<Convo[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [cfg, setCfg] = useState<PublicConfig | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [offline, setOffline] = useState(false);
  const [drawer, setDrawer] = useState<{ sources: Source[]; focus: number } | null>(null);
  const closeViewer = useCallback(() => setDrawer(null), []);
  const [sidebar, setSidebar] = useState(false);     // doar pe ecrane mici (sertar)
  const ctrl = useRef<AbortController | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const ta = useRef<HTMLTextAreaElement>(null);
  const stick = useRef(true);
  const [today, setToday] = useState(0);

  // ---- încărcare inițială ----
  useEffect(() => {
    setToday(new Date().setHours(0, 0, 0, 0));
    try {
      const saved: Convo[] = JSON.parse(localStorage.getItem(STORE) || "[]");
      setConvos(saved);
    } catch {}
    api<Session>("/api/auth/session").then((ss) => {
      setSession(ss);
      if (ss.auth_mode === "ldap" && !ss.user) goToLogin();
    }).catch(() => {});
    api<PublicConfig>("/api/config")
      .then(setCfg)
      .catch(() => setOffline(true));
    const poll = () => api<Health>("/api/health").then((h) => { setHealth(h); setOffline(false); }).catch(() => setOffline(true));
    poll();
    const t = setInterval(poll, 6000);
    return () => clearInterval(t);
  }, []);

  const persist = useCallback((list: Convo[]) => {
    localStorage.setItem(STORE, JSON.stringify(list.slice(0, 100)));
  }, []);

  const active = convos.find((c) => c.id === activeId) ?? null;
  const messages = useMemo(() => active?.messages ?? [], [active]);

  const updateActive = (id: string, fn: (m: Msg[]) => Msg[]) =>
    setConvos((list) => list.map((c) => (c.id === id ? { ...c, messages: fn(c.messages), updated: Date.now() } : c)));

  // ---- scroll ----
  useEffect(() => {
    const el = scroller.current;
    if (el && stick.current && messages.length) el.scrollTop = el.scrollHeight;
  }, [messages]);
  const onScroll = () => {
    const el = scroller.current!;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  };

  const autosize = () => {
    const el = ta.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 220) + "px";
  };
  useEffect(autosize, [input]);

  // ---- trimitere ----
  async function send(text?: string, base?: { id: string; history: Msg[] }) {
    const q = (text ?? input).trim();
    if (!q || busy) return;
    setInput("");
    stick.current = true;

    let id = base?.id ?? activeId;
    let prior = base?.history ?? messages;
    if (!id) {
      id = newId();
      prior = [];
      const c: Convo = { id, title: q.length > 60 ? q.slice(0, 60) + "…" : q, messages: [], updated: Date.now() };
      setConvos((l) => [c, ...l]);
      setActiveId(id);
    }
    const convoId = id;
    const history = prior.filter((m) => !m.error).map(({ role, content }) => ({ role, content }));
    setConvos((list) => list.map((c) => c.id === convoId
      ? { ...c, messages: [...prior, { role: "user", content: q }, { role: "assistant", content: "" }], updated: Date.now() }
      : c));

    setBusy(true);
    const myCtrl = new AbortController();
    ctrl.current = myCtrl;
    const idx = prior.length + 1;                       // poziția fixă a răspunsului în conversație
    const patchLast = (fn: (m: Msg) => Msg) =>
      updateActive(convoId, (ms) => ms.map((m, i) => (i === idx ? fn(m) : m)));
    const release = () => {                             // răspunsul e gata: utilizatorul poate continua
      if (ctrl.current !== myCtrl) return;
      setBusy(false);
      ctrl.current = null;
      setConvos((list) => { persist(list); return list; });
      ta.current?.focus();
    };
    try {
      await streamNdjson<ChatEvent>("/api/chat", { q, history }, (e) => {
        if (e.type === "meta") patchLast((m) => ({ ...m, sources: e.sources, model: e.model, query: e.query }));
        else if (e.type === "queue") patchLast((m) => ({ ...m, queue: e.position }));
        else if (e.type === "thinking") patchLast((m) => ({ ...m, thinking: (m.thinking ?? "") + e.t }));
        else if (e.type === "token") patchLast((m) => ({ ...m, queue: undefined, content: m.content + e.t }));
        else if (e.type === "done") { patchLast((m) => ({ ...m, metrics: e, suggesting: !!e.suggestions_pending })); release(); }
        else if (e.type === "replace") patchLast((m) => ({ ...m, content: e.t }));
        else if (e.type === "suggestions") patchLast((m) => ({ ...m, suggestions: e.items, suggesting: false }));
        else if (e.type === "error") patchLast((m) => ({ ...m, error: e.message }));
      }, myCtrl.signal);
    } catch (err) {
      if ((err as Error).name !== "AbortError") patchLast((m) => ({ ...m, error: (err as Error).message || "Eroare de rețea" }));
      else patchLast((m) => ({ ...m, content: m.content || "_Generare oprită._" }));
    } finally {
      patchLast((m) => (m.suggesting ? { ...m, suggesting: false } : m));
      release();
      setConvos((list) => { persist(list); return list; });
    }
  }

  const regenerate = () => {
    if (!active || busy) return;
    const ms = active.messages;
    const lastUser = [...ms].reverse().findIndex((m) => m.role === "user");
    if (lastUser < 0) return;
    const idx = ms.length - 1 - lastUser;
    send(ms[idx].content, { id: active.id, history: ms.slice(0, idx) });
  };

  const newChat = () => {
    if (busy) ctrl.current?.abort();
    setActiveId(null);
    setInput("");
    ta.current?.focus();
  };
  const removeConvo = (id: string) => {
    setConvos((l) => { const n = l.filter((c) => c.id !== id); persist(n); return n; });
    if (id === activeId) setActiveId(null);
  };

  const statusTone = offline || (health && !health.ollama) ? "err" : health?.indexing ? "warn" : health ? "ok" : "idle";
  const statusText = offline ? "API indisponibil" : health && !health.ollama ? "Ollama indisponibil" : health?.indexing ? "Indexare în curs" : health ? "Operațional" : "Se conectează…";

  const groups: [string, Convo[]][] = [
    ["Astăzi", convos.filter((c) => c.updated >= today)],
    ["Anterior", convos.filter((c) => c.updated < today)],
  ];

  const empty = messages.length === 0;

  const initials = (session?.user?.name ?? "").split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase() || "?";
  const select = (id: string | null) => { if (!busy) { setActiveId(id); setSidebar(false); } };

  return (
    <div className="flex h-full overflow-hidden bg-bg">
      {/* ---------- conversații ---------- */}
      {sidebar && <div className="fixed inset-0 z-30 bg-black/30 lg:hidden" onClick={() => setSidebar(false)} />}
      <aside className={cx("fixed inset-y-0 left-0 z-40 flex w-[264px] flex-col border-r border-line bg-surface transition-transform lg:static lg:translate-x-0",
        sidebar ? "translate-x-0" : "-translate-x-full")}>
        <div className="flex h-14 shrink-0 items-center gap-2.5 border-b border-line px-4">
          <Brand />
        </div>
        <div className="p-3">
          <button onClick={() => { newChat(); setSidebar(false); }}
            className="flex h-9 w-full items-center justify-center gap-2 rounded-md bg-brand text-[13.5px] font-medium text-white transition-colors hover:bg-brand-hover">
            <Plus className="size-4" /> Conversație nouă
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-2 pb-2">
          {groups.map(([label, list]) => list.length > 0 && (
            <div key={label} className="mb-3">
              <div className="px-2.5 pb-1 text-[11px] font-semibold tracking-wider text-fg-3 uppercase">{label}</div>
              {list.map((c) => (
                <div key={c.id} onClick={() => select(c.id)}
                  className={cx("group flex h-9 cursor-pointer items-center gap-2 rounded-md px-2.5 text-[13px] transition-colors",
                    c.id === activeId ? "bg-brand-soft font-medium text-brand-fg" : "text-fg-2 hover:bg-surface-2 hover:text-fg")}>
                  <span className="flex-1 truncate">{c.title}</span>
                  <button onClick={(e) => { e.stopPropagation(); removeConvo(c.id); }} title="Șterge" aria-label="Șterge conversația"
                    className="text-fg-3 opacity-0 transition-opacity group-hover:opacity-100 hover:text-err"><Trash2 className="size-3.5" /></button>
                </div>
              ))}
            </div>
          ))}
        </div>
        <div className="shrink-0 border-t border-line p-2">
          {(session?.user?.role === "admin" || (!session?.user && session?.auth_mode !== "ldap")) && (
            <Link href="/admin" className="flex h-9 items-center gap-2.5 rounded-md px-2.5 text-[13.5px] text-fg-2 hover:bg-surface-2 hover:text-fg">
              <Settings2 className="size-4" /> Administrare
            </Link>
          )}
          {session?.user?.role !== "admin" && session?.library_staff && (
            <Link href="/admin/library" className="flex h-9 items-center gap-2.5 rounded-md px-2.5 text-[13.5px] text-fg-2 hover:bg-surface-2 hover:text-fg">
              <Library className="size-4" /> Bibliotecă documente
            </Link>
          )}
          <div className="flex h-9 items-center gap-2.5 px-2.5 text-[12.5px] text-fg-3" title={health ? `${health.chat_model} · ${health.chunks.toLocaleString("ro")} fragmente` : undefined}>
            <StatusDot tone={statusTone} /> <span className="truncate">{statusText}</span>
          </div>
        </div>
      </aside>

      {/* ---------- zona principală ---------- */}
      <main className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-2 border-b border-line bg-surface px-4">
          <button onClick={() => setSidebar(true)} className="-ml-1 grid size-9 place-items-center rounded-md text-fg-2 hover:bg-surface-2 lg:hidden" aria-label="Conversații">
            <Menu className="size-5" />
          </button>
          <h1 className="min-w-0 flex-1 truncate text-[14px] font-medium">{active?.title ?? "Conversație nouă"}</h1>
          {cfg && <span className="hidden text-[12.5px] text-fg-3 md:inline">{cfg.documents} documente disponibile</span>}
          <ThemeToggle />
          {session?.user && (
            <div className="ml-1 flex items-center gap-2 border-l border-line pl-3">
              <div className="grid size-8 place-items-center rounded-full bg-surface-3 text-[11.5px] font-semibold text-fg-2" title={session.user.email || session.user.username}>{initials}</div>
              <span className="hidden max-w-40 truncate text-[13px] md:inline">{session.user.name}</span>
              <button title="Deconectare" aria-label="Deconectare" onClick={() => { setToken(null); location.assign(session.auth_mode === "ldap" ? "/login" : "/"); }}
                className="grid size-8 place-items-center rounded-md text-fg-3 hover:bg-surface-2 hover:text-fg"><LogOut className="size-4" /></button>
            </div>
          )}
        </header>

        <div ref={scroller} onScroll={onScroll} className="flex-1 overflow-y-auto">
          {empty ? (
            <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col justify-center px-4 py-10 sm:px-6">
              <h2 className="text-center text-[22px] font-semibold">Cu ce vă pot ajuta?</h2>
              {offline && (
                <div className="mt-5 rounded-md border border-err/30 bg-err/5 px-4 py-3 text-center text-[13px] text-err">Serverul nu răspunde.</div>
              )}
              <div className="mt-6 grid gap-3 sm:grid-cols-2">
                {SUGGESTIONS.map((q) => (
                  <button key={q} onClick={() => send(q)}
                    className="flex min-h-16 items-center gap-3 rounded-md border border-line bg-surface px-4 py-3 text-left text-[13.5px] text-fg-2 transition-colors hover:border-brand/50 hover:text-fg">
                    <Search className="size-4 shrink-0 text-fg-3" />
                    <span>{q}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="mx-auto w-full max-w-3xl px-4 pt-6 pb-4 sm:px-6">
              {messages.map((m, i) => m.role === "user" ? (
                <div key={i} className="mb-6 flex justify-end">
                  <div className="max-w-[85%] rounded-md border border-line bg-user px-4 py-2.5 whitespace-pre-wrap text-user-fg">{m.content}</div>
                </div>
              ) : (
                <AssistantMessage key={i} m={m} streaming={busy && i === messages.length - 1} isLast={i === messages.length - 1}
                  onAsk={(q) => send(q)}
                  onCite={(n) => {
                    if (!m.sources?.length) return;
                    // în vizualizator: doar fragmentele citate în răspuns, cu numerele lor [n]
                    const cited = citedNumbers(m.content);
                    const list = m.sources.map((s, i) => ({ ...s, n: i + 1 })).filter((s) => !cited.size || cited.has(s.n) || s.n === n);
                    setDrawer({ sources: list, focus: Math.max(1, list.findIndex((s) => s.n === n) + 1) });
                  }} onRegenerate={regenerate} />
              ))}
            </div>
          )}
        </div>

        {/* ---------- compunere ---------- */}
        <div className="shrink-0 border-t border-line bg-surface px-4 py-3 sm:px-6">
          <form onSubmit={(e) => { e.preventDefault(); if (busy) ctrl.current?.abort(); else send(); }}
            className="mx-auto flex w-full max-w-3xl items-end gap-2 rounded-md border border-line-strong bg-surface px-3 py-2 focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/15">
            <textarea ref={ta} rows={1} value={input} onChange={(e) => setInput(e.target.value)} autoFocus
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }}
              placeholder="Scrieți întrebarea…"
              className="block max-h-[200px] min-h-8 flex-1 resize-none bg-transparent py-1.5 text-[14px] outline-none placeholder:text-fg-3" />
            <button type="submit" disabled={!busy && !input.trim()} title={busy ? "Oprește" : "Trimite (Enter)"} aria-label={busy ? "Oprește" : "Trimite"}
              className={cx("grid size-8 shrink-0 place-items-center rounded-md transition-colors",
                busy ? "bg-fg text-surface" : "bg-brand text-white hover:bg-brand-hover disabled:bg-surface-3 disabled:text-fg-3")}>
              {busy ? <Square className="size-3 fill-current" /> : <ArrowUp className="size-4" strokeWidth={2.4} />}
            </button>
          </form>
        </div>
      </main>

      <SourceViewer sources={drawer?.sources ?? null} focus={drawer?.focus ?? 1}
        onFocus={(n) => setDrawer((d) => d && { ...d, focus: n })} onClose={closeViewer} />
    </div>
  );
}

function AssistantMessage({ m, streaming, isLast, onCite, onRegenerate, onAsk }: {
  m: Msg; streaming: boolean; isLast: boolean; onCite: (n: number) => void; onRegenerate: () => void; onAsk: (q: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mb-7">
      <div className="min-w-0">
        <div className="mb-1.5 text-[12px] font-semibold tracking-wide text-fg-3 uppercase">Asistent</div>
        {m.query && (
          <div className="mb-2 flex items-center gap-1.5 text-[12px] text-fg-3">
            <Search className="size-3" /> <span className="truncate">{m.query}</span>
          </div>
        )}
        {m.thinking && <Thinking text={m.thinking} live={streaming && !m.content} ms={m.metrics?.thinking_ms} />}
        {m.error ? (
          <div className="rounded-md border border-err/30 bg-err/5 px-3.5 py-2.5 text-[13px] text-err">{m.error}</div>
        ) : !m.content && streaming && !m.thinking ? (
          <div className="flex items-center gap-2 py-1.5 text-[13px] text-fg-3">
            <span className="size-3.5 animate-spin rounded-full border-2 border-line-strong border-t-fg-2" />
            {m.queue ? `În așteptare · poziția ${m.queue}` : m.sources ? "Se generează răspunsul…" : "Se caută în documente…"}
          </div>
        ) : (
          m.content && <div className={cx(streaming && "caret")}><Markdown text={m.content} onCite={onCite} /></div>
        )}

        {!streaming && !!m.sources?.length && <SourcesUsed sources={m.sources} answer={m.content} onOpen={onCite} />}

        {!streaming && (m.content || m.error) && (
          <div className="mt-2 flex items-center gap-0.5 text-[11.5px] text-fg-3">
            <IconBtn title="Copiază" onClick={() => { navigator.clipboard.writeText(m.content); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>
              {copied ? <Check className="size-3.5 text-ok" /> : <Copy className="size-3.5" />}
            </IconBtn>
            {isLast && <IconBtn title="Regenerează" onClick={onRegenerate}><RotateCcw className="size-3.5" /></IconBtn>}
            {m.metrics && (
              <div className="ml-2 flex items-center gap-3 tabular-nums">
                <span className="flex items-center gap-1" title="Timp până la primul token"><Zap className="size-3" />{fmtMs(m.metrics.first_token_ms)}</span>
                <span className="flex items-center gap-1" title="Durată totală"><Clock className="size-3" />{fmtMs(m.metrics.total_ms)}</span>
                {m.metrics.tokens_per_sec && <span className="flex items-center gap-1" title="Viteză generare"><Gauge className="size-3" />{m.metrics.tokens_per_sec} tok/s</span>}
              </div>
            )}
          </div>
        )}

        {isLast && !streaming && (m.suggesting || !!m.suggestions?.length) && (
          <FollowUps items={m.suggestions} loading={!!m.suggesting} onAsk={onAsk} />
        )}
      </div>
    </div>
  );
}

/** Întrebări înrudite, generate din documentele găsite; click = trimitere directă. */
function FollowUps({ items, loading, onAsk }: { items?: string[]; loading: boolean; onAsk: (q: string) => void }) {
  return (
    <div className="mt-4">
      <div className="mb-1.5 text-[12px] font-semibold tracking-wide text-fg-3 uppercase">Întrebări înrudite</div>
      <div className="divide-y divide-line rounded-md border border-line bg-surface">
        {loading
          ? [72, 58, 66].map((w, i) => (
              <div key={i} className="flex h-10 items-center px-3.5"><span className="h-2.5 rounded-sm bg-surface-3" style={{ width: `${w}%` }} /></div>
            ))
          : items!.map((q) => (
              <button key={q} onClick={() => onAsk(q)}
                className="flex min-h-10 w-full items-center gap-3 px-3.5 py-2 text-left text-[13.5px] text-fg-2 transition-colors hover:bg-surface-2 hover:text-fg">
                <CornerDownRight className="size-3.5 shrink-0 text-fg-3" />
                <span className="flex-1">{q}</span>
              </button>
            ))}
      </div>
    </div>
  );
}

function IconBtn({ children, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button {...p} className="grid size-7 place-items-center rounded-md transition-colors hover:bg-surface-2 hover:text-fg">{children}</button>;
}

/** Raționamentul modelului (mod thinking): deschis cât timp gândește, apoi pliat. */
function Thinking({ text, live, ms }: { text: string; live: boolean; ms?: number | null }) {
  const [open, setOpen] = useState<boolean | null>(null);
  const shown = open ?? live;
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (live && box.current) box.current.scrollTop = box.current.scrollHeight; }, [text, live]);
  return (
    <div className="mb-3 overflow-hidden rounded-md border border-line bg-surface">
      <button onClick={() => setOpen(!shown)} className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-[12.5px] text-fg-2 hover:text-fg">
        <Brain className="size-3.5 text-fg-3" />
        <span className="font-medium">{live ? "Raționament în curs…" : `Raționament${ms ? ` · ${(ms / 1000).toFixed(1)} s` : ""}`}</span>
        <ChevronDown className={cx("ml-auto size-3.5 transition-transform", shown && "rotate-180")} />
      </button>
      {shown && (
        <div ref={box} className="max-h-56 overflow-y-auto border-t border-line px-3.5 py-2.5 text-[12.5px] leading-relaxed whitespace-pre-wrap text-fg-3">
          {text.trim()}
        </div>
      )}
    </div>
  );
}
