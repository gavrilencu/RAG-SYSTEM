"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle, CheckCircle2, Cloud, CloudCog, Copy, FolderTree, HardDrive, KeyRound, Loader2, Network, Pencil, Plus, PlugZap, RefreshCw, Server, Share2, Trash2, X, XCircle,
} from "lucide-react";
import { api, fmtTime, type S3Source, type SourceType } from "@/lib/api";
import { PageTitle } from "@/components/admin/AdminShell";
import { Badge, Button, Card, Empty, Field, Input, Switch, cx, toast } from "@/components/ui";

const PROVIDERS = {
  aws: { label: "Amazon S3", hint: "Lasă endpoint-ul gol.", endpoint: "", region: "eu-central-1", path_style: false },
  minio: { label: "MinIO", hint: "ex. https://minio.companie.local:9000", endpoint: "https://minio.companie.local:9000", region: "us-east-1", path_style: true },
  other: { label: "Alt server S3-compatibil", hint: "Ceph RGW, NetApp StorageGRID, Dell ECS, Wasabi…", endpoint: "https://s3.companie.local", region: "us-east-1", path_style: true },
} as const;

const TYPES: Record<SourceType, { label: string; desc: string; icon: typeof Cloud; tint: string }> = {
  s3: { label: "Bucket S3", desc: "AWS, MinIO, Ceph, NetApp…", icon: Cloud, tint: "from-orange-400 to-amber-500" },
  smb: { label: "Folder de rețea", desc: "\\\\server\\share (SMB)", icon: Network, tint: "from-sky-500 to-blue-600" },
  sharepoint: { label: "SharePoint", desc: "Online, prin Microsoft Graph", icon: Share2, tint: "from-teal-500 to-emerald-600" },
  folder: { label: "Folder local / UNC", desc: "cu drepturile serverului", icon: HardDrive, tint: "from-slate-500 to-slate-700" },
};

const EMPTY: S3Source = {
  type: "s3", name: "Documente interne", provider: "minio", endpoint_url: PROVIDERS.minio.endpoint, region: "us-east-1", bucket: "", prefix: "",
  access_key: "", secret_key: "", path_style: true, verify_tls: true, enabled: true, sync_minutes: 15, max_file_mb: 100,
  server: "", share: "", path: "", username: "", domain: "", port: 445, tenant_id: "", client_id: "", site_url: "", library: "",
};

const ready = (s: S3Source) => ({
  s3: !!s.bucket, smb: !!(s.server && s.share), folder: !!s.path, sharepoint: !!(s.tenant_id && s.client_id && s.site_url && (s.secret_key || s.has_secret)),
}[s.type]);

