"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Activity, AlertTriangle, Boxes, Cloud, DatabaseBackup, FileStack, FolderTree, LayoutDashboard, Library, LogOut, Menu, MessageSquareText, SlidersHorizontal, UsersRound } from "lucide-react";
import { ApiError, api, getToken, setToken, type Health, type LibraryMe, type Session } from "@/lib/api";
import { Logo, StatusDot, ThemeToggle, cx } from "@/components/ui";

const NAV = [
  { href: "/admin", label: "Dashboard", icon: LayoutDashboard, group: "General" },
  { href: "/admin/monitoring", label: "Monitorizare", icon: Activity, group: "General" },
  { href: "/admin/library", label: "Bibliotecă", icon: Library, group: "Conținut" },
  { href: "/admin/spaces", label: "Spații și roluri", icon: FolderTree, group: "Conținut" },
  { href: "/admin/documents", label: "Index documente", icon: FileStack, group: "Conținut" },
  { href: "/admin/sources", label: "Surse de date", icon: Cloud, group: "Conținut" },
  { href: "/admin/models", label: "Modele AI", icon: Boxes, group: "Sistem" },
  { href: "/admin/access", label: "Utilizatori și acces", icon: UsersRound, group: "Sistem" },
  { href: "/admin/backup", label: "Backup", icon: DatabaseBackup, group: "Sistem" },
  { href: "/admin/settings", label: "Setări RAG", icon: SlidersHorizontal, group: "Sistem" },
];

