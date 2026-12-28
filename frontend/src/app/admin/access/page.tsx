"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, ChevronDown, Loader2, PlugZap, Search, UsersRound, XCircle } from "lucide-react";
import { api, fmtTime, type AccessPolicy, type GroupRef, type KnownUser, type LdapConfig, type LdapUser } from "@/lib/api";
import { PageTitle } from "@/components/admin/AdminShell";
import { GroupPicker } from "@/components/admin/GroupPicker";
import { Badge, Button, Card, CardFooter, CardHeader, Empty, Field, Hint, Input, Segmented, SettingRow, Skeleton, Switch, cx, toast } from "@/components/ui";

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

  if (!policy || !ldap) return <Skeleton className="h-96" />;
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
      <PageTitle title="Utilizatori și acces" />

      {/* ---------- Mod de acces ---------- */}
      <Card>
        <CardHeader title="Mod de acces" />
        <div className="grid gap-3 p-4 md:grid-cols-2">
          {([
            ["public", "Rețea internă, fără autentificare", "Oricine accesează adresa poate întreba. Vede doar documentele fără restricții."],
            ["ldap", "Doar utilizatori autentificați", "Autentificare cu contul de domeniu; accesul se acordă pe grupe."],
          ] as const).map(([mode, title, hint]) => {
            const on = policy.auth_mode === mode;
            const disabled = mode === "ldap" && !ldap.enabled;
            return (
              <button key={mode} disabled={disabled} onClick={() => setPolicy({ ...policy, auth_mode: mode })} title={disabled ? "Activați mai întâi conexiunea LDAP" : hint}
                className={cx("flex h-12 items-center gap-3 rounded-md border px-4 text-left text-[13.5px] transition-colors disabled:cursor-not-allowed disabled:opacity-50",
                  on ? "border-brand bg-brand-soft font-medium text-brand-fg" : "border-line-strong hover:border-brand/50")}>
                <span className={cx("grid size-4 shrink-0 place-items-center rounded-full border", on ? "border-brand" : "border-line-strong")}>{on && <span className="size-2 rounded-full bg-brand" />}</span>
                <span className="flex-1">{title}</span>
                <Hint text={hint} />
              </button>
            );
          })}
        </div>
      </Card>

      {/* ---------- Roluri pe grupe ---------- */}
      <Card className="mt-4">
        <CardHeader title="Roluri pe grupe" />
        <div className="grid gap-4 p-4 lg:grid-cols-2">
          <Field label="Administratori"
            hint="Acces complet: consolă, modele, documente, setări, utilizatori. Văd toate documentele.">
            <GroupPicker value={policy.admin_groups} onChange={(v) => setPolicy({ ...policy, admin_groups: v })}
              empty="Nicio grupă — doar contul local admin poate administra." />
          </Field>
          <Field label="Utilizatori ai asistentului"
            hint="Pot pune întrebări. Văd documentele fără restricții + cele permise grupelor lor.">
            <GroupPicker value={policy.user_groups} onChange={(v) => setPolicy({ ...policy, user_groups: v })}
              empty="Nicio grupă selectată = orice utilizator autentificat din director." />
          </Field>
        </div>
        <CardFooter>
          {dirty && <span className="mr-auto text-[12.5px] text-warn">Modificări nesalvate</span>}
          <Button variant="primary" size="sm" disabled={!dirty} loading={busy === "policy"} onClick={savePolicy}>Aplică</Button>
        </CardFooter>
      </Card>

      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <LdapCard cfg={ldap} setCfg={setLdap} presets={presets} onSaved={load} />
        <CheckUser />
      </div>
      <div className="mt-4">
        <SsoCard />
      </div>

      {/* ---------- Utilizatori autentificați ---------- */}
      <Card className="mt-4">
        <CardHeader title="Utilizatori autentificați" />
        {users.length === 0 ? (
          <Empty icon={<UsersRound className="size-5" />} title="Niciun utilizator încă" />
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead><tr><th>Utilizator</th><th>Rol</th><th>Grupe</th><th className="num">Autentificări</th><th className="num">Ultima</th></tr></thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.username}>
                    <td><div className="font-medium">{u.name}</div><div className="text-[12px] text-fg-3">{u.username}{u.email && ` · ${u.email}`}</div></td>
                    <td><RoleBadge role={u.role} /></td>
                    <td className="max-w-[380px]"><GroupChips groups={u.groups} /></td>
                    <td className="num text-fg-2">{u.logins}</td>
                    <td className="num whitespace-nowrap text-fg-3">{fmtTime(u.last_login)}</td>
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
  if (role === "admin") return <Badge tone="brand">Administrator</Badge>;
  if (role === "user") return <Badge tone="ok">Utilizator</Badge>;
  return <Badge tone="err">Fără acces</Badge>;
}