export default function SourcesPage() {
  const [sources, setSources] = useState<S3Source[] | null>(null);
  const [edit, setEdit] = useState<S3Source | null>(null);

  const load = useCallback(() => api<{ sources: S3Source[] }>("/api/admin/storage").then((r) => setSources(r.sources)).catch((e) => toast(e.message, "err")), []);
  const syncing = sources?.some((s) => s.status?.state === "syncing");
  useEffect(() => { const first = setTimeout(load, 0); const t = setInterval(load, syncing ? 2000 : 10000); return () => { clearTimeout(first); clearInterval(t); }; }, [load, syncing]);

  const act = async (s: S3Source, kind: "sync" | "delete" | "toggle") => {
    try {
      if (kind === "sync") { await api(`/api/admin/storage/${s.id}/sync`, { method: "POST" }); toast(`Sincronizarea „${s.name}” a pornit`); }
      if (kind === "toggle") { await api(`/api/admin/storage/${s.id}`, { method: "PUT", json: { enabled: !s.enabled } }); }
      if (kind === "delete") {
        if (!confirm(`Ștergi sursa „${s.name}”? Documentele ei vor fi scoase din baza de cunoștințe (fișierele din bucket rămân neatinse).`)) return;
        await api(`/api/admin/storage/${s.id}`, { method: "DELETE" }); toast(`Sursa „${s.name}” a fost ștearsă`);
      }
      setTimeout(load, 300);
    } catch (e) { toast((e as Error).message, "err"); }
  };

  return (
    <>
      <PageTitle title="Surse de date" desc="Conectează bucket-uri S3, foldere de rețea și biblioteci SharePoint. Documentele sunt sincronizate și indexate automat."
        action={<Button variant="primary" onClick={() => setEdit({ ...EMPTY })}><Plus className="size-4" /> Adaugă sursă</Button>} />

      {!sources ? <div className="h-64 animate-pulse rounded-2xl bg-surface-2/60" /> : sources.length === 0 ? (
        <Card>
          <Empty icon={<Cloud className="size-5" />} title="Nicio sursă externă conectată"
            desc="Adaugă un bucket S3, un folder de rețea sau o bibliotecă SharePoint. PDF (și scanate), Word, Excel, TXT, MD, CSV, JSON și HTML sunt indexate automat; modificările se preiau la fiecare sincronizare."
            action={<Button variant="primary" onClick={() => setEdit({ ...EMPTY })}><Plus className="size-4" /> Adaugă sursă</Button>} />
        </Card>
      ) : (
        <div className="stagger grid gap-4 lg:grid-cols-2">
          {sources.map((s) => <SourceCard key={s.id} s={s} onAction={act} onEdit={() => setEdit({ ...s, secret_key: "" })} />)}
        </div>
      )}

      <Card className="mt-4 p-5">
        <div className="flex items-start gap-3">
          <div className="grid size-8 place-items-center rounded-lg bg-gradient-to-br from-brand/15 to-violet-500/15 text-brand"><FolderTree className="size-4" /></div>
          <div className="text-[13px] text-fg-2">
            <div className="font-semibold text-fg">Cum funcționează</div>
            <ul className="mt-1 list-disc space-y-0.5 pl-5">
              <li>Sincronizare <b>incrementală</b>: se copiază doar fișierele noi sau modificate (ETag / dată + dimensiune).</li>
              <li>Un fișier șters din sursă dispare și din baza de cunoștințe la următoarea sincronizare.</li>
              <li>Accesul pe grupe funcționează și pentru aceste documente (Admin → Documente → coloana „Acces”).</li>
              <li>Este necesar doar acces de <b>citire</b> — conturile/cheile pot fi strict read-only.</li>
            </ul>
          </div>
        </div>
      </Card>

      {edit && <SourceDialog initial={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} />}
    </>
  );
}

