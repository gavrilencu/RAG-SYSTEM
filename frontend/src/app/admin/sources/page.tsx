"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2, ChevronDown, Cloud, Copy, HardDrive, Loader2, Network, Pencil, Plus, PlugZap, RefreshCw, Share2, Trash2, XCircle,
} from "lucide-react";
import { api, fmtTime, type S3Source, type SourceType, type Space } from "@/lib/api";
import { PageTitle } from "@/components/admin/AdminShell";
import { Badge, Button, Card, Empty, Field, Input, Modal, Segmented, Select, SettingRow, Skeleton, Switch, cx, toast } from "@/components/ui";

const PROVIDERS = {
  aws: { label: "Amazon S3", hint: "Lasă endpoint-ul gol.", endpoint: "", region: "eu-central-1", path_style: false },
  minio: { label: "MinIO", hint: "ex. https://minio.companie.local:9000", endpoint: "https://minio.companie.local:9000", region: "us-east-1", path_style: true },
  other: { label: "Alt server S3-compatibil", hint: "Ceph RGW, NetApp StorageGRID, Dell ECS, Wasabi…", endpoint: "https://s3.companie.local", region: "us-east-1", path_style: true },
} as const;

const TYPES: Record<SourceType, { label: string; desc: string; icon: typeof Cloud }> = {
  s3: { label: "Bucket S3", desc: "AWS, MinIO, Ceph, NetApp…", icon: Cloud },
  smb: { label: "Folder de rețea", desc: "\\\\server\\share (SMB)", icon: Network },
  sharepoint: { label: "SharePoint", desc: "Online, prin Microsoft Graph", icon: Share2 },
  folder: { label: "Folder local / UNC", desc: "Cu drepturile contului serverului", icon: HardDrive },
};

