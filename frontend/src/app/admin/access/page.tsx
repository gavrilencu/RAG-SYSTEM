"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2, MonitorCheck, Crown, Globe2, KeyRound, Loader2, LockKeyhole, Network, PlugZap, Search, ShieldCheck, UserCheck, UsersRound, XCircle,
} from "lucide-react";
import { api, fmtTime, type AccessPolicy, type GroupRef, type KnownUser, type LdapConfig, type LdapUser } from "@/lib/api";
import { PageTitle } from "@/components/admin/AdminShell";
import { GroupPicker } from "@/components/admin/GroupPicker";
import { Badge, Button, Card, CardHeader, Empty, Field, Input, Switch, cx, toast } from "@/components/ui";

type TestResult = { ok: boolean; steps: { step: string; ok: boolean; detail: string }[] };

export default function AccessPage() {
  const [policy, setPolicy] = useState<AccessPolicy | null>(null);
  const [saved, setSaved] = useState<string>("");
  const [ldap, setLdap] = useState<LdapConfig | null>(null);
  const [presets, setPresets] = useState<Record<string, Partial<LdapConfig>>>({});
  const [users, setUsers] = useState<KnownUser[]>([]);
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    try {
      const [p, l, u] = await Promise.all([
        api<AccessPolicy>("/api/admin/access"),
        api<{ config: LdapConfig; presets: Record<string, Partial<LdapConfig>> }>("/api/admin/ldap"),
        api<{ users: KnownUser[] }>("/api/admin/users"),
      ]);
      setPolicy(p); setSaved(JSON.stringify(p)); setLdap({ ...l.config, bind_password: "" }); setPresets(l.presets); setUsers(u.users);
    } catch (e) { toast((e as Error).message, "err"); }
  }, []);
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);

  if (!policy || !ldap) return <div className="h-96 animate-pulse rounded-2xl bg-surface-2/60" />;
  const dirty = JSON.stringify(policy) !== saved;

  async function savePolicy() {
    setBusy("policy");
    try {
      const p = await api<AccessPolicy>("/api/admin/access", { method: "PUT", json: { auth_mode: policy!.auth_mode, admin_groups: policy!.admin_groups, user_groups: policy!.user_groups } });
      setPolicy(p); setSaved(JSON.stringify(p));
      toast("Politica de acces a fost aplicată imediat pentru toți utilizatorii.");
    } catch (e) { toast((e as Error).message, "err"); }
    setBusy("");
  }

  return (
    <>
      <PageTitle title="Utilizatori și acces" desc="Conectează directorul companiei (LDAP / Active Directory) și acordă accese pe baza grupelor." />

      {/* ---------- Mod de acces ---------- */}
      <Card>
        <CardHeader icon={<LockKeyhole className="size-4" />} title="Cine poate folosi asistentul" desc="Se aplică imediat. Contul local admin rămâne mereu disponibil ca acces de urgență." />
        <div className="grid gap-3 p-5 md:grid-cols-2">
          {([
            ["public", Globe2, "Public în rețeaua internă", "Oricine accesează adresa poate întreba. Vede doar documentele fără restricții de grupă."],
            ["ldap", ShieldCheck, "Doar utilizatori autentificați", "Autentificare cu contul de domeniu. Accesul la asistent, consolă și documente se acordă pe grupe."],
          ] as const).map(([mode, Icon, title, desc]) => {
            const on = policy.auth_mode === mode;
            const disabled = mode === "ldap" && !ldap.enabled;
            return (
              <button key={mode} disabled={disabled} onClick={() => setPolicy({ ...policy, auth_mode: mode })}
                className={cx("flex gap-3.5 rounded-xl border p-4 text-left transition disabled:cursor-not-allowed disabled:opacity-50",
                  on ? "border-brand bg-brand-soft/50 ring-[3px] ring-brand/15" : "border-glass-line bg-surface/40 hover:border-brand/40")}>
                <span className={cx("grid size-10 shrink-0 place-items-center rounded-xl", on ? "bg-gradient-to-br from-brand to-indigo-500 text-white" : "bg-surface-2 text-fg-2")}><Icon className="size-5" /></span>
                <div>
                  <div className="flex items-center gap-2 font-semibold">{title} {on && <Badge tone="brand">Activ</Badge>}</div>
                  <div className="mt-1 text-[12.5px] text-fg-3">{disabled ? "Configurează și activează mai întâi conexiunea LDAP (mai jos)." : desc}</div>
                </div>
              </button>
            );
          })}
        </div>
      </Card>

      {/* ---------- Roluri pe grupe ---------- */}
      <Card className="mt-4">
        <CardHeader icon={<UsersRound className="size-4" />} title="Roluri pe grupe" desc="Membrii grupelor primesc rolul automat, la fiecare autentificare. Grupele imbricate sunt recunoscute (Active Directory)." />
        <div className="grid gap-5 p-5 lg:grid-cols-2">
          <Field label={<span className="flex items-center gap-1.5"><Crown className="size-3.5 text-amber-500" /> Administratori</span>}
            hint="Acces complet: consolă, modele, documente, setări, utilizatori. Văd toate documentele.">
            <GroupPicker value={policy.admin_groups} onChange={(v) => setPolicy({ ...policy, admin_groups: v })}
              empty="Nicio grupă — doar contul local admin poate administra." />
          </Field>
          <Field label={<span className="flex items-center gap-1.5"><UserCheck className="size-3.5 text-ok" /> Utilizatori ai asistentului</span>}
            hint="Pot pune întrebări. Văd documentele fără restricții + cele permise grupelor lor.">
            <GroupPicker value={policy.user_groups} onChange={(v) => setPolicy({ ...policy, user_groups: v })}
              empty="Nicio grupă selectată = orice utilizator autentificat din director." />
          </Field>
        </div>
        <div className="flex items-center justify-between gap-3 border-t border-glass-line px-5 py-3">
          <span className="text-xs text-fg-3">Accesul pe documente individuale se setează din <a href="/admin/documents" className="font-medium text-brand underline-offset-2 hover:underline">Documente</a>.</span>
          <div className="flex items-center gap-3">
            {dirty && <span className="text-xs text-warn">Modificări nesalvate</span>}
            <Button variant="primary" size="sm" disabled={!dirty} loading={busy === "policy"} onClick={savePolicy}>Aplică politica</Button>
          </div>
        </div>
      </Card>

      <div className="mt-4 grid gap-4 xl:grid-cols-5">
        <LdapCard cfg={ldap} setCfg={setLdap} presets={presets} onSaved={load} />
        <CheckUser />
      </div>
      <div className="mt-4">
        <SsoCard />
      </div>

      {/* ---------- Utilizatori autentificați ---------- */}
      <Card className="mt-4">
        <CardHeader icon={<KeyRound className="size-4" />} title="Utilizatori care s-au autentificat" desc="Rolul afișat este cel actual, calculat după politica de mai sus." />
        {users.length === 0 ? (
          <Empty icon={<UsersRound className="size-5" />} title="Niciun utilizator încă" desc="Utilizatorii apar aici după prima autentificare cu contul de domeniu." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead><tr className="border-b border-glass-line text-left text-xs text-fg-3">
                <th className="px-5 py-2.5 font-medium">Utilizator</th><th className="px-3 py-2.5 font-medium">Rol</th>
                <th className="px-3 py-2.5 font-medium">Grupe</th><th className="px-3 py-2.5 text-right font-medium">Autentificări</th>
                <th className="px-5 py-2.5 text-right font-medium">Ultima</th>
              </tr></thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.username} className="border-b border-glass-line last:border-0 hover:bg-surface-2/40">
                    <td className="px-5 py-3"><div className="font-medium">{u.name}</div><div className="text-xs text-fg-3">{u.username}{u.email && ` · ${u.email}`}</div></td>
                    <td className="px-3 py-3"><RoleBadge role={u.role} /></td>
                    <td className="max-w-[380px] px-3 py-3"><GroupChips groups={u.groups} /></td>
                    <td className="px-3 py-3 text-right text-fg-2 tabular-nums">{u.logins}</td>
                    <td className="px-5 py-3 text-right whitespace-nowrap text-fg-3">{fmtTime(u.last_login)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}

function RoleBadge({ role }: { role: "admin" | "user" | null }) {
  if (role === "admin") return <Badge tone="warn"><Crown className="size-3" /> Administrator</Badge>;
  if (role === "user") return <Badge tone="ok"><UserCheck className="size-3" /> Utilizator</Badge>;
  return <Badge tone="err"><XCircle className="size-3" /> Fără acces</Badge>;
}

function GroupChips({ groups, max = 6 }: { groups: GroupRef[]; max?: number }) {
  if (!groups.length) return <span className="text-xs text-fg-3">—</span>;
  return (
    <div className="flex flex-wrap gap-1">
      {groups.slice(0, max).map((g) => <span key={g.dn} title={g.dn} className="rounded-md bg-surface-2/80 px-1.5 py-0.5 text-[11.5px] text-fg-2">{g.name}</span>)}
      {groups.length > max && <span className="px-1 text-[11.5px] text-fg-3">+{groups.length - max}</span>}
    </div>
  );
}

// ---------- Configurare LDAP ----------
function LdapCard({ cfg, setCfg, presets, onSaved }: { cfg: LdapConfig; setCfg: (c: LdapConfig) => void; presets: Record<string, Partial<LdapConfig>>; onSaved: () => void }) {
  const [test, setTest] = useState<TestResult | null>(null);
  const [busy, setBusy] = useState("");
  const [adv, setAdv] = useState(false);
  const set = <K extends keyof LdapConfig>(k: K, v: LdapConfig[K]) => setCfg({ ...cfg, [k]: v });

  const applyPreset = (p: "ad" | "openldap") => {
    const base: Partial<LdapConfig> = p === "ad" ? {
      server_url: "ldaps://dc.companie.local:636", base_dn: "DC=companie,DC=local",
      user_filter: "(&(objectCategory=person)(objectClass=user)(sAMAccountName={username}))",
      user_search_filter: "(&(objectCategory=person)(objectClass=user)(|(sAMAccountName=*{q}*)(displayName=*{q}*)(mail=*{q}*)))",
      username_attr: "sAMAccountName", display_attr: "displayName", email_attr: "mail", group_filter: "(objectClass=group)",
      group_name_attr: "cn", member_attr: "member", nested_groups: true,
    } : presets.openldap;
    setCfg({ ...cfg, ...base, preset: p });
  };

  async function run(kind: "test" | "save") {
    setBusy(kind);
    try {
      if (kind === "test") { setTest(await api<TestResult>("/api/admin/ldap/test", { method: "POST", json: cfg })); }
      else {
        await api("/api/admin/ldap", { method: "PUT", json: cfg });
        toast("Configurația LDAP a fost salvată.");
        onSaved();
      }
    } catch (e) { toast((e as Error).message, "err"); }
    setBusy("");
  }

  return (
    <Card className="xl:col-span-3">
      <CardHeader icon={<Network className="size-4" />} title="Director LDAP / Active Directory" desc="Contul de serviciu are nevoie doar de drept de citire în director."
        action={<div className="flex items-center gap-2 text-[13px]"><span className="text-fg-2">Activ</span><Switch checked={cfg.enabled} onChange={(v) => set("enabled", v)} /></div>} />
      <div className="space-y-4 p-5">
        <div className="flex gap-2">
          {([["ad", "Active Directory"], ["openldap", "OpenLDAP"]] as const).map(([p, label]) => (
            <button key={p} onClick={() => applyPreset(p)}
              className={cx("rounded-lg border px-3 py-1.5 text-[13px] font-medium transition", cfg.preset === p ? "border-brand bg-brand-soft text-brand-fg" : "border-glass-line text-fg-2 hover:border-brand/40")}>{label}</button>
          ))}
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Server" hint="ldaps://server:636 (recomandat) sau ldap://server:389"><Input value={cfg.server_url} onChange={(e) => set("server_url", e.target.value)} className="font-mono text-[12.5px]" /></Field>
          <Field label="Base DN" hint="Unde se caută utilizatorii și grupele"><Input value={cfg.base_dn} onChange={(e) => set("base_dn", e.target.value)} className="font-mono text-[12.5px]" /></Field>
          <Field label="Cont de serviciu (bind DN)" hint={cfg.preset === "ad" ? "ex. CN=svc-rag,OU=Service,DC=companie,DC=local sau svc-rag@companie.local" : "ex. cn=readonly,dc=companie,dc=local"}>
            <Input value={cfg.bind_dn} onChange={(e) => set("bind_dn", e.target.value)} className="font-mono text-[12.5px]" />
          </Field>
          <Field label="Parola contului de serviciu" hint={cfg.has_password ? "Salvată criptat. Lasă gol pentru a o păstra." : "Se salvează criptat pe server."}>
            <Input type="password" autoComplete="new-password" value={cfg.bind_password ?? ""} placeholder={cfg.has_password ? "•••••••• (salvată)" : ""} onChange={(e) => set("bind_password", e.target.value)} />
          </Field>
        </div>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-[13px]">
          <label className="flex items-center gap-2"><Switch checked={cfg.verify_cert} onChange={(v) => set("verify_cert", v)} /> Verifică certificatul TLS</label>
          <label className="flex items-center gap-2"><Switch checked={cfg.start_tls} onChange={(v) => set("start_tls", v)} /> StartTLS (pe ldap://)</label>
          {cfg.preset === "ad" && <label className="flex items-center gap-2"><Switch checked={cfg.nested_groups} onChange={(v) => set("nested_groups", v)} /> Grupe imbricate</label>}
          <button onClick={() => setAdv(!adv)} className="ml-auto text-[12.5px] font-medium text-brand hover:underline">{adv ? "Ascunde" : "Setări avansate"}</button>
        </div>
        {adv && (
          <div className="grid gap-4 rounded-xl border border-glass-line bg-surface/30 p-4 md:grid-cols-2">
            <Field label="Filtru autentificare" hint="{username} = ce tastează utilizatorul"><Input value={cfg.user_filter} onChange={(e) => set("user_filter", e.target.value)} className="font-mono text-[12px]" /></Field>
            <Field label="Filtru căutare utilizatori" hint="{q} = textul căutat"><Input value={cfg.user_search_filter} onChange={(e) => set("user_search_filter", e.target.value)} className="font-mono text-[12px]" /></Field>
            <Field label="Filtru grupe"><Input value={cfg.group_filter} onChange={(e) => set("group_filter", e.target.value)} className="font-mono text-[12px]" /></Field>
            <div className="grid grid-cols-3 gap-2">
              <Field label="Atribut login"><Input value={cfg.username_attr} onChange={(e) => set("username_attr", e.target.value)} className="font-mono text-[12px]" /></Field>
              <Field label="Nume afișat"><Input value={cfg.display_attr} onChange={(e) => set("display_attr", e.target.value)} className="font-mono text-[12px]" /></Field>
              <Field label="Membru"><Input value={cfg.member_attr} onChange={(e) => set("member_attr", e.target.value)} className="font-mono text-[12px]" /></Field>
            </div>
          </div>
        )}
        {test && (
          <div className={cx("space-y-1.5 rounded-xl border p-3.5", test.ok ? "border-ok/30 bg-ok/5" : "border-err/30 bg-err/5")}>
            {test.steps.map((s) => (
              <div key={s.step} className="flex items-start gap-2 text-[13px]">
                {s.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-ok" /> : <XCircle className="mt-0.5 size-4 shrink-0 text-err" />}
                <div><span className="font-medium">{s.step}</span> <span className="text-fg-2">— {s.detail}</span></div>
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="flex justify-end gap-2 border-t border-glass-line px-5 py-3">
        <Button size="sm" onClick={() => run("test")} loading={busy === "test"}><PlugZap className="size-3.5" /> Testează conexiunea</Button>
        <Button size="sm" variant="primary" onClick={() => run("save")} loading={busy === "save"}>Salvează</Button>
      </div>
    </Card>
  );
}

// ---------- Verificare acces utilizator ----------
type SsoStatus = { enabled: boolean; hostname: string; realm: string; keytab: string; keytab_found: boolean; library: boolean; spn: string };

/** Starea login-ului automat cu contul Windows (Kerberos) + pașii pentru echipa IT. */
function SsoCard() {
  const [st, setSt] = useState<SsoStatus | null>(null);
  useEffect(() => { api<SsoStatus>("/api/admin/sso").then(setSt).catch(() => {}); }, []);
  if (!st) return null;
  const host = st.hostname || "rag.companie.local", realm = st.realm || "COMPANIE.LOCAL";
  const rows: [string, boolean, string][] = [
    ["Activat (RAG_SSO_ENABLED)", st.enabled, st.enabled ? "da" : "nu — setează RAG_SSO_ENABLED=1"],
    ["Bibliotecă Kerberos (GSSAPI/SSPI)", st.library, st.library ? "instalată" : "lipsește (pyspnego)"],
    ["Keytab", st.keytab_found, st.keytab_found ? st.keytab : `nu există: ${st.keytab || "KRB5_KTNAME nesetat"}`],
    ["SPN / realm", !!(st.hostname && st.realm), `${st.spn || "HTTP/<RAG_HOSTNAME>"} · ${st.realm || "RAG_SSO_REALM nesetat"}`],
  ];
  const ready = rows.every((r) => r[1]);
  return (
    <Card>
      <CardHeader icon={<MonitorCheck className="size-4" />} title="Login automat cu contul Windows (Kerberos)"
        desc="Utilizatorii din domeniu intră fără parolă. Necesită conexiunea LDAP (pentru grupe) și HTTPS." action={<Badge tone={ready ? "ok" : "warn"}>{ready ? "Funcțional" : "Neconfigurat"}</Badge>} />
      <div className="grid gap-5 p-5 lg:grid-cols-2">
        <div className="space-y-2 text-[13px]">
          {rows.map(([label, ok, detail]) => (
            <div key={label} className="flex items-start gap-2">
              {ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-ok" /> : <XCircle className="mt-0.5 size-4 shrink-0 text-warn" />}
              <div><span className="font-medium">{label}</span> <span className="text-fg-3">— {detail}</span></div>
            </div>
          ))}
        </div>
        <div className="text-[12.5px] text-fg-2">
          <div className="mb-1.5 font-semibold text-fg">Pașii pentru echipa IT</div>
          <ol className="list-decimal space-y-1 pl-5">
            <li>Înregistrare DNS (A) pentru <code className="font-mono">{host}</code> și certificat HTTPS pentru acest nume.</li>
            <li>Cont de serviciu în AD (ex. <code className="font-mono">svc-rag</code>) și keytab-ul pentru SPN:
              <pre className="mt-1 overflow-x-auto rounded-lg bg-surface-2/70 p-2.5 font-mono text-[11px]">{`ktpass /princ HTTP/${host}@${realm} /mapuser COMPANIE\\svc-rag ^
  /crypto AES256-SHA1 /ptype KRB5_NT_PRINCIPAL /pass * /out rag.keytab`}</pre>
            </li>
            <li>Keytab-ul în <code className="font-mono">kerberos/rag.keytab</code> pe server; în <code className="font-mono">.env</code>: <code className="font-mono">RAG_SSO_ENABLED=1</code>, <code className="font-mono">RAG_SSO_REALM={realm}</code>.</li>
            <li>GPO pentru browsere: <code className="font-mono">https://{host}</code> în zona <b>Local Intranet</b> (Edge/Chrome: <code className="font-mono">AuthServerAllowlist</code>).</li>
          </ol>
        </div>
      </div>
    </Card>
  );
}

function CheckUser() {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<LdapUser[]>([]);
  const [res, setRes] = useState<{ user: LdapUser & { groups: GroupRef[] }; role: "admin" | "user" | null; documents: string[]; total_documents: number } | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (q.trim().length < 2) return;
    const t = setTimeout(() => api<{ users: LdapUser[] }>(`/api/admin/ldap/users?q=${encodeURIComponent(q)}`).then((r) => setFound(r.users)).catch(() => setFound([])), 300);
    return () => clearTimeout(t);
  }, [q]);

  async function check(u: LdapUser) {
    setLoading(true); setFound([]); setQ(u.name);
    try { setRes(await api(`/api/admin/ldap/check?username=${encodeURIComponent(u.username)}`)); } catch (e) { toast((e as Error).message, "err"); }
    setLoading(false);
  }

  return (
    <Card className="xl:col-span-2">
      <CardHeader icon={<Search className="size-4" />} title="Verifică accesul unui utilizator" desc="Vezi ce rol și ce documente ar avea, după grupele lui din director." />
      <div className="p-5">
        <div className="relative">
          <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-fg-3" />
          <Input value={q} onChange={(e) => { setQ(e.target.value); setRes(null); if (e.target.value.trim().length < 2) setFound([]); }} placeholder="Nume, utilizator sau email…" className="pl-9" />
          {found.length > 0 && (
            <div className="glass-strong absolute z-20 mt-1.5 max-h-64 w-full overflow-y-auto rounded-xl p-1 shadow-pop">
              {found.map((u) => (
                <button key={u.dn} onClick={() => check(u)} className="flex w-full flex-col rounded-lg px-3 py-2 text-left hover:bg-surface-2/80">
                  <span className="text-[13px] font-medium">{u.name}</span><span className="text-[11.5px] text-fg-3">{u.username}{u.email && ` · ${u.email}`}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        {loading && <div className="mt-4 flex items-center gap-2 text-[13px] text-fg-3"><Loader2 className="size-4 animate-spin" /> Se verifică…</div>}
        {res && (
          <div className="mt-4 space-y-3.5 animate-fade-up">
            <div className="flex items-center gap-3">
              <div className="grid size-10 place-items-center rounded-full bg-gradient-to-br from-brand to-violet-500 text-sm font-bold text-white">
                {res.user.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase()}
              </div>
              <div className="min-w-0 flex-1"><div className="font-semibold">{res.user.name}</div><div className="truncate text-xs text-fg-3">{res.user.username}{res.user.email && ` · ${res.user.email}`}</div></div>
              <RoleBadge role={res.role} />
            </div>
            <div><div className="mb-1.5 text-xs font-medium text-fg-3 uppercase">Grupe în director</div><GroupChips groups={res.user.groups} max={12} /></div>
            <div>
              <div className="mb-1.5 text-xs font-medium text-fg-3 uppercase">Documente vizibile · {res.documents.length} din {res.total_documents}</div>
              {res.role ? (
                <div className="max-h-40 space-y-1 overflow-y-auto">
                  {res.documents.map((d) => <div key={d} className="truncate text-[12.5px] text-fg-2">• {d}</div>)}
                </div>
              ) : <p className="text-[12.5px] text-err">Nu se poate autentifica: nu face parte din nicio grupă cu acces.</p>}
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}
