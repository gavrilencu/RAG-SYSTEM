"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, PlugZap, Play, XCircle } from "lucide-react";
import { api, fmtBytes, fmtTime } from "@/lib/api";
import { PageTitle } from "@/components/admin/AdminShell";
import { Badge, Button, Card, CardFooter, CardHeader, Field, Input, SettingRow, Skeleton, Stat, Switch, cx, toast } from "@/components/ui";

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

  if (!cfg || !data) return <Skeleton className="h-96" />;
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
      <PageTitle title="Backup"
        action={<Button variant="primary" onClick={() => act("run")} loading={busy === "run"} disabled={running || !data.config.has_passphrase || !data.config.bucket}><Play className="size-4" /> Backup acum</Button>} />

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Stare" tone={running ? "warn" : st.state === "error" ? "err" : st.last_backup ? "ok" : "warn"}
          value={running ? "În curs" : st.state === "error" ? "Eșuat" : st.last_backup ? "Reușit" : "Niciunul"}
          sub={running ? st.progress : st.state === "error" ? st.last_error : undefined} />
        <Stat label="Ultimul backup" value={st.last_backup ? fmtTime(st.last_backup) : "—"} sub={st.last_size ? `${fmtBytes(st.last_size)} · ${st.duration_s}s` : undefined} />
        <Stat label="Programare" value={data.config.enabled ? `${String(data.config.hour).padStart(2, "0")}:00` : "Oprit"} sub={data.config.enabled ? "zilnic" : undefined} />
        <Stat label="Copii în bucket" value={data.backups.length} sub={data.config.keep ? `se păstrează ${data.config.keep}` : "fără ștergere automată"} />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <Card className="flex flex-col">
          <CardHeader title="Destinație S3"
            action={<label className="flex items-center gap-2 text-[13px] text-fg-2">Automat <Switch checked={cfg.enabled} onChange={(v) => set("enabled", v)} /></label>} />
          <div className="grid flex-1 gap-4 p-4 md:grid-cols-2">
            <Field label="Endpoint" hint="Gol = AWS S3; ex. https://minio.companie.local:9000"><Input value={cfg.endpoint_url} onChange={(e) => set("endpoint_url", e.target.value)} className="font-mono text-[13px]" /></Field>
            <Field label="Regiune"><Input value={cfg.region} onChange={(e) => set("region", e.target.value)} className="font-mono text-[13px]" /></Field>
            <Field label="Bucket"><Input value={cfg.bucket} onChange={(e) => set("bucket", e.target.value)} className="font-mono text-[13px]" placeholder="rag-backup" /></Field>
            <Field label="Prefix"><Input value={cfg.prefix} onChange={(e) => set("prefix", e.target.value)} className="font-mono text-[13px]" /></Field>
            <Field label="Access key"><Input value={cfg.access_key} autoComplete="off" onChange={(e) => set("access_key", e.target.value)} className="font-mono text-[13px]" /></Field>
            <Field label="Secret key" hint={cfg.has_secret ? "Salvată criptat. Lăsați gol pentru a o păstra." : "Se salvează criptat pe server."}>
              <Input type="password" autoComplete="new-password" value={cfg.secret_key ?? ""} placeholder={cfg.has_secret ? "••••••••" : ""} onChange={(e) => set("secret_key", e.target.value)} />
            </Field>
            <Field label="Ora backup-ului" hint="Ora serverului, 0–23."><Input type="number" min={0} max={23} value={cfg.hour} onChange={(e) => set("hour", +e.target.value)} /></Field>
            <Field label="Copii păstrate" hint="0 = nu se șterge nimic (reguli lifecycle în S3)."><Input type="number" min={0} max={365} value={cfg.keep} onChange={(e) => set("keep", +e.target.value)} /></Field>
            <div className="md:col-span-2">
              <SettingRow title="Adresare path-style" hint="Pentru MinIO și S3 on-premise."><Switch checked={cfg.path_style} onChange={(v) => set("path_style", v)} /></SettingRow>
              <SettingRow title="Verificare certificat TLS"><Switch checked={cfg.verify_tls} onChange={(v) => set("verify_tls", v)} /></SettingRow>
            </div>
          </div>
        </Card>

        <Card className="flex flex-col">
          <CardHeader title="Criptare" hint="Arhiva e criptată pe server (AES-256-GCM) înainte de a fi trimisă în S3." />
          <div className="flex-1 space-y-4 p-4">
            <div className="rounded-md border border-warn/30 bg-warn/10 px-3.5 py-2.5 text-[13px] text-warn">Fără fraza-parolă, backup-ul nu poate fi restaurat.</div>
            <Field label="Fraza-parolă" hint={data.config.has_passphrase ? "Setată. Completați doar pentru a o schimba; backup-urile vechi rămân cu fraza veche." : "Minim 12 caractere."}>
              <Input type="password" autoComplete="new-password" value={cfg.passphrase ?? ""} placeholder={data.config.has_passphrase ? "••••••••" : ""} onChange={(e) => set("passphrase", e.target.value)} />
            </Field>
            <Field label="Confirmare fraza-parolă">
              <Input type="password" autoComplete="new-password" value={confirm} disabled={!cfg.passphrase} onChange={(e) => setConfirm(e.target.value)} />
            </Field>
            {pwWeak && <p className="text-[12.5px] text-warn">Minim 12 caractere.</p>}
            {pwMismatch && confirm && <p className="text-[12.5px] text-err">Frazele nu coincid.</p>}
            {test && (
              <div className={cx("space-y-1.5 rounded-md border p-3", test.ok ? "border-ok/30 bg-ok/5" : "border-err/30 bg-err/5")}>
                {test.steps.map((x) => (
                  <div key={x.step} className="flex items-start gap-2 text-[13px]">
                    {x.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-ok" /> : <XCircle className="mt-0.5 size-4 shrink-0 text-err" />}
                    <div><span className="font-medium">{x.step}</span> <span className="text-fg-2">· {x.detail}</span></div>
                  </div>
                ))}
              </div>
            )}
          </div>
          <CardFooter>
            <Button size="sm" onClick={() => act("test")} loading={busy === "test"} disabled={!cfg.bucket}><PlugZap className="size-3.5" /> Testează</Button>
            <Button size="sm" variant="primary" onClick={() => act("save")} loading={busy === "save"} disabled={!cfg.bucket || pwMismatch || pwWeak || (!cfg.passphrase && !data.config.has_passphrase)}>Salvează</Button>
          </CardFooter>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader title="Backup-uri în bucket" action={data.list_error && <Badge tone="err">{data.list_error}</Badge>} />
          <table className="data-table">
            <thead><tr><th>Data</th><th>Fișier</th><th className="num">Dimensiune</th></tr></thead>
            <tbody>
              {data.backups.length === 0 && <tr><td colSpan={3} className="text-fg-3">Niciun backup</td></tr>}
              {data.backups.map((b) => (
                <tr key={b.key}>
                  <td className="whitespace-nowrap">{fmtTime(b.ts)}</td>
                  <td className="max-w-[260px] truncate font-mono text-[12px] text-fg-3">{b.key}</td>
                  <td className="num text-fg-2">{fmtBytes(b.size)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <Card>
          <CardHeader title="Restaurare" hint="Funcționează și dacă serverul original a fost pierdut complet. Datele existente sunt păstrate în data.inainte-de-restaurare." />
          <ol className="list-decimal space-y-2 p-4 pl-9 text-[13px] text-fg-2">
            <li>Opriți serverul (sau containerul backend).</li>
            <li>Rulați:
              <pre className="mt-1.5 overflow-x-auto rounded-md border border-line bg-surface-2 p-3 font-mono text-[11.5px] text-fg">{`set AWS_ACCESS_KEY_ID=…
set AWS_SECRET_ACCESS_KEY=…
set RAG_BACKUP_PASSPHRASE=…
python restore.py --bucket ${data.config.bucket || "<bucket>"} ${data.config.endpoint_url ? `--endpoint ${data.config.endpoint_url} ` : ""}--prefix ${data.config.prefix} --latest --target ../data --force`}</pre>
            </li>
            <li>Porniți serverul.</li>
          </ol>
        </Card>
      </div>
    </>
  );
}
