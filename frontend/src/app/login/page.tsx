"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Loader2 } from "lucide-react";
import { API_BASE, api, setToken, type Identity, type Session } from "@/lib/api";
import { Button, Field, Input, Logo, ThemeToggle } from "@/components/ui";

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
    router.push(safe && !(safe.startsWith("/admin") && !safe.startsWith("/admin/library") && r.user.role !== "admin") ? safe : r.user.role === "admin" && !isRequired ? "/admin" : "/");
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
    <div className="flex h-full flex-col overflow-y-auto bg-bg">
      <header className="flex h-14 shrink-0 items-center gap-2.5 border-b border-line bg-surface px-4 sm:px-6">
        <Logo size={28} />
        <span className="flex-1 truncate text-[14px] font-semibold">Knowledge Assistant</span>
        <ThemeToggle />
      </header>

      <div className="flex flex-1 items-center justify-center px-4 py-10">
        <div className="w-full max-w-[380px]">
          <div className="rounded-md border border-line bg-surface">
            <div className="border-b border-line px-6 py-4">
              <h1 className="text-[16px] font-semibold">{ldap ? "Autentificare" : "Administrare"}</h1>
            </div>
            {sso.state === "trying" ? (
              <div className="flex items-center justify-center gap-2.5 px-6 py-10 text-[13.5px] text-fg-2">
                <Loader2 className="size-4 animate-spin" /> Autentificare cu contul Windows…
              </div>
            ) : (
              <form onSubmit={submit} className="space-y-4 px-6 py-5">
                {sso.state === "failed" && (
                  <div className="rounded-md border border-warn/30 bg-warn/10 px-3 py-2.5 text-[12.5px] text-fg-2">
                    <div className="font-medium text-warn">Autentificarea automată nu a reușit</div>
                    {sso.msg && <div className="mt-0.5">{sso.msg}</div>}
                    <button type="button" onClick={() => trySso(required)} className="mt-1 font-medium text-brand hover:underline">Reîncearcă</button>
                  </div>
                )}
                {ldap && (
                  <Field label="Utilizator">
                    <Input autoFocus autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="prenume.nume" />
                  </Field>
                )}
                <Field label="Parolă" hint={ldap ? "Contul de domeniu. Acces de urgență: utilizatorul admin cu parola locală." : undefined}>
                  <Input type="password" autoFocus={!ldap} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
                </Field>
                {error && <p className="text-[13px] text-err">{error}</p>}
                <Button type="submit" variant="primary" className="w-full" loading={loading} disabled={!password}>Autentificare</Button>
              </form>
            )}
          </div>
          {!required && (
            <Link href="/" className="mt-4 flex items-center justify-center gap-1.5 text-[13px] text-fg-2 hover:text-fg">
              <ArrowLeft className="size-3.5" /> Înapoi la asistent
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
