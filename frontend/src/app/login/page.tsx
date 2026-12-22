"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Loader2, Lock, MonitorCheck, ShieldCheck, User } from "lucide-react";
import { API_BASE, api, setToken, type Identity, type Session } from "@/lib/api";
import { Button, Input, Logo, ThemeToggle } from "@/components/ui";
import { Aurora, Orb, Tilt } from "@/components/fx";

export default function LoginPage() {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [session, setSession] = useState<Session | null>(null);
  const [sso, setSso] = useState<{ state: "idle" | "trying" | "failed"; msg?: string }>({ state: "idle" });

  function finish(r: { token: string; user: Identity }, isRequired: boolean) {
    setToken(r.token);
    const next = new URLSearchParams(location.search).get("next");
    const safe = next && next.startsWith("/") && !next.startsWith("//") ? next : null;   // fără redirecționări externe
    router.push(safe && !(safe.startsWith("/admin") && r.user.role !== "admin") ? safe : r.user.role === "admin" && !isRequired ? "/admin" : "/");
  }

  /** Login automat cu contul Windows: browserul răspunde singur la „WWW-Authenticate: Negotiate” cu tichetul Kerberos. */
  async function trySso(isRequired: boolean) {
    setSso({ state: "trying" });
    try {
      const res = await fetch(`${API_BASE}/api/auth/sso`, { credentials: "include" });
      const j = await res.json().catch(() => ({}));
      if (res.ok) return finish(j, isRequired);
      setSso({ state: "failed", msg: res.status === 401 ? "Calculatorul nu a trimis un tichet Kerberos (nu e în domeniu sau adresa nu e în zona Intranet)." : j.detail });
    } catch {
      setSso({ state: "failed", msg: "Serverul nu răspunde." });
    }
  }

  useEffect(() => {
    api<Session>("/api/auth/session").then((s) => {
      setSession(s);
      if (s.sso_enabled && !new URLSearchParams(location.search).has("manual")) trySso(s.auth_mode === "ldap");
    }).catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const ldap = !!session?.ldap_enabled;
  const required = session?.auth_mode === "ldap";
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      const r = await api<{ token: string; user: Identity }>("/api/auth/login", { method: "POST", json: { username, password } });
      finish(r, required);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="relative grid h-full overflow-hidden bg-bg lg:grid-cols-2">
      <Aurora />
      <div className="absolute top-4 right-4 z-20"><ThemeToggle /></div>

      {/* Scena 3D */}
      <div className="relative hidden items-center justify-center lg:flex">
        <div className="absolute size-[520px] rounded-full bg-brand/15 blur-3xl" />
        <Orb className="relative size-[560px]" density={1.2} />
        <div className="absolute bottom-12 left-12 max-w-sm">
          <div className="text-gradient text-3xl font-semibold tracking-tight">Cunoașterea companiei, la o întrebare distanță.</div>
          <p className="mt-2 text-sm text-fg-2">Modele AI rulate integral pe infrastructura internă. Nicio dată nu părăsește organizația.</p>
        </div>
      </div>

      {/* Autentificare */}
      <div className="relative z-10 flex items-center justify-center px-4">
        <div className="w-full max-w-[400px] animate-fade-up">
          <div className="mb-7 flex flex-col items-center text-center">
            <Logo size={52} />
            <h1 className="mt-4 text-[22px] font-semibold tracking-tight">{ldap ? "Autentificare" : "Consola de administrare"}</h1>
            <p className="mt-1 text-[13px] text-fg-3">
              {ldap ? "Folosește contul tău de domeniu (același ca la Windows)." : "Configurează modelele AI, documentele și comportamentul asistentului."}
            </p>
          </div>
          <Tilt max={4} className="glass-strong rounded-2xl shadow-pop">
            {sso.state === "trying" ? (
              <div className="flex flex-col items-center gap-3 p-10 text-center">
                <Loader2 className="size-7 animate-spin text-brand" />
                <div className="font-semibold">Te autentificăm cu contul Windows…</div>
                <p className="text-[12.5px] text-fg-3">Fără parolă, folosind sesiunea din domeniu.</p>
              </div>
            ) : (
            <form onSubmit={submit} className="p-7">
              {sso.state === "failed" && (
                <div className="mb-5 rounded-xl border border-warn/30 bg-warn/10 px-3.5 py-2.5 text-[12.5px] text-fg-2">
                  <div className="flex items-center gap-1.5 font-semibold text-warn"><MonitorCheck className="size-4" /> Autentificarea automată nu a reușit</div>
                  <p className="mt-0.5">{sso.msg} Folosește utilizatorul și parola.</p>
                  <button type="button" onClick={() => trySso(required)} className="mt-1 font-medium text-brand hover:underline">Reîncearcă automat</button>
                </div>
              )}
              {ldap && (
                <>
                  <label className="mb-1.5 block text-[13px] font-medium">Utilizator</label>
                  <div className="relative mb-4">
                    <User className="pointer-events-none absolute top-3 left-3 size-4 text-fg-3" />
                    <Input autoFocus autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} className="h-10 bg-surface/70 pl-9" placeholder="prenume.nume" />
                  </div>
                </>
              )}
              <label className="mb-1.5 block text-[13px] font-medium">{ldap ? "Parolă" : "Parolă administrator"}</label>
              <div className="relative">
                <Lock className="pointer-events-none absolute top-2.5 left-3 size-4 text-fg-3" />
                <Input type="password" autoFocus={!ldap} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className="h-10 bg-surface/70 pl-9" placeholder="••••••••" />
              </div>
              {error && <p className="mt-2 text-[13px] text-err">{error}</p>}
              <Button variant="primary" className="mt-5 h-10 w-full bg-gradient-to-r from-brand to-indigo-500 shadow-[0_8px_20px_-8px] shadow-brand/60" loading={loading} disabled={!password}>
                Autentificare <ArrowRight className="size-4" />
              </Button>
              <div className="mt-5 flex items-center justify-center gap-1.5 text-xs text-fg-3">
                <ShieldCheck className="size-3.5 text-ok" /> Sesiune criptată · expiră după 12 ore
              </div>
              {ldap && <p className="mt-3 text-center text-[11.5px] text-fg-3">Acces de urgență: utilizator <code className="font-mono text-fg-2">admin</code> + parola locală.</p>}
            </form>
            )}
          </Tilt>
          {!required && (
            <Link href="/" className="mt-6 flex items-center justify-center gap-1.5 text-[13px] text-fg-2 hover:text-fg">
              <ArrowLeft className="size-3.5" /> Înapoi la asistent
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