function GroupChips({ groups, max = 6 }: { groups: GroupRef[]; max?: number }) {
  if (!groups.length) return <span className="text-xs text-fg-3">—</span>;
  return (
    <div className="flex flex-wrap gap-1">
      {groups.slice(0, max).map((g) => <span key={g.dn} title={g.dn} className="rounded-sm border border-line bg-surface-2 px-1.5 py-px text-[11.5px] text-fg-2">{g.name}</span>)}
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
    <Card className="flex flex-col">
      <CardHeader title="Director LDAP"
        action={<div className="flex items-center gap-2 text-[13px]"><span className="text-fg-2">Activ</span><Switch checked={cfg.enabled} onChange={(v) => set("enabled", v)} /></div>} />
      <div className="flex-1 space-y-4 p-4">
        <Segmented value={cfg.preset} onChange={(p) => applyPreset(p)} options={[{ value: "ad" as const, label: "Active Directory" }, { value: "openldap" as const, label: "OpenLDAP" }]} />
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
        <div>
          <SettingRow title="Verificare certificat TLS"><Switch checked={cfg.verify_cert} onChange={(v) => set("verify_cert", v)} /></SettingRow>
          <SettingRow title="StartTLS" hint="Doar pentru conexiuni ldap://."><Switch checked={cfg.start_tls} onChange={(v) => set("start_tls", v)} /></SettingRow>
          {cfg.preset === "ad" && <SettingRow title="Grupe imbricate"><Switch checked={cfg.nested_groups} onChange={(v) => set("nested_groups", v)} /></SettingRow>}
        </div>
        <button onClick={() => setAdv(!adv)} className="flex items-center gap-1.5 text-[13px] font-medium text-brand"><ChevronDown className={cx("size-4", adv && "rotate-180")} /> Setări avansate</button>
        {adv && (
          <div className="grid gap-4 rounded-md border border-line bg-surface-2 p-4 md:grid-cols-2">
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
          <div className={cx("space-y-1.5 rounded-md border p-3.5", test.ok ? "border-ok/30 bg-ok/5" : "border-err/30 bg-err/5")}>
            {test.steps.map((s) => (
              <div key={s.step} className="flex items-start gap-2 text-[13px]">
                {s.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-ok" /> : <XCircle className="mt-0.5 size-4 shrink-0 text-err" />}
                <div><span className="font-medium">{s.step}</span> <span className="text-fg-2">— {s.detail}</span></div>
              </div>
            ))}
          </div>
        )}
      </div>
      <CardFooter>
        <Button size="sm" onClick={() => run("test")} loading={busy === "test"}><PlugZap className="size-3.5" /> Testează</Button>
        <Button size="sm" variant="primary" onClick={() => run("save")} loading={busy === "save"}>Salvează</Button>
      </CardFooter>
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
      <CardHeader title="Autentificare Windows (Kerberos)" action={<Badge tone={ready ? "ok" : "warn"}>{ready ? "Funcțional" : "Neconfigurat"}</Badge>} />
      <table className="data-table">
        <tbody>
          {rows.map(([label, ok, detail]) => (
            <tr key={label}>
              <td className="w-64 font-medium">{label}</td>
              <td className="w-24">{ok ? <Badge tone="ok">OK</Badge> : <Badge tone="warn">Lipsă</Badge>}</td>
              <td className="text-fg-2">{detail}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <details className="group border-t border-line">
        <summary className="flex h-11 cursor-pointer list-none items-center gap-2 px-4 text-[13px] font-medium text-brand">
          <ChevronDown className="size-4 transition-transform group-open:rotate-180" /> Pași de configurare pentru echipa IT
        </summary>
        <ol className="list-decimal space-y-1.5 px-4 pb-4 pl-9 text-[13px] text-fg-2">
          <li>Înregistrare DNS (A) pentru <code className="font-mono">{host}</code> și certificat HTTPS pentru acest nume.</li>
          <li>Cont de serviciu în AD (ex. <code className="font-mono">svc-rag</code>) și keytab pentru SPN:
            <pre className="mt-1 overflow-x-auto rounded-md border border-line bg-surface-2 p-2.5 font-mono text-[11.5px]">{`ktpass /princ HTTP/${host}@${realm} /mapuser COMPANIE\\svc-rag ^
  /crypto AES256-SHA1 /ptype KRB5_NT_PRINCIPAL /pass * /out rag.keytab`}</pre>
          </li>
          <li>Keytab în <code className="font-mono">kerberos/rag.keytab</code>; în <code className="font-mono">.env</code>: <code className="font-mono">RAG_SSO_ENABLED=1</code>, <code className="font-mono">RAG_SSO_REALM={realm}</code>.</li>
          <li>GPO: <code className="font-mono">https://{host}</code> în zona Local Intranet (Edge/Chrome: <code className="font-mono">AuthServerAllowlist</code>).</li>
        </ol>
      </details>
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
    <Card className="flex flex-col">
      <CardHeader title="Verificare acces utilizator" />
      <div className="flex-1 p-4">
        <div className="relative">
          <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-fg-3" />
          <Input value={q} onChange={(e) => { setQ(e.target.value); setRes(null); if (e.target.value.trim().length < 2) setFound([]); }} placeholder="Nume, utilizator sau email…" className="pl-9" />
          {found.length > 0 && (
            <div className="absolute z-20 mt-1 max-h-64 w-full overflow-y-auto rounded-md border border-line bg-surface p-1 shadow-pop">
              {found.map((u) => (
                <button key={u.dn} onClick={() => check(u)} className="flex w-full flex-col rounded-sm px-3 py-2 text-left hover:bg-surface-2">
                  <span className="text-[13px] font-medium">{u.name}</span><span className="text-[11.5px] text-fg-3">{u.username}{u.email && ` · ${u.email}`}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        {loading && <div className="mt-4 flex items-center gap-2 text-[13px] text-fg-3"><Loader2 className="size-4 animate-spin" /> Se verifică…</div>}
        {res && (
          <div className="mt-4 space-y-3.5">
            <div className="flex items-center gap-3">
              <div className="grid size-10 place-items-center rounded-full bg-surface-3 text-[13px] font-semibold text-fg-2">
                {res.user.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase()}
              </div>
              <div className="min-w-0 flex-1"><div className="font-semibold">{res.user.name}</div><div className="truncate text-xs text-fg-3">{res.user.username}{res.user.email && ` · ${res.user.email}`}</div></div>
              <RoleBadge role={res.role} />
            </div>
            <div><div className="mb-1.5 text-[11.5px] font-semibold tracking-wide text-fg-3 uppercase">Grupe</div><GroupChips groups={res.user.groups} max={12} /></div>
            <div>
              <div className="mb-1.5 text-[11.5px] font-semibold tracking-wide text-fg-3 uppercase">Documente vizibile · {res.documents.length} din {res.total_documents}</div>
              {res.role ? (
                <div className="max-h-40 space-y-1 overflow-y-auto">
                  {res.documents.map((d) => <div key={d} className="truncate text-[12.5px] text-fg-2">• {d}</div>)}
                </div>
              ) : <p className="text-[13px] text-err">Fără acces</p>}
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}
