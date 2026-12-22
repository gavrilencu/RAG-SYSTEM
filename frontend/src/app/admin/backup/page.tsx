"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertCircle, ArchiveRestore, CheckCircle2, DatabaseBackup, KeyRound, Loader2, PlugZap, Play, XCircle } from "lucide-react";
import { api, fmtBytes, fmtTime } from "@/lib/api";
import { PageTitle } from "@/components/admin/AdminShell";
import { Badge, Button, Card, CardHeader, Field, Input, Switch, cx, toast } from "@/components/ui";

type Cfg = {
  enabled: boolean; endpoint_url: string; region: string; bucket: string; prefix: string; access_key: string;
  secret_key?: string; passphrase?: string; path_style: boolean; verify_tls: boolean; hour: number; keep: number;
  has_secret?: boolean; has_passphrase?: boolean;
  status?: { state?: string; progress?: string | null; last_backup?: number; last_size?: number; duration_s?: number; last_error?: string | null; last_key?: string };
};
type Resp = { config: Cfg; backups: { key: string; size: number; ts: number }[]; list_error: string | null };
type Test = { ok: boolean; steps: { step: string; ok: boolean; detail: string }[] };

export default function BackupPage() {
  const [data, setData] = useState<Resp | null>(null);
  const [cfg, setCfg] = useState<Cfg | null>(null);
  const [confirm, setConfirm] = useState("");
  const [test, setTest] = useState<Test | null>(null);
  const [busy, setBusy] = useState("");

  const load = useCallback(() => api<Resp>("/api/admin/backup").then((r) => { setData(r); setCfg((c) => c ?? { ...r.config, secret_key: "", passphrase: "" }); }).catch((e) => toast(e.message, "err")), []);
  const running = data?.config.status?.state === "running";
  useEffect(() => { const f = setTimeout(load, 0); const t = setInterval(load, running ? 2000 : 15000); return () => { clearTimeout(f); clearInterval(t); }; }, [load, running]);

  if (!cfg || !data) return <div className="h-96 animate-pulse rounded-2xl bg-surface-2/60" />;
  const set = <K extends keyof Cfg>(k: K, v: Cfg[K]) => { setCfg({ ...cfg, [k]: v }); setTest(null); };
  const st = data.config.status ?? {};
  const pwMismatch = !!cfg.passphrase && cfg.passphrase !== confirm;
  const pwWeak = !!cfg.passphrase && cfg.passphrase.length < 12;

  async function act(kind: "test" | "save" | "run") {
    setBusy(kind);
    try {
      if (kind === "test") setTest(await api<Test>("/api/admin/backup/test", { method: "POST", json: cfg }));
      if (kind === "save") {
        await api("/api/admin/backup", { method: "PUT", json: cfg });
        toast("Configurația de backup a fost salvată.");
        setCfg({ ...cfg!, secret_key: "", passphrase: "" }); setConfirm(""); await load();
      }
      if (kind === "run") { await api("/api/admin/backup/run", { method: "POST" }); toast("Backup-ul a pornit."); setTimeout(load, 500); }
    } catch (e) { toast((e as Error).message, "err"); }
    setBusy("");
  }

  return (
    <>
      <PageTitle title="Backup" desc="Copie zilnică, criptată, a cheii de criptare, setărilor, utilizatorilor, jurnalelor, documentelor încărcate și indexului — într-un bucket S3."
        action={<Button variant="primary" onClick={() => act("run")} loading={busy === "run"} disabled={running || !data.config.has_passphrase || !data.config.bucket}><Play className="size-4" /> Backup acum</Button>} />

      {/* stare */}
      <Card className="mb-4 p-5">
        <div className="flex flex-wrap items-center gap-x-8 gap-y-2 text-[13px]">
          <div className="flex items-center gap-2 font-medium">
            {running ? <Loader2 className="size-4 animate-spin text-brand" /> : st.state === "error" ? <AlertCircle className="size-4 text-err" /> : st.last_backup ? <CheckCircle2 className="size-4 text-ok" /> : <AlertCircle className="size-4 text-warn" />}
            {running ? `În curs: ${st.progress ?? ""}` : st.state === "error" ? "Ultimul backup a eșuat" : st.last_backup ? `Ultimul backup: ${fmtTime(st.last_backup)}` : "Niciun backup efectuat încă"}
          </div>
          {st.last_size ? <span className="text-fg-2">{fmtBytes(st.last_size)} · {st.duration_s}s</span> : null}
          <span className="text-fg-2">{data.config.enabled ? `Automat zilnic la ${String(data.config.hour).padStart(2, "0")}:00` : "Backup automat dezactivat"}</span>
          {st.state === "error" && <span className="text-err">{st.last_error}</span>}
        </div>
      </Card>

      <div className="grid gap-4 xl:grid-cols-5">
        <Card className="xl:col-span-3">
          <CardHeader icon={<DatabaseBackup className="size-4" />} title="Destinație S3" desc="Recomandat: un bucket separat, cu cheie dedicată (scriere + listare, opțional ștergere pentru retenție)."
            action={<div className="flex items-center gap-2 text-[13px]"><span className="text-fg-2">Automat</span><Switch checked={cfg.enabled} onChange={(v) => set("enabled", v)} /></div>} />
          <div className="grid gap-4 p-5 md:grid-cols-2">
            <Field label="Endpoint" hint="gol = AWS S3; ex. https://minio.companie.local:9000"><Input value={cfg.endpoint_url} onChange={(e) => set("endpoint_url", e.target.value)} className="font-mono text-[12.5px]" /></Field>
            <Field label="Regiune"><Input value={cfg.region} onChange={(e) => set("region", e.target.value)} className="font-mono text-[12.5px]" /></Field>
            <Field label="Bucket"><Input value={cfg.bucket} onChange={(e) => set("bucket", e.target.value)} className="font-mono text-[12.5px]" placeholder="rag-backup" /></Field>
            <Field label="Prefix"><Input value={cfg.prefix} onChange={(e) => set("prefix", e.target.value)} className="font-mono text-[12.5px]" /></Field>
            <Field label="Access key"><Input value={cfg.access_key} autoComplete="off" onChange={(e) => set("access_key", e.target.value)} className="font-mono text-[12.5px]" /></Field>
            <Field label="Secret key" hint={cfg.has_secret ? "Salvată criptat. Lasă gol pentru a o păstra." : "Se salvează criptat pe server."}>
              <Input type="password" autoComplete="new-password" value={cfg.secret_key ?? ""} placeholder={cfg.has_secret ? "•••••••• (salvată)" : ""} onChange={(e) => set("secret_key", e.target.value)} />
            </Field>
            <Field label="Ora backup-ului zilnic" hint="ora serverului, 0–23"><Input type="number" min={0} max={23} value={cfg.hour} onChange={(e) => set("hour", +e.target.value)} /></Field>
            <Field label="Copii păstrate" hint="0 = nu șterge (folosește reguli lifecycle în S3)"><Input type="number" min={0} max={365} value={cfg.keep} onChange={(e) => set("keep", +e.target.value)} /></Field>
          </div>
          <div className="flex flex-wrap gap-x-6 gap-y-2 px-5 pb-4 text-[13px]">
            <label className="flex items-center gap-2"><Switch checked={cfg.path_style} onChange={(v) => set("path_style", v)} /> Adresare path-style (MinIO / on-premise)</label>
            <label className="flex items-center gap-2"><Switch checked={cfg.verify_tls} onChange={(v) => set("verify_tls", v)} /> Verifică certificatul TLS</label>
          </div>
        </Card>

        <Card className="xl:col-span-2">
          <CardHeader icon={<KeyRound className="size-4" />} title="Criptare" desc="Arhiva e criptată pe server (AES-256-GCM) înainte de a pleca spre S3." />
          <div className="space-y-4 p-5">
            <div className="rounded-xl border border-warn/30 bg-warn/10 px-4 py-3 text-[12.5px] text-fg-2">
              <b className="text-warn">Important:</b> fără fraza-parolă backup-ul <b>nu poate fi restaurat</b>. Păstreaz-o separat de server (seif de parole, plic sigilat).
            </div>
            <Field label="Fraza-parolă" hint={data.config.has_passphrase ? "Setată. Completează doar pentru a o schimba (backup-urile vechi rămân cu fraza veche)." : "Minim 12 caractere; recomandat o frază lungă."}>
              <Input type="password" autoComplete="new-password" value={cfg.passphrase ?? ""} placeholder={data.config.has_passphrase ? "•••••••• (setată)" : ""} onChange={(e) => set("passphrase", e.target.value)} />
            </Field>
            {!!cfg.passphrase && (
              <Field label="Confirmă fraza-parolă">
                <Input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
              </Field>
            )}
            {pwWeak && <p className="text-xs text-warn">Fraza-parolă e prea scurtă (minim 12 caractere).</p>}
            {pwMismatch && confirm && <p className="text-xs text-err">Frazele nu coincid.</p>}
          </div>
        </Card>
      </div>

      {test && (
        <Card className={cx("mt-4 space-y-1.5 p-4", test.ok ? "border-ok/30" : "border-err/30")}>
          {test.steps.map((x) => (
            <div key={x.step} className="flex items-start gap-2 text-[13px]">
              {x.ok ? <CheckCircle2 className="mt-0.5 size-4 text-ok" /> : <XCircle className="mt-0.5 size-4 text-err" />}
              <div><span className="font-medium">{x.step}</span> <span className="text-fg-2">— {x.detail}</span></div>
            </div>
          ))}
        </Card>
      )}
      <div className="mt-4 flex justify-end gap-2">
        <Button onClick={() => act("test")} loading={busy === "test"} disabled={!cfg.bucket}><PlugZap className="size-4" /> Testează</Button>
        <Button variant="primary" onClick={() => act("save")} loading={busy === "save"} disabled={!cfg.bucket || pwMismatch || pwWeak || (!cfg.passphrase && !data.config.has_passphrase)}>Salvează</Button>
      </div>

      {/* backup-uri existente + restaurare */}
      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader icon={<DatabaseBackup className="size-4" />} title="Backup-uri în bucket" desc={data.list_error ?? `${data.backups.length} copii`} />
          <div className="divide-y divide-glass-line text-[13px]">
            {data.backups.length === 0 && <p className="px-5 py-4 text-fg-3">Niciun backup încă.</p>}
            {data.backups.map((b, i) => (
              <div key={b.key} className="flex items-center gap-3 px-5 py-2.5">
                <span className="w-36 tabular-nums">{fmtTime(b.ts)}</span>
                <span className="flex-1 truncate font-mono text-[11.5px] text-fg-3">{b.key}</span>
                <span className="tabular-nums text-fg-2">{fmtBytes(b.size)}</span>
                {i === 0 && <Badge tone="ok">cel mai recent</Badge>}
              </div>
            ))}
          </div>
        </Card>
        <Card>
          <CardHeader icon={<ArchiveRestore className="size-4" />} title="Restaurare" desc="Funcționează și dacă serverul original a fost pierdut complet." />
          <div className="space-y-2 p-5 text-[12.5px] text-fg-2">
            <p>1. Oprește serverul RAG (sau containerul backend).</p>
            <p>2. Rulează, cu cheile S3 și fraza-parolă în variabile de mediu:</p>
            <pre className="overflow-x-auto rounded-lg bg-surface-2/70 p-3 font-mono text-[11.5px] text-fg">{`set AWS_ACCESS_KEY_ID=…
set AWS_SECRET_ACCESS_KEY=…
set RAG_BACKUP_PASSPHRASE=…
python restore.py --bucket ${data.config.bucket || "<bucket>"} ${data.config.endpoint_url ? `--endpoint ${data.config.endpoint_url} ` : ""}--prefix ${data.config.prefix} --latest --target ../data --force`}</pre>
            <p>3. Pornește serverul. Datele existente sunt păstrate în <code className="font-mono">data.inainte-de-restaurare</code>; sursele externe se re-sincronizează automat.</p>
          </div>
        </Card>
      </div>
    </>
  );
}