function SourceCard({ s, onAction, onEdit }: { s: S3Source; onAction: (s: S3Source, k: "sync" | "delete" | "toggle") => void; onEdit: () => void }) {
  const st = s.status;
  const tone = !s.enabled ? "idle" : st?.state === "error" ? "err" : st?.state === "syncing" ? "busy" : st?.last_sync ? "ok" : "idle";
  return (
    <Card className={cx("overflow-hidden", !s.enabled && "opacity-70")}>
      <div className="flex items-start gap-3.5 p-5">
        {(() => { const T = TYPES[s.type] ?? TYPES.s3; return <div className={`grid size-11 shrink-0 place-items-center rounded-xl bg-gradient-to-br ${T.tint} text-white shadow-lg`}><T.icon className="size-5" /></div>; })()}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-[15px] font-semibold">{s.name}</h3>
            <Badge>{s.type === "s3" ? PROVIDERS[s.provider]?.label ?? s.provider : TYPES[s.type]?.label}</Badge>
          </div>
          <div className="mt-1 truncate font-mono text-[12px] text-fg-3" title={s.location}>{s.location}</div>
          {s.type === "s3" && <div className="truncate text-[11.5px] text-fg-3">{s.endpoint_url || `AWS · ${s.region}`}</div>}
        </div>
        <Switch checked={s.enabled} onChange={() => onAction(s, "toggle")} />
      </div>

      <div className="border-t border-glass-line bg-surface-2/30 px-5 py-3 text-[12.5px]">
        {tone === "busy" ? (
          <div className="flex items-center gap-2 text-brand"><Loader2 className="size-3.5 animate-spin" /> Sincronizare: <span className="truncate text-fg-2">{st?.progress}</span></div>
        ) : tone === "err" ? (
          <div className="flex items-start gap-2 text-err"><AlertCircle className="mt-px size-3.5 shrink-0" /> {st?.last_error}</div>
        ) : tone === "ok" ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-fg-2">
            <span className="flex items-center gap-1.5"><CheckCircle2 className="size-3.5 text-ok" /> Sincronizat {fmtTime(st!.last_sync!)}</span>
            <span><b className="tabular-nums text-fg">{st?.objects}</b> documente</span>
            {(st?.added || st?.updated || st?.removed) ? <span className="text-fg-3">+{st?.added ?? 0} noi · {st?.updated ?? 0} modificate · {st?.removed ?? 0} șterse</span> : <span className="text-fg-3">fără modificări</span>}
          </div>
        ) : <span className="text-fg-3">{s.enabled ? "În așteptarea primei sincronizări…" : "Sursă dezactivată — nu se sincronizează."}</span>}
      </div>

      <div className="flex items-center gap-1.5 border-t border-glass-line px-4 py-2.5">
        <span className="mr-auto text-[11.5px] text-fg-3">Automat la fiecare {s.sync_minutes} min</span>
        <Button size="sm" variant="ghost" disabled={st?.state === "syncing"} onClick={() => onAction(s, "sync")}><RefreshCw className={cx("size-3.5", st?.state === "syncing" && "animate-spin")} /> Sincronizează</Button>
        <Button size="sm" variant="ghost" onClick={onEdit}><Pencil className="size-3.5" /> Editează</Button>
        <Button size="sm" variant="ghost" className="hover:text-err" onClick={() => onAction(s, "delete")} title="Șterge sursa"><Trash2 className="size-3.5" /></Button>
      </div>
    </Card>
  );
}

type TestResult = { ok: boolean; steps: { step: string; ok: boolean; detail: string }[] };

