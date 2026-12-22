"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Activity, AlertTriangle, Boxes, Cloud, DatabaseBackup, FileStack, LayoutDashboard, LogOut, MessageSquareText, SlidersHorizontal, UsersRound } from "lucide-react";
import { ApiError, api, getToken, setToken, type Health, type Session } from "@/lib/api";
import { Logo, StatusDot, ThemeToggle, cx } from "@/components/ui";
import { Aurora } from "@/components/fx";

const NAV = [
  { href: "/admin", label: "Dashboard", icon: LayoutDashboard },
  { href: "/admin/monitoring", label: "Monitorizare", icon: Activity },
  { href: "/admin/models", label: "Modele AI", icon: Boxes },
  { href: "/admin/documents", label: "Documente", icon: FileStack },
  { href: "/admin/sources", label: "Surse de date", icon: Cloud },
  { href: "/admin/access", label: "Utilizatori și acces", icon: UsersRound },
  { href: "/admin/backup", label: "Backup", icon: DatabaseBackup },
  { href: "/admin/settings", label: "Setări RAG", icon: SlidersHorizontal },
];

export default function AdminShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [defaultPw, setDefaultPw] = useState(false);
  const [health, setHealth] = useState<Health | null>(null);
  const [session, setSession] = useState<Session | null>(null);

  useEffect(() => {
    if (!getToken()) { router.replace("/login?next=/admin"); return; }
    api<{ default_password: boolean }>("/api/auth/me")
      .then((r) => { setDefaultPw(r.default_password); setReady(true); })
      .catch((e) => router.replace(e instanceof ApiError && e.status === 403 ? "/" : "/login?next=/admin"));
    api<Session>("/api/auth/session").then(setSession).catch(() => {});
  }, [router]);

  useEffect(() => {
    if (!ready) return;
    const poll = () => api<Health>("/api/health").then(setHealth).catch(() => setHealth(null));
    poll();
    const t = setInterval(poll, 5000);
    return () => clearInterval(t);
  }, [ready]);

  if (!ready) return <div className="grid h-full place-items-center text-sm text-fg-3">Se verifică sesiunea…</div>;

  const current = NAV.find((n) => (n.href === "/admin" ? path === "/admin" : path.startsWith(n.href)));
  const tone = !health ? "err" : !health.ollama ? "err" : health.indexing ? "warn" : "ok";

  return (
    <div className="relative flex h-full overflow-hidden bg-bg">
      <Aurora intensity={0.5} />
      <aside className="glass-strong relative z-10 flex w-[252px] shrink-0 flex-col border-y-0 border-l-0">
        <div className="flex items-center gap-3 px-4 pt-4 pb-5">
          <Logo />
          <div>
            <div className="text-[15px] font-semibold tracking-tight">Knowledge Assistant</div>
            <div className="text-[11.5px] text-fg-3">Consolă de administrare</div>
          </div>
        </div>
        <nav className="flex-1 space-y-0.5 px-3">
          <div className="px-2 pb-1.5 text-[11px] font-semibold tracking-wider text-fg-3 uppercase">Administrare</div>
          {NAV.map((n) => {
            const on = current?.href === n.href;
            return (
              <Link key={n.href} href={n.href}
                className={cx("relative flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13.5px] transition",
                  on ? "bg-brand-soft/80 font-semibold text-brand-fg" : "text-fg-2 hover:bg-surface-2/70 hover:text-fg")}>
                {on && <span className="absolute top-1.5 bottom-1.5 left-0 w-[3px] rounded-full bg-gradient-to-b from-brand to-violet-500" />}
                <n.icon className="size-4" /> {n.label}
              </Link>
            );
          })}
          <div className="px-2 pt-5 pb-1.5 text-[11px] font-semibold tracking-wider text-fg-3 uppercase">Aplicație</div>
          <Link href="/" className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13.5px] text-fg-2 transition hover:bg-surface-2 hover:text-fg">
            <MessageSquareText className="size-4" /> Deschide asistentul
          </Link>
        </nav>
        <div className="space-y-2 border-t border-line p-3 text-xs">
          <div className="rounded-xl border border-glass-line bg-surface/40 px-3 py-2.5">
            <div className="flex items-center gap-2 font-medium">
              <StatusDot tone={tone} />
              {!health ? "API indisponibil" : !health.ollama ? "Ollama oprit" : health.indexing ? "Indexare în curs" : "Toate sistemele OK"}
            </div>
            {health && <div className="mt-1 truncate text-fg-3">{health.chat_model} · {health.embed_model}</div>}
          </div>
          {session?.user && (
            <div className="truncate px-3 text-[11.5px] text-fg-3">Conectat: <span className="font-medium text-fg-2">{session.user.name}</span></div>
          )}
          <button onClick={() => { setToken(null); router.push("/login"); }}
            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-fg-2 transition hover:bg-surface-2 hover:text-fg">
            <LogOut className="size-3.5" /> Deconectare
          </button>
        </div>
      </aside>

      <div className="relative z-0 flex min-w-0 flex-1 flex-col">
        <header className="glass relative z-10 flex h-[60px] shrink-0 items-center gap-3 border-x-0 border-t-0 px-8">
          <span className="text-[13px] text-fg-3">Administrare</span>
          <span className="text-fg-3">/</span>
          <span className="text-[13px] font-semibold">{current?.label}</span>
          <div className="flex-1" />
          <ThemeToggle />
        </header>
        <main className="flex-1 overflow-y-auto">
          {defaultPw && (
            <div className="flex items-center gap-2 border-b border-warn/30 bg-warn/10 px-8 py-2.5 text-[13px] text-warn">
              <AlertTriangle className="size-4" /> Folosești parola implicită.
              <Link href="/admin/settings#securitate" className="font-semibold underline underline-offset-2">Schimb-o acum</Link>
            </div>
          )}
          <div className="mx-auto max-w-6xl px-8 py-7">{children}</div>
        </main>
      </div>
    </div>
  );
}

export function PageTitle({ title, desc, action }: { title: string; desc: string; action?: ReactNode }) {
  return (
    <div className="mb-6 flex items-end gap-4">
      <div className="flex-1">
        <h1 className="text-gradient text-[26px] font-semibold tracking-tight">{title}</h1>
        <p className="mt-1 text-[13.5px] text-fg-2">{desc}</p>
      </div>
      {action}
    </div>
  );
}
