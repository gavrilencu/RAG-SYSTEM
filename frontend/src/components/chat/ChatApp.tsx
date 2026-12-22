"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp, BookOpenText, Brain, CornerDownRight, Lightbulb, LogOut, ShieldCheck, Check, ChevronDown, Clock, Copy, FileText, MessageSquarePlus,
  MessagesSquare, PanelLeft, RotateCcw, Scale, Search, Settings2, Sparkles, Square, Trash2, Zap,
} from "lucide-react";
import { api, goToLogin, setToken, streamNdjson, fmtMs, type ChatEvent, type Health, type PublicConfig, type Session, type Source } from "@/lib/api";
import { Logo, StatusDot, ThemeToggle, cx } from "@/components/ui";
import { Markdown } from "./Markdown";
import { Aurora, Orb, Tilt } from "@/components/fx";
import SourceViewer from "@/components/viewer/SourceViewer";
import { SourcesUsed } from "./SourcesUsed";

type Metrics = { first_token_ms: number; total_ms: number; retrieval_ms: number; thinking_ms?: number | null; tokens_per_sec?: number };
type Msg = { role: "user" | "assistant"; content: string; thinking?: string; query?: string | null; suggestions?: string[]; suggesting?: boolean; sources?: Source[]; metrics?: Metrics; model?: string; error?: string };
type Convo = { id: string; title: string; messages: Msg[]; updated: number };