export default function AdminShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [defaultPw, setDefaultPw] = useState(false);
  const [health, setHealth] = useState<Health | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [lib, setLib] = useState<LibraryMe | null>(null);
  const isAdmin = lib?.admin ?? false;
  const nav = isAdmin ? NAV : NAV.filter((n) => n.href === "/admin/library");
  const [menuAt, setMenuAt] = useState<string | null>(null);   // meniul mobil se închide singur la navigare
  const menu = menuAt === path;
  const setMenu = (open: boolean) => setMenuAt(open ? path : null);

  useEffect(() => {
    if (!getToken()) { router.replace(`/login?next=${encodeURIComponent(location.pathname)}`); return; }
    // administratorii văd toată consola; contributorii / validatorii doar Biblioteca
    api<LibraryMe>("/api/library/me").then((me) => {
      setLib(me);
      if (!me.staff) {
        // sesiune expirată / invalidă -> login; utilizator conectat, dar fără drepturi -> înapoi la asistent
        api<Session>("/api/auth/session").then((s) => {
          if (s.user) { router.replace("/"); return; }
          setToken(null);
          router.replace(`/login?next=${encodeURIComponent(location.pathname)}`);
        }).catch(() => router.replace("/login?next=/admin"));
        return;
      }
      if (me.admin) {
        api<{ default_password: boolean }>("/api/auth/me").then((r) => setDefaultPw(r.default_password)).catch(() => {});
        setReady(true);
      } else {
        setReady(true);
        if (!location.pathname.startsWith("/admin/library")) router.replace("/admin/library");
      }
    }).catch((e) => router.replace(e instanceof ApiError && e.status === 403 ? "/" : "/login?next=/admin"));
    api<Session>("/api/auth/session").then(setSession).catch(() => {});
  }, [router]);

  // numărul de documente de validat (insigna din meniu) — se reîmprospătează periodic și la cerere
  useEffect(() => {
    if (!ready) return;
    const poll = () => api<LibraryMe>("/api/library/me").then(setLib).catch(() => {});
    const t = setInterval(poll, 15000);
    window.addEventListener("library-changed", poll);
    return () => { clearInterval(t); window.removeEventListener("library-changed", poll); };
  }, [ready]);

  useEffect(() => {
    if (!ready || !isAdmin) return;
    const poll = () => api<Health>("/api/health").then(setHealth).catch(() => setHealth(null));
    poll();
    const t = setInterval(poll, 5000);
    return () => clearInterval(t);
  }, [ready, isAdmin]);

  if (!ready) return <div className="grid h-full place-items-center text-[13px] text-fg-3">Se încarcă…</div>;

  const current = nav.find((n) => (n.href === "/admin" ? path === "/admin" : path.startsWith(n.href)));
  const tone = !health ? "err" : !health.ollama ? "err" : health.indexing ? "warn" : "ok";
  const groups = [...new Set(nav.map((n) => n.group))];
  const initials = (session?.user?.name || "Administrator").split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();

  const sidebar = (
    <aside className={cx("fixed inset-y-0 left-0 z-40 flex w-60 flex-col border-r border-line bg-surface transition-transform lg:static lg:translate-x-0", menu ? "translate-x-0" : "-translate-x-full")}>
      <div className="flex h-14 shrink-0 items-center gap-2.5 border-b border-line px-4">
        <Logo size={28} />
        <span className="truncate text-[14px] font-semibold">Knowledge Assistant</span>
      </div>
      <nav className="flex-1 overflow-y-auto px-2 py-3">
        {groups.map((g) => (
          <div key={g} className="mb-3">
            {isAdmin && <div className="px-2.5 pb-1 text-[11px] font-semibold tracking-wider text-fg-3 uppercase">{g}</div>}
            {nav.filter((n) => n.group === g).map((n) => {
              const on = current?.href === n.href;
              return (
                <Link key={n.href} href={n.href}
                  className={cx("flex h-9 items-center gap-2.5 rounded-md px-2.5 text-[13.5px] transition-colors",
                    on ? "bg-brand-soft font-medium text-brand-fg" : "text-fg-2 hover:bg-surface-2 hover:text-fg")}>
                  <n.icon className="size-4 shrink-0" />
                  <span className="flex-1 truncate">{n.label}</span>
                  {n.href === "/admin/library" && !!lib?.counts.pending && (
                    <span className="rounded-sm bg-warn px-1.5 text-[11px] leading-[18px] font-semibold text-white tabular-nums" title="De validat">{lib.counts.pending}</span>
                  )}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>
      <div className="shrink-0 border-t border-line p-2">
        <Link href="/" className="flex h-9 items-center gap-2.5 rounded-md px-2.5 text-[13.5px] text-fg-2 hover:bg-surface-2 hover:text-fg">
          <MessageSquareText className="size-4" /> Asistent
        </Link>
        {isAdmin && (
          <div className="flex h-9 items-center gap-2.5 px-2.5 text-[12.5px] text-fg-3" title={health ? `${health.chat_model} · ${health.embed_model}` : undefined}>
            <StatusDot tone={tone} />
            <span className="truncate">{!health ? "API indisponibil" : !health.ollama ? "Ollama oprit" : health.indexing ? "Indexare în curs" : "Sistem operațional"}</span>
          </div>
        )}
      </div>
    </aside>
  );

  return (
    <div className="flex h-full overflow-hidden bg-bg">
      {sidebar}
      {menu && <div className="fixed inset-0 z-30 bg-black/30 lg:hidden" onClick={() => setMenu(false)} />}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-2 border-b border-line bg-surface px-4 lg:px-6">
          <button onClick={() => setMenu(true)} className="-ml-1 grid size-9 place-items-center rounded-md text-fg-2 hover:bg-surface-2 lg:hidden" aria-label="Meniu"><Menu className="size-5" /></button>
          <span className="hidden text-[13px] text-fg-3 sm:inline">{isAdmin ? "Administrare" : "Documente"}</span>
          <span className="hidden text-fg-3 sm:inline">/</span>
          <span className="truncate text-[13px] font-medium">{current?.label}</span>
          <div className="flex-1" />
          <ThemeToggle />
          <div className="ml-1 flex items-center gap-2 border-l border-line pl-3">
            <div className="grid size-8 place-items-center rounded-full bg-surface-3 text-[11.5px] font-semibold text-fg-2">{initials}</div>
            <span className="hidden max-w-40 truncate text-[13px] md:inline">{session?.user?.name ?? "Administrator"}</span>
            <button onClick={() => { setToken(null); router.push("/login"); }} title="Deconectare" aria-label="Deconectare"
              className="grid size-8 place-items-center rounded-md text-fg-3 hover:bg-surface-2 hover:text-fg"><LogOut className="size-4" /></button>
          </div>
        </header>
        <main className="flex-1 overflow-y-auto">
          {defaultPw && (
            <div className="flex items-center gap-2 border-b border-warn/30 bg-warn/10 px-4 py-2 text-[13px] text-warn lg:px-6">
              <AlertTriangle className="size-4 shrink-0" /> Parola implicită este încă activă.
              <Link href="/admin/settings#securitate" className="font-semibold underline underline-offset-2">Schimbă parola</Link>
            </div>
          )}
          <div className="mx-auto max-w-[1280px] px-4 py-6 lg:px-6">{children}</div>
        </main>
      </div>
    </div>
  );
}

export function PageTitle({ title, action }: { title: string; action?: ReactNode }) {
  return (
    <div className="mb-5 flex min-h-9 flex-wrap items-center gap-3">
      <h1 className="flex-1 text-[20px] font-semibold">{title}</h1>
      {action && <div className="flex flex-wrap items-center gap-2">{action}</div>}
    </div>
  );
}