const EMPTY: S3Source = {
  type: "s3", name: "Documente interne", provider: "minio", endpoint_url: PROVIDERS.minio.endpoint, region: "us-east-1", bucket: "", prefix: "",
  access_key: "", secret_key: "", path_style: true, verify_tls: true, enabled: true, sync_minutes: 15, max_file_mb: 100, space_id: "general",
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
      <PageTitle title="Surse de date"
        action={<Button variant="primary" onClick={() => setEdit({ ...EMPTY })}><Plus className="size-4" /> Adaugă sursă</Button>} />

      {!sources ? <Skeleton className="h-64" /> : (
        <Card>
          {sources.length === 0 ? (
            <Empty icon={<Cloud className="size-5" />} title="Nicio sursă conectată"
              action={<Button variant="primary" onClick={() => setEdit({ ...EMPTY })}><Plus className="size-4" /> Adaugă sursă</Button>} />
          ) : (
            <div className="overflow-x-auto">
              <table className="data-table">
                <thead>
                  <tr><th>Sursă</th><th>Tip</th><th>Stare</th><th className="num">Documente</th><th className="num">Ultima sincronizare</th><th>Activă</th><th className="num">Acțiuni</th></tr>
                </thead>
                <tbody>
                  {sources.map((x) => <SourceRow key={x.id} s={x} onAction={act} onEdit={() => setEdit({ ...x, secret_key: "" })} />)}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {edit && <SourceDialog initial={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} />}
    </>
  );
}

function SourceRow({ s, onAction, onEdit }: { s: S3Source; onAction: (s: S3Source, k: "sync" | "delete" | "toggle") => void; onEdit: () => void }) {
  const st = s.status;
  const syncing = st?.state === "syncing";
  return (
    <tr className={cx(!s.enabled && "opacity-60")}>
      <td>
        <div className="font-medium">{s.name}</div>
        <div className="max-w-[300px] truncate font-mono text-[12px] text-fg-3" title={s.location}>{s.location}</div>
      </td>
      <td className="whitespace-nowrap text-fg-2">{s.type === "s3" ? PROVIDERS[s.provider]?.label ?? s.provider : TYPES[s.type]?.label}</td>
      <td className="max-w-[260px]">
        {!s.enabled ? <Badge>Dezactivată</Badge>
          : syncing ? <span className="flex items-center gap-1.5 text-[12.5px] text-fg-2"><Loader2 className="size-3.5 animate-spin" /> <span className="truncate">{st?.progress || "Sincronizare"}</span></span>
          : st?.state === "error" ? <span title={st.last_error ?? ""}><Badge tone="err">Eroare</Badge> <span className="ml-1 truncate text-[12px] text-err">{st.last_error}</span></span>
          : st?.warning ? <span title={st.warning}><Badge tone="warn">Parțial</Badge> <span className="ml-1 text-[12px] text-fg-2">{st.warning}</span></span>
          : st?.last_sync ? <Badge tone="ok">Sincronizată</Badge> : <Badge>În așteptare</Badge>}
      </td>
      <td className="num text-fg-2">{st?.objects ?? 0}</td>
      <td className="num whitespace-nowrap text-fg-3" title={`Automat la fiecare ${s.sync_minutes} min`}>{st?.last_sync ? fmtTime(st.last_sync) : "—"}</td>
      <td><Switch checked={s.enabled} onChange={() => onAction(s, "toggle")} /></td>
      <td>
        <div className="flex justify-end gap-1">
          <Button size="sm" variant="ghost" disabled={syncing} onClick={() => onAction(s, "sync")} title="Sincronizează acum"><RefreshCw className={cx("size-3.5", syncing && "animate-spin")} /></Button>
          <Button size="sm" variant="ghost" onClick={onEdit} title="Editează"><Pencil className="size-3.5" /></Button>
          <Button size="sm" variant="ghost" className="hover:text-err" onClick={() => onAction(s, "delete")} title="Șterge"><Trash2 className="size-3.5" /></Button>
        </div>
      </td>
    </tr>
  );
}

type TestResult = { ok: boolean; steps: { step: string; ok: boolean; detail: string }[] };

function SourceDialog({ initial, onClose, onSaved }: { initial: S3Source; onClose: () => void; onSaved: () => void }) {
  const [s, setS] = useState<S3Source>(initial);
  const [test, setTest] = useState<TestResult | null>(null);
  const [busy, setBusy] = useState("");
  const [showPolicy, setShowPolicy] = useState(false);
  const [spaces, setSpaces] = useState<Space[]>([]);
  useEffect(() => { api<{ spaces: Space[] }>("/api/admin/spaces").then((r) => setSpaces(r.spaces)).catch(() => {}); }, []);
  const set = <K extends keyof S3Source>(k: K, v: S3Source[K]) => { setS({ ...s, [k]: v }); setTest(null); };
  const isNew = !initial.id;

  const pick = (p: keyof typeof PROVIDERS) => setS({ ...s, provider: p, endpoint_url: PROVIDERS[p].endpoint, region: PROVIDERS[p].region, path_style: PROVIDERS[p].path_style });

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
    <Modal size="lg" title={isNew ? "Sursă de date nouă" : `Editare: ${initial.name}`} onClose={onClose}
      footer={<>
        <Button size="sm" variant="ghost" onClick={onClose}>Renunță</Button>
        <Button size="sm" onClick={() => run("test")} loading={busy === "test"} disabled={!ready(s)}><PlugZap className="size-3.5" /> Testează</Button>
        <Button size="sm" variant="primary" onClick={() => run("save")} loading={busy === "save"} disabled={!ready(s) || !s.name}>{isNew ? "Adaugă" : "Salvează"}</Button>
      </>}>
          {isNew && (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {(Object.keys(TYPES) as SourceType[]).map((t) => { const X = TYPES[t]; return (
                <button key={t} title={X.desc} onClick={() => { setS({ ...s, type: t, name: s.name === EMPTY.name || Object.values(TYPES).some((y) => y.label === s.name) ? X.label : s.name }); setTest(null); }}
                  className={cx("flex h-11 items-center gap-2 rounded-md border px-3 text-left text-[13px] font-medium transition-colors", s.type === t ? "border-brand bg-brand-soft text-brand-fg" : "border-line-strong text-fg-2 hover:border-brand/50")}>
                  <X.icon className="size-4 shrink-0" /> <span className="truncate">{X.label}</span>
                </button>); })}
            </div>
          )}
          {s.type === "s3" && (
            <Segmented value={s.provider} onChange={(p) => pick(p)} options={(Object.keys(PROVIDERS) as (keyof typeof PROVIDERS)[]).map((p) => ({ value: p, label: PROVIDERS[p].label }))} />
          )}

          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Nume afișat"><Input value={s.name} onChange={(e) => set("name", e.target.value)} /></Field>
            <Field label="Spațiu" hint="Documentele sursei sunt vizibile doar cititorilor acestui spațiu; sursa e considerată aprobată.">
              <Select value={s.space_id ?? "general"} onChange={(e) => set("space_id", e.target.value)}>
                {spaces.map((sp) => <option key={sp.id} value={sp.id}>{sp.name}</option>)}
              </Select>
            </Field>
            {s.type === "s3" && <>
              <Field label="Endpoint" hint={PROVIDERS[s.provider].hint}>
                <Input value={s.endpoint_url} onChange={(e) => set("endpoint_url", e.target.value)} placeholder={s.provider === "aws" ? "(implicit AWS)" : ""} className="font-mono text-[13px]" />
              </Field>
              <Field label="Bucket"><Input value={s.bucket} onChange={(e) => set("bucket", e.target.value)} className="font-mono text-[13px]" placeholder="documente-banca" /></Field>
              <Field label="Prefix (opțional)" hint="Fișierele din acest „director” și din toate subfolderele lui, ex. intern/tarife/">
                <Input value={s.prefix} onChange={(e) => set("prefix", e.target.value)} className="font-mono text-[13px]" placeholder="(tot bucket-ul)" />
              </Field>
              <Field label="Access key"><Input value={s.access_key} autoComplete="off" onChange={(e) => set("access_key", e.target.value)} className="font-mono text-[13px]" /></Field>
              <SecretField s={s} label="Secret key" set={set} />
              <Field label="Regiune"><Input value={s.region} onChange={(e) => set("region", e.target.value)} className="font-mono text-[13px]" /></Field>
            </>}
            {s.type === "smb" && <>
              <Field label="Server" hint="ex. fileserver.companie.local sau 10.0.0.15"><Input value={s.server} onChange={(e) => set("server", e.target.value)} className="font-mono text-[13px]" /></Field>
              <Field label="Share" hint="numele share-ului, ex. Documente"><Input value={s.share} onChange={(e) => set("share", e.target.value)} className="font-mono text-[13px]" /></Field>
              <Field label="Subfolder (opțional)" hint="ex. Proceduri\\Retail; se parcurg și toate subfolderele lui"><Input value={s.path} onChange={(e) => set("path", e.target.value)} className="font-mono text-[13px]" placeholder="(tot share-ul)" /></Field>
              <Field label="Utilizator" hint="cont de serviciu, doar citire"><Input value={s.username} autoComplete="off" onChange={(e) => set("username", e.target.value)} className="font-mono text-[13px]" placeholder="svc-rag" /></Field>
              <Field label="Domeniu (opțional)"><Input value={s.domain} onChange={(e) => set("domain", e.target.value)} className="font-mono text-[13px]" placeholder="COMPANIE" /></Field>
              <SecretField s={s} label="Parolă" set={set} />
              <Field label="Port" hint="implicit 445"><Input type="number" value={s.port} onChange={(e) => set("port", +e.target.value)} /></Field>
            </>}
            {s.type === "folder" && <div className="md:col-span-2">
              <Field label="Cale folder" hint="Locală (D:\\Documente) sau UNC (\\\\server\\share\\folder), cu toate subfolderele. Se folosesc drepturile contului care rulează serverul.">
                <Input value={s.path} onChange={(e) => set("path", e.target.value)} className="font-mono text-[13px]" placeholder="\\\\fileserver\\Documente\\Proceduri" />
              </Field>
            </div>}
            {s.type === "sharepoint" && <>
              <Field label="Adresa site-ului" hint="ex. https://companie.sharepoint.com/sites/Proceduri"><Input value={s.site_url} onChange={(e) => set("site_url", e.target.value)} className="font-mono text-[13px]" /></Field>
              <Field label="Bibliotecă (opțional)" hint="gol = biblioteca implicită „Documente”"><Input value={s.library} onChange={(e) => set("library", e.target.value)} placeholder="Documente" /></Field>
              <Field label="Folder (opțional)" hint="ex. Tarife/2027; se parcurg și toate subfolderele lui"><Input value={s.path} onChange={(e) => set("path", e.target.value)} className="font-mono text-[13px]" placeholder="(toată biblioteca)" /></Field>
              <Field label="Tenant ID" hint="Azure AD → Overview"><Input value={s.tenant_id} onChange={(e) => set("tenant_id", e.target.value)} className="font-mono text-[13px]" /></Field>
              <Field label="Client ID (aplicație)"><Input value={s.client_id} onChange={(e) => set("client_id", e.target.value)} className="font-mono text-[13px]" /></Field>
              <SecretField s={s} label="Client secret" set={set} />
            </>}
            <div className="grid grid-cols-2 gap-3">
              <Field label="Sincronizare la" hint="minute"><Input type="number" min={1} value={s.sync_minutes} onChange={(e) => set("sync_minutes", +e.target.value)} /></Field>
              <Field label="Fișier maxim" hint="MB"><Input type="number" min={1} value={s.max_file_mb} onChange={(e) => set("max_file_mb", +e.target.value)} /></Field>
            </div>
          </div>
          <div>
            {s.type === "s3" && <>
              <SettingRow title="Adresare path-style"><Switch checked={s.path_style} onChange={(v) => set("path_style", v)} /></SettingRow>
              <SettingRow title="Verificare certificat TLS"><Switch checked={s.verify_tls} onChange={(v) => set("verify_tls", v)} /></SettingRow>
            </>}
            <SettingRow title="Sincronizare activă"><Switch checked={s.enabled} onChange={(v) => set("enabled", v)} /></SettingRow>
          </div>

          <div className="rounded-md border border-line">
            <button onClick={() => setShowPolicy(!showPolicy)} className="flex h-10 w-full items-center gap-2 px-4 text-left text-[13px] font-medium text-brand">
              <ChevronDown className={cx("size-4", showPolicy && "rotate-180")} /> Cerințe pentru echipa IT
            </button>
            {showPolicy && (
              <div className="relative border-t border-line">
                {s.type === "s3" ? <>
                  <pre className="max-h-56 overflow-auto bg-surface-2 p-4 font-mono text-[11.5px] text-fg-2">{policy}</pre>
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
            <div className={cx("space-y-1.5 rounded-md border p-3.5", test.ok ? "border-ok/30 bg-ok/5" : "border-err/30 bg-err/5")}>
              {test.steps.map((x) => (
                <div key={x.step} className="flex items-start gap-2 text-[13px]">
                  {x.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-ok" /> : <XCircle className="mt-0.5 size-4 shrink-0 text-err" />}
                  <div><span className="font-medium">{x.step}</span> <span className="text-fg-2">· {x.detail}</span></div>
                </div>
              ))}
            </div>
          )}
    </Modal>
  );
}

function SecretField({ s, label, set }: { s: S3Source; label: string; set: <K extends keyof S3Source>(k: K, v: S3Source[K]) => void }) {
  return (
    <Field label={label} hint={s.has_secret ? "Salvat criptat. Lăsați gol pentru a-l păstra." : "Se salvează criptat pe server."}>
      <Input type="password" autoComplete="new-password" value={s.secret_key ?? ""} placeholder={s.has_secret ? "••••••••" : ""} onChange={(e) => set("secret_key", e.target.value)} />
    </Field>
  );
}