const STORE = "rag_conversations";
const newId = () => Math.random().toString(36).slice(2, 10);
const SUGGESTIONS = [
  { icon: BookOpenText, title: "Prezentare generală", q: "Ce subiecte acoperă documentele din baza de cunoștințe?" },
  { icon: Scale, title: "Tarife și comisioane", q: "Care sunt comisioanele pentru retragerea de numerar?" },
  { icon: FileText, title: "Obligații contractuale", q: "Ce obligații are clientul privind contul curent?" },
  { icon: Search, title: "Proceduri", q: "Care este procedura de închidere a unui cont?" },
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
  const [sidebar, setSidebar] = useState(true);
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
        else if (e.type === "thinking") patchLast((m) => ({ ...m, thinking: (m.thinking ?? "") + e.t }));
        else if (e.type === "token") patchLast((m) => ({ ...m, content: m.content + e.t }));
        else if (e.type === "done") { patchLast((m) => ({ ...m, metrics: e, suggesting: !!e.suggestions_pending })); release(); }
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

  const spot = (e: React.PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty("--mx", `${e.clientX - r.left}px`);
    e.currentTarget.style.setProperty("--my", `${e.clientY - r.top}px`);
  };
  const empty = messages.length === 0;

  return (
    <div className="relative flex h-full overflow-hidden bg-bg">
      <Aurora intensity={empty ? 1 : 0.45} />

      {/* ---------- Sidebar conversații ---------- */}
      <aside className={cx("glass-strong relative z-10 flex shrink-0 flex-col border-y-0 border-l-0 transition-[width] duration-300", sidebar ? "w-[284px]" : "w-0 overflow-hidden border-r-0")}>
        <div className="flex items-center gap-3 px-4 pt-4 pb-3">
          <Logo />
          <div className="min-w-0">
            <div className="truncate text-[15px] font-semibold tracking-tight">Knowledge Assistant</div>
            <div className="flex items-center gap-1.5 text-[11.5px] text-fg-3"><ShieldCheck className="size-3 text-ok" /> Enterprise · 100% local</div>
          </div>
        </div>
        <div className="px-3 pb-3">
          <button onClick={newChat}
            className="group relative flex h-10 w-full items-center justify-center gap-2 overflow-hidden rounded-xl bg-gradient-to-r from-brand to-indigo-500 text-sm font-semibold text-white shadow-[0_8px_20px_-8px] shadow-brand/60 transition hover:shadow-brand/80 active:scale-[0.98]">
            <span className="absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-white/25 to-transparent transition-transform duration-700 group-hover:translate-x-full" />
            <MessageSquarePlus className="size-4" /> Conversație nouă
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-2 pb-2">
          {convos.length === 0 && <p className="px-3 py-6 text-center text-[12.5px] text-fg-3">Conversațiile tale vor apărea aici.</p>}
          {groups.map(([label, list]) => list.length > 0 && (
            <div key={label} className="mb-2">
              <div className="px-3 pt-2 pb-1 text-[11px] font-semibold tracking-wider text-fg-3 uppercase">{label}</div>
              {list.map((c) => (
                <div key={c.id} onClick={() => !busy && setActiveId(c.id)}
                  className={cx("group relative flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-[13px] transition",
                    c.id === activeId ? "bg-brand-soft/80 font-medium text-brand-fg" : "text-fg-2 hover:bg-surface-2/70 hover:text-fg")}>
                  {c.id === activeId && <span className="absolute top-1.5 bottom-1.5 left-0 w-[3px] rounded-full bg-gradient-to-b from-brand to-violet-500" />}
                  <MessagesSquare className="size-3.5 shrink-0 opacity-60" />
                  <span className="flex-1 truncate">{c.title}</span>
                  <button onClick={(e) => { e.stopPropagation(); removeConvo(c.id); }} title="Șterge conversația"
                    className="opacity-0 transition group-hover:opacity-100 hover:text-err"><Trash2 className="size-3.5" /></button>
                </div>
              ))}
            </div>
          ))}
        </div>
        <div className="space-y-2 border-t border-glass-line px-3 py-3 text-xs text-fg-2">
          <div className="rounded-xl border border-glass-line bg-surface/40 px-3 py-2.5">
            <div className="flex items-center gap-2 font-medium text-fg"><StatusDot tone={statusTone} /> {statusText}</div>
            {health && (
              <div className="mt-1.5 flex items-center justify-between text-[11px] text-fg-3">
                <span className="truncate">{health.chat_model}</span>
                <span className="tabular-nums">{health.chunks.toLocaleString("ro")} fragmente</span>
              </div>
            )}
          </div>
          {(session?.user?.role === "admin" || (!session?.user && session?.auth_mode !== "ldap")) && (
            <Link href="/admin" className="flex items-center gap-2 rounded-xl px-3 py-2 font-medium text-fg-2 transition hover:bg-surface-2/70 hover:text-fg">
              <Settings2 className="size-3.5" /> Panou de administrare
            </Link>
          )}
          {session?.user && (
            <div className="flex items-center gap-2.5 rounded-xl px-2 py-1.5">
              <div className="grid size-8 shrink-0 place-items-center rounded-full bg-gradient-to-br from-brand to-violet-500 text-[11px] font-bold text-white">
                {session.user.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase() || "?"}
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[12.5px] font-medium text-fg">{session.user.name}</div>
                <div className="truncate text-[11px] text-fg-3">{session.user.role === "admin" ? "Administrator" : "Utilizator"}{session.user.email && ` · ${session.user.email}`}</div>
              </div>
              <button title="Deconectare" onClick={() => { setToken(null); location.assign(session.auth_mode === "ldap" ? "/login" : "/"); }}
                className="grid size-8 place-items-center rounded-lg text-fg-3 transition hover:bg-surface-2/70 hover:text-fg"><LogOut className="size-3.5" /></button>
            </div>
          )}
        </div>
      </aside>

      {/* ---------- Zona principală ---------- */}
      <main className="spotlight relative z-0 flex min-w-0 flex-1 flex-col" onPointerMove={spot}>
        <header className="glass relative z-10 flex h-[60px] shrink-0 items-center gap-3 border-x-0 border-t-0 px-4">
          <button onClick={() => setSidebar((s) => !s)} className="grid size-9 place-items-center rounded-lg text-fg-2 hover:bg-surface-2/70" title="Comută bara laterală">
            <PanelLeft className="size-[18px]" />
          </button>
          <h1 className="truncate text-[15px] font-semibold">{active?.title ?? "Conversație nouă"}</h1>
          <div className="flex-1" />
          {health && (
            <div className="hidden items-center gap-2 rounded-full border border-glass-line bg-surface/50 px-3 py-1.5 text-[12px] text-fg-2 md:flex">
              <span className={cx("size-1.5 rounded-full", busy ? "animate-ping bg-brand" : "bg-ok")} />
              {busy ? "Analizez documentele…" : <>Asistent activ · <span className="font-medium text-fg">{cfg?.documents ?? "…"} documente</span></>}
            </div>
          )}
          <ThemeToggle />
        </header>

        <div ref={scroller} onScroll={onScroll} className="relative flex-1 overflow-y-auto">
          {empty ? (
            <div className="mx-auto flex min-h-full max-w-3xl flex-col items-center justify-center-safe px-6 pt-4 pb-10 text-center">
              {/* scena 3D */}
              <div className="relative -mb-4 size-[250px] shrink-0 [@media(min-height:860px)]:size-[300px] [@media(min-height:980px)]:size-[360px]">
                <div className="absolute inset-10 rounded-full bg-brand/20 blur-3xl" />
                <Orb className="relative size-full" activity={busy ? 1 : 0} />
              </div>
              <div className="stagger flex flex-col items-center">
                <div className="mb-3 inline-flex items-center gap-1.5 rounded-full border border-glass-line bg-surface/60 px-3 py-1 text-[11.5px] font-medium text-fg-2 backdrop-blur">
                  <Sparkles className="size-3 text-brand" /> Inteligență artificială privată, pe serverele companiei
                </div>
                <h2 className="text-gradient text-[34px] leading-tight font-semibold tracking-tight sm:text-[40px]">Cu ce te pot ajuta astăzi?</h2>
              </div>
              {offline && (
                <div className="mt-6 rounded-xl border border-err/30 bg-err/5 px-4 py-3 text-[13px] text-err">
                  Nu mă pot conecta la API. Pornește backend-ul: <code className="font-mono">python backend/main.py</code>
                </div>
              )}
              <div className="stagger mt-7 grid w-full gap-3 text-left sm:grid-cols-2">
                {SUGGESTIONS.map((s) => (
                  <Tilt as="button" key={s.q} onClick={() => send(s.q)} max={7}
                    className="glass group flex gap-3.5 rounded-2xl p-4 text-left shadow-card hover:border-brand/40 hover:shadow-pop">
                    <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-brand/15 to-violet-500/15 text-brand transition group-hover:scale-110" style={{ transform: "translateZ(24px)" }}>
                      <s.icon className="size-[18px]" />
                    </span>
                    <div style={{ transform: "translateZ(14px)" }}>
                      <div className="text-[13.5px] font-semibold">{s.title}</div>
                      <div className="mt-0.5 text-[12.5px] text-fg-3">{s.q}</div>
                    </div>
                  </Tilt>
                ))}
              </div>
            </div>
          ) : (
            <div className="mx-auto max-w-[840px] px-6 pt-7 pb-4">
              {messages.map((m, i) => m.role === "user" ? (
                <div key={i} className="mb-6 flex animate-fade-up justify-end">
                  <div className="max-w-[78%] rounded-2xl rounded-br-md bg-gradient-to-br from-brand to-indigo-600 px-4 py-2.5 whitespace-pre-wrap text-white shadow-[0_10px_24px_-12px] shadow-brand/70">{m.content}</div>
                </div>
              ) : (
                <AssistantMessage key={i} m={m} streaming={busy && i === messages.length - 1} isLast={i === messages.length - 1}
                  onAsk={(q) => send(q)}
                  onCite={(n) => m.sources?.length && setDrawer({ sources: m.sources, focus: n })} onRegenerate={regenerate} />
              ))}
            </div>
          )}
        </div>

        {/* ---------- Composer ---------- */}
        <div className="relative z-10 px-6 pt-2 pb-4">
          <form onSubmit={(e) => { e.preventDefault(); if (busy) ctrl.current?.abort(); else send(); }}
            className={cx("glass-strong glow-border mx-auto max-w-[840px] rounded-2xl shadow-pop transition", busy && "is-active")}>
            <textarea ref={ta} rows={1} value={input} onChange={(e) => setInput(e.target.value)} autoFocus
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }}
              placeholder="Pune o întrebare despre documentele tale…"
              className="block max-h-[220px] w-full resize-none bg-transparent px-4 pt-3.5 pb-1 text-[14.5px] outline-none placeholder:text-fg-3" />
            <div className="flex items-center gap-2 px-3 pt-1 pb-2.5">
              <span className="hidden items-center gap-1.5 text-[11.5px] text-fg-3 sm:flex">
                <Kbd>Enter</Kbd> trimite <span className="mx-1">·</span> <Kbd>Shift</Kbd>+<Kbd>Enter</Kbd> rând nou
              </span>
              <div className="flex-1" />
              <button type="submit" disabled={!busy && !input.trim()} title={busy ? "Oprește generarea" : "Trimite"}
                className={cx("grid size-9 place-items-center rounded-xl transition active:scale-95",
                  busy ? "bg-fg text-surface" : "bg-gradient-to-br from-brand to-indigo-500 text-white shadow-[0_6px_16px_-6px] shadow-brand/70 hover:brightness-110 disabled:bg-none disabled:bg-surface-3 disabled:text-fg-3 disabled:shadow-none")}>
                {busy ? <Square className="size-3.5 fill-current" /> : <ArrowUp className="size-[18px]" strokeWidth={2.4} />}
              </button>
            </div>
          </form>
          <p className="mt-2 text-center text-[11px] text-fg-3">Generat local, exclusiv din documentele indexate. Verifică informațiile critice în sursa originală.</p>
        </div>
      </main>

      <SourceViewer sources={drawer?.sources ?? null} focus={drawer?.focus ?? 1}
        onFocus={(n) => setDrawer((d) => d && { ...d, focus: n })} onClose={closeViewer} />
    </div>
  );
}