function SourceDialog({ initial, onClose, onSaved }: { initial: S3Source; onClose: () => void; onSaved: () => void }) {
  const [s, setS] = useState<S3Source>(initial);
  const [test, setTest] = useState<TestResult | null>(null);
  const [busy, setBusy] = useState("");
  const [showPolicy, setShowPolicy] = useState(false);
  const set = <K extends keyof S3Source>(k: K, v: S3Source[K]) => { setS({ ...s, [k]: v }); setTest(null); };
  const isNew = !initial.id;

  const pick = (p: keyof typeof PROVIDERS) => setS({ ...s, provider: p, endpoint_url: PROVIDERS[p].endpoint, region: PROVIDERS[p].region, path_style: PROVIDERS[p].path_style });
  const T = TYPES[s.type];

  const policy = JSON.stringify({
    Version: "2012-10-17",
    Statement: [
      { Effect: "Allow", Action: ["s3:ListBucket"], Resource: [`arn:aws:s3:::${s.bucket || "BUCKET"}`], ...(s.prefix ? { Condition: { StringLike: { "s3:prefix": [`${s.prefix}*`] } } } : {}) },
      { Effect: "Allow", Action: ["s3:GetObject"], Resource: [`arn:aws:s3:::${s.bucket || "BUCKET"}/${s.prefix}*`] },
    ],
  }, null, 2);

  async function run(kind: "test" | "save") {
    setBusy(kind);
    try {
      if (kind === "test") setTest(await api<TestResult>("/api/admin/storage/test", { method: "POST", json: s }));
      else {
        await api(isNew ? "/api/admin/storage" : `/api/admin/storage/${s.id}`, { method: isNew ? "POST" : "PUT", json: s });
        toast(isNew ? `Sursa „${s.name}” a fost adăugată. Prima sincronizare a pornit.` : "Sursa a fost actualizată.");
        onSaved();
      }
    } catch (e) { toast((e as Error).message, "err"); }
    setBusy("");
  }

  return (
    <div className="fixed inset-0 z-40 grid place-items-center overflow-y-auto bg-black/30 p-4 backdrop-blur-sm animate-fade-up" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="glass-strong my-6 w-full max-w-2xl rounded-2xl shadow-pop">
        <div className="flex items-start gap-3 border-b border-glass-line px-6 py-4">
          <div className={`grid size-9 place-items-center rounded-lg bg-gradient-to-br ${T.tint} text-white`}><CloudCog className="size-4" /></div>
          <div className="flex-1"><h3 className="font-semibold">{isNew ? "Sursă de date nouă" : `Editează „${initial.name}”`}</h3>
            <p className="text-[12.5px] text-fg-3">Documentele vor fi sincronizate și indexate automat.</p></div>
          <button onClick={onClose} className="grid size-8 place-items-center rounded-lg text-fg-2 hover:bg-surface-2"><X className="size-4" /></button>
        </div>

        <div className="space-y-4 px-6 py-5">
          {isNew && (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {(Object.keys(TYPES) as SourceType[]).map((t) => { const X = TYPES[t]; return (
                <button key={t} onClick={() => { setS({ ...s, type: t, name: s.name === EMPTY.name || Object.values(TYPES).some((y) => y.label === s.name) ? X.label : s.name }); setTest(null); }}
                  className={cx("rounded-xl border p-3 text-left transition", s.type === t ? "border-brand bg-brand-soft/60 ring-[3px] ring-brand/15" : "border-glass-line hover:border-brand/40")}>
                  <span className={`mb-2 grid size-8 place-items-center rounded-lg bg-gradient-to-br ${X.tint} text-white`}><X.icon className="size-4" /></span>
                  <div className="text-[13px] font-semibold">{X.label}</div><div className="text-[11px] text-fg-3">{X.desc}</div>
                </button>); })}
            </div>
          )}
          {s.type === "s3" && <div className="grid grid-cols-3 gap-2">
            {(Object.keys(PROVIDERS) as (keyof typeof PROVIDERS)[]).map((p) => (
              <button key={p} onClick={() => pick(p)}
                className={cx("flex items-center gap-2 rounded-xl border px-3 py-2.5 text-left text-[13px] font-medium transition",
                  s.provider === p ? "border-brand bg-brand-soft/60 text-brand-fg ring-[3px] ring-brand/15" : "border-glass-line hover:border-brand/40")}>
                {p === "aws" ? <Cloud className="size-4" /> : <Server className="size-4" />} {PROVIDERS[p].label}
              </button>
            ))}
          </div>}

          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Nume afișat"><Input value={s.name} onChange={(e) => set("name", e.target.value)} /></Field>
            {s.type === "s3" && <>
              <Field label="Endpoint" hint={PROVIDERS[s.provider].hint}>
                <Input value={s.endpoint_url} onChange={(e) => set("endpoint_url", e.target.value)} placeholder={s.provider === "aws" ? "(implicit AWS)" : ""} className="font-mono text-[12.5px]" />
              </Field>
              <Field label="Bucket"><Input value={s.bucket} onChange={(e) => set("bucket", e.target.value)} className="font-mono text-[12.5px]" placeholder="documente-banca" /></Field>
              <Field label="Prefix (opțional)" hint="Doar fișierele din acest „director”, ex. intern/tarife/">
                <Input value={s.prefix} onChange={(e) => set("prefix", e.target.value)} className="font-mono text-[12.5px]" placeholder="(tot bucket-ul)" />
              </Field>
              <Field label="Access key"><Input value={s.access_key} autoComplete="off" onChange={(e) => set("access_key", e.target.value)} className="font-mono text-[12.5px]" /></Field>
              <SecretField s={s} label="Secret key" set={set} />
              <Field label="Regiune"><Input value={s.region} onChange={(e) => set("region", e.target.value)} className="font-mono text-[12.5px]" /></Field>
            </>}
            {s.type === "smb" && <>
              <Field label="Server" hint="ex. fileserver.companie.local sau 10.0.0.15"><Input value={s.server} onChange={(e) => set("server", e.target.value)} className="font-mono text-[12.5px]" /></Field>
              <Field label="Share" hint="numele share-ului, ex. Documente"><Input value={s.share} onChange={(e) => set("share", e.target.value)} className="font-mono text-[12.5px]" /></Field>
              <Field label="Subfolder (opțional)" hint="ex. Proceduri\\Retail"><Input value={s.path} onChange={(e) => set("path", e.target.value)} className="font-mono text-[12.5px]" placeholder="(tot share-ul)" /></Field>
              <Field label="Utilizator" hint="cont de serviciu, doar citire"><Input value={s.username} autoComplete="off" onChange={(e) => set("username", e.target.value)} className="font-mono text-[12.5px]" placeholder="svc-rag" /></Field>
              <Field label="Domeniu (opțional)"><Input value={s.domain} onChange={(e) => set("domain", e.target.value)} className="font-mono text-[12.5px]" placeholder="COMPANIE" /></Field>
              <SecretField s={s} label="Parolă" set={set} />
              <Field label="Port" hint="implicit 445"><Input type="number" value={s.port} onChange={(e) => set("port", +e.target.value)} /></Field>
            </>}
            {s.type === "folder" && <div className="md:col-span-2">
              <Field label="Cale folder" hint="Locală (D:\\Documente) sau UNC (\\\\server\\share\\folder). Se folosesc drepturile contului care rulează serverul.">
                <Input value={s.path} onChange={(e) => set("path", e.target.value)} className="font-mono text-[12.5px]" placeholder="\\\\fileserver\\Documente\\Proceduri" />
              </Field>
            </div>}
            {s.type === "sharepoint" && <>
              <Field label="Adresa site-ului" hint="ex. https://companie.sharepoint.com/sites/Proceduri"><Input value={s.site_url} onChange={(e) => set("site_url", e.target.value)} className="font-mono text-[12.5px]" /></Field>
              <Field label="Bibliotecă (opțional)" hint="gol = biblioteca implicită „Documente”"><Input value={s.library} onChange={(e) => set("library", e.target.value)} placeholder="Documente" /></Field>
              <Field label="Folder (opțional)" hint="ex. Tarife/2027"><Input value={s.path} onChange={(e) => set("path", e.target.value)} className="font-mono text-[12.5px]" placeholder="(toată biblioteca)" /></Field>
              <Field label="Tenant ID" hint="Azure AD → Overview"><Input value={s.tenant_id} onChange={(e) => set("tenant_id", e.target.value)} className="font-mono text-[12.5px]" /></Field>
              <Field label="Client ID (aplicație)"><Input value={s.client_id} onChange={(e) => set("client_id", e.target.value)} className="font-mono text-[12.5px]" /></Field>
              <SecretField s={s} label="Client secret" set={set} />
            </>}
            <div className="grid grid-cols-2 gap-3">
              <Field label="Sincronizare la" hint="minute"><Input type="number" min={1} value={s.sync_minutes} onChange={(e) => set("sync_minutes", +e.target.value)} /></Field>
              <Field label="Fișier maxim" hint="MB"><Input type="number" min={1} value={s.max_file_mb} onChange={(e) => set("max_file_mb", +e.target.value)} /></Field>
            </div>
          </div>
          <div className="flex flex-wrap gap-x-6 gap-y-2 text-[13px]">
            {s.type === "s3" && <>
              <label className="flex items-center gap-2"><Switch checked={s.path_style} onChange={(v) => set("path_style", v)} /> Adresare path-style</label>
              <label className="flex items-center gap-2"><Switch checked={s.verify_tls} onChange={(v) => set("verify_tls", v)} /> Verifică certificatul TLS</label>
            </>}
            <label className="flex items-center gap-2"><Switch checked={s.enabled} onChange={(v) => set("enabled", v)} /> Sincronizare activă</label>
          </div>

          <div className="rounded-xl border border-glass-line bg-surface/30">
            <button onClick={() => setShowPolicy(!showPolicy)} className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-[13px] font-medium">
              <KeyRound className="size-3.5 text-brand" /> Ce trebuie să configureze echipa IT (doar citire)
              <span className="ml-auto text-xs text-brand">{showPolicy ? "Ascunde" : "Arată"}</span>
            </button>
            {showPolicy && (
              <div className="relative border-t border-glass-line">
                {s.type === "s3" ? <>
                  <pre className="max-h-56 overflow-auto p-4 font-mono text-[11.5px] text-fg-2">{policy}</pre>
                  <button onClick={() => { navigator.clipboard.writeText(policy); toast("Politica a fost copiată"); }}
                    className="absolute top-2 right-2 grid size-7 place-items-center rounded-md bg-surface-2 text-fg-2 hover:text-fg"><Copy className="size-3.5" /></button>
                </> : (
                  <ol className="list-decimal space-y-1 py-3 pr-4 pl-9 text-[12.5px] text-fg-2">
                    {s.type === "smb" && <>
                      <li>Un cont de serviciu în domeniu (ex. <code className="font-mono">svc-rag</code>), fără drepturi interactive.</li>
                      <li>Pe share: permisiune <b>Read</b>; pe folderele NTFS: <b>Read &amp; execute</b> + <b>List folder contents</b>.</li>
                      <li>Firewall: serverul RAG → fileserver pe TCP <b>445</b>. Se recomandă SMB 3 cu criptare.</li>
                    </>}
                    {s.type === "folder" && <>
                      <li>Serviciul RAG trebuie să ruleze sub un cont cu drept de <b>citire</b> pe folder.</li>
                      <li>Pentru căi UNC fără cont de serviciu dedicat, folosiți tipul „Folder de rețea” (cu utilizator și parolă).</li>
                    </>}
                    {s.type === "sharepoint" && <>
                      <li>Azure Portal → Microsoft Entra ID → <b>App registrations</b> → New registration.</li>
                      <li>API permissions → Microsoft Graph → <b>Application</b> → <code className="font-mono">Sites.Read.All</code> (sau <code className="font-mono">Sites.Selected</code> pentru un singur site) → <b>Grant admin consent</b>.</li>
                      <li>Certificates &amp; secrets → New client secret; copiați <b>Tenant ID</b>, <b>Client ID</b> și secretul aici.</li>
                    </>}
                  </ol>
                )}
              </div>
            )}
          </div>

          {test && (
            <div className={cx("space-y-1.5 rounded-xl border p-3.5", test.ok ? "border-ok/30 bg-ok/5" : "border-err/30 bg-err/5")}>
              {test.steps.map((x) => (
                <div key={x.step} className="flex items-start gap-2 text-[13px]">
                  {x.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-ok" /> : <XCircle className="mt-0.5 size-4 shrink-0 text-err" />}
                  <div><span className="font-medium">{x.step}</span> <span className="text-fg-2">— {x.detail}</span></div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-glass-line px-6 py-3">
          <Button size="sm" variant="ghost" onClick={onClose}>Renunță</Button>
          <Button size="sm" onClick={() => run("test")} loading={busy === "test"} disabled={!ready(s)}><PlugZap className="size-3.5" /> Testează conexiunea</Button>
          <Button size="sm" variant="primary" onClick={() => run("save")} loading={busy === "save"} disabled={!ready(s) || !s.name}>{isNew ? "Adaugă și sincronizează" : "Salvează"}</Button>
        </div>
      </div>
    </div>
  );
}

function SecretField({ s, label, set }: { s: S3Source; label: string; set: <K extends keyof S3Source>(k: K, v: S3Source[K]) => void }) {
  return (
    <Field label={label} hint={s.has_secret ? "Salvat criptat. Lasă gol pentru a-l păstra." : "Se salvează criptat pe server."}>
      <Input type="password" autoComplete="new-password" value={s.secret_key ?? ""} placeholder={s.has_secret ? "•••••••• (salvat)" : ""} onChange={(e) => set("secret_key", e.target.value)} />
    </Field>
  );
}