function Kbd({ children }: { children: React.ReactNode }) {
  return <kbd className="rounded border border-b-2 border-line-strong bg-surface-2 px-1.5 text-[10.5px] text-fg-2">{children}</kbd>;
}

function AssistantMessage({ m, streaming, isLast, onCite, onRegenerate, onAsk }: {
  m: Msg; streaming: boolean; isLast: boolean; onCite: (n: number) => void; onRegenerate: () => void; onAsk: (q: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mb-7 flex animate-fade-up gap-3.5">
      <div className={cx("ai-ring mt-0.5 h-fit rounded-[30%]", streaming && "is-active")}><Logo size={30} /></div>
      <div className="min-w-0 flex-1">
        <div className="mb-1 flex items-center gap-2 text-[13px] font-semibold">
          Asistent {m.model && <span className="rounded-full border border-line bg-surface-2 px-2 text-[11px] font-medium text-fg-3">{m.model}</span>}
        </div>
        {m.query && (
          <div className="mb-2 flex items-center gap-1.5 text-[12px] text-fg-3" title="Întrebarea de continuare a fost completată cu contextul conversației înainte de căutare">
            <Search className="size-3" /> Am căutat: <span className="text-fg-2 italic">„{m.query}”</span>
          </div>
        )}
        {m.thinking && <Thinking text={m.thinking} live={streaming && !m.content} ms={m.metrics?.thinking_ms} />}
        {m.error ? (
          <div className="rounded-lg border border-err/30 bg-err/5 px-3.5 py-2.5 text-[13px] text-err">Nu s-a putut genera răspunsul: {m.error}</div>
        ) : !m.content && streaming && !m.thinking ? (
          <div className="flex items-center gap-2 py-1.5 text-[13px] text-fg-3">
            <span className="flex gap-1">{[0, 1, 2].map((i) => <span key={i} className="size-1.5 animate-bounce rounded-full bg-fg-3" style={{ animationDelay: `${i * 0.15}s` }} />)}</span>
            {m.sources ? `Am găsit ${m.sources.length} fragmente relevante, generez răspunsul…` : "Caut în documente…"}
          </div>
        ) : (
          m.content && <div className={cx(streaming && "caret")}><Markdown text={m.content} onCite={onCite} /></div>
        )}

        {!streaming && !!m.sources?.length && <SourcesUsed sources={m.sources} answer={m.content} onOpen={onCite} />}

        {!streaming && (m.content || m.error) && (
          <div className="mt-2.5 flex items-center gap-0.5 text-[11.5px] text-fg-3">
            <IconBtn title="Copiază" onClick={() => { navigator.clipboard.writeText(m.content); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>
              {copied ? <Check className="size-3.5 text-ok" /> : <Copy className="size-3.5" />}
            </IconBtn>
            {isLast && <IconBtn title="Regenerează" onClick={onRegenerate}><RotateCcw className="size-3.5" /></IconBtn>}
            {m.metrics && (
              <div className="ml-2 flex items-center gap-3 tabular-nums">
                <span className="flex items-center gap-1" title="Timp până la primul token"><Zap className="size-3" />{fmtMs(m.metrics.first_token_ms)}</span>
                <span className="flex items-center gap-1" title="Durată totală"><Clock className="size-3" />{fmtMs(m.metrics.total_ms)}</span>
                {m.metrics.tokens_per_sec && <span className="flex items-center gap-1" title="Viteză generare"><Sparkles className="size-3" />{m.metrics.tokens_per_sec} tok/s</span>}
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

/** „Te-ar mai putea interesa…” — întrebări generate din documentele găsite; click = trimitere directă. */
function FollowUps({ items, loading, onAsk }: { items?: string[]; loading: boolean; onAsk: (q: string) => void }) {
  return (
    <div className="mt-4 animate-fade-up">
      <div className="mb-2 flex items-center gap-1.5 text-[12px] font-semibold tracking-wide text-fg-3 uppercase">
        <Lightbulb className="size-3.5 text-amber-500" /> Te-ar mai putea interesa
      </div>
      <div className="stagger flex flex-col gap-1.5">
        {loading
          ? [72, 58, 66].map((w, i) => (
              <div key={i} className="glass flex h-10 items-center gap-3 rounded-xl px-3.5">
                <span className="size-3.5 rounded-full bg-surface-3" />
                <span className="h-2.5 animate-pulse rounded-full bg-surface-3" style={{ width: `${w}%`, animationDelay: `${i * 0.15}s` }} />
              </div>
            ))
          : items!.map((q) => (
              <button key={q} onClick={() => onAsk(q)}
                className="glass group flex min-h-10 items-center gap-3 rounded-xl px-3.5 py-2 text-left text-[13.5px] text-fg-2 shadow-soft transition hover:-translate-y-px hover:border-brand/50 hover:bg-brand-soft/40 hover:text-fg">
                <CornerDownRight className="size-3.5 shrink-0 text-fg-3 transition group-hover:text-brand" />
                <span className="flex-1">{q}</span>
                <ArrowUp className="size-3.5 shrink-0 rotate-45 text-fg-3 opacity-0 transition group-hover:text-brand group-hover:opacity-100" />
              </button>
            ))}
      </div>
    </div>
  );
}

function IconBtn({ children, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button {...p} className="grid size-7 place-items-center rounded-md transition hover:bg-surface-2 hover:text-fg">{children}</button>;
}

/** Raționamentul modelului (mod thinking): deschis cât timp gândește, apoi pliat. */
function Thinking({ text, live, ms }: { text: string; live: boolean; ms?: number | null }) {
  const [open, setOpen] = useState<boolean | null>(null);
  const shown = open ?? live;
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (live && box.current) box.current.scrollTop = box.current.scrollHeight; }, [text, live]);
  return (
    <div className="mb-3 overflow-hidden rounded-xl border border-line bg-surface-2/50">
      <button onClick={() => setOpen(!shown)} className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-[12.5px] text-fg-2 hover:text-fg">
        <Brain className={cx("size-3.5 text-violet-500", live && "animate-pulse")} />
        <span className="font-medium">{live ? "Raționează…" : `A raționat${ms ? ` ${(ms / 1000).toFixed(1)} s` : ""}`}</span>
        <ChevronDown className={cx("ml-auto size-3.5 transition-transform", shown && "rotate-180")} />
      </button>
      {shown && (
        <div ref={box} className="max-h-56 overflow-y-auto border-t border-line px-3.5 py-2.5 text-[12.5px] leading-relaxed whitespace-pre-wrap text-fg-3 italic">
          {text.trim()}
        </div>
      )}
    </div>
  );
}
