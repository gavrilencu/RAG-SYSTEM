"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, CloudUpload, Download, Eye, FileStack, Inbox, Library, Loader2, Search, Undo2, Upload, UserRound, X } from "lucide-react";
import {
  API_BASE, api, fmtBytes, fmtTime, getToken, type LibCounts, type LibDoc, type LibDocDetail, type LibDocState, type LibraryMe, type LibVersion,
  type Space, type VersionStatus,
} from "@/lib/api";
import { PageTitle } from "@/components/admin/AdminShell";
import { Badge, Button, Card, Empty, Field, Hint, Input, Modal, Select, Textarea, cx, toast } from "@/components/ui";

const ACCEPT = [".pdf", ".docx", ".xlsx", ".txt", ".rtf", ".md", ".csv", ".json", ".html"];
type Scope = "pending" | "mine" | "all";

const changed = () => window.dispatchEvent(new Event("library-changed"));
const fmtDate = (d: string | null) => (d ? new Date(d + "T00:00:00").toLocaleDateString("ro-RO", { day: "2-digit", month: "short", year: "numeric" }) : null);
const versionUrl = (vid: string, download = false) =>
  `${API_BASE}/api/library/versions/${vid}/file?token=${encodeURIComponent(getToken() ?? "")}${download ? "&download=1" : ""}`;

const STATE: Record<LibDocState, { label: string; tone: "ok" | "warn" | "err" | "neutral" | "brand" }> = {
  active: { label: "Activ", tone: "ok" },
  expired: { label: "Expirat", tone: "err" },
  scheduled: { label: "Programat", tone: "brand" },
  pending: { label: "În așteptare", tone: "warn" },
  approved: { label: "Aprobat", tone: "ok" },
  rejected: { label: "Respins", tone: "err" },
  superseded: { label: "Înlocuit", tone: "neutral" },
  withdrawn: { label: "Retras", tone: "neutral" },
  empty: { label: "Fără versiuni", tone: "neutral" },
};
const VSTATUS: Record<VersionStatus, { label: string; tone: "ok" | "warn" | "err" | "neutral" | "brand" }> = {
  pending: { label: "În așteptare", tone: "warn" },
  scheduled: { label: "Programată", tone: "brand" },
  approved: { label: "Activă", tone: "ok" },
  rejected: { label: "Respinsă", tone: "err" },
  superseded: { label: "Înlocuită", tone: "neutral" },
  withdrawn: { label: "Retrasă", tone: "neutral" },
};
const ACTION: Record<string, string> = {
  upload: "a încărcat", approve: "a aprobat", activate: "a activat", reject: "a respins", withdraw: "a retras", validity: "a modificat valabilitatea", migrate: "a migrat", move: "a mutat", share: "a modificat spațiile",
};

export default function LibraryPage() {
  const [me, setMe] = useState<LibraryMe | null>(null);
  const [scope, setScope] = useState<Scope | null>(null);
  const [docs, setDocs] = useState<LibDoc[] | null>(null);
  const [counts, setCounts] = useState<LibCounts>({ pending: 0, mine_pending: 0 });
  const [space, setSpace] = useState("");
  const [filter, setFilter] = useState("");
  const [upload, setUpload] = useState<{ doc?: LibDoc } | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const isValidator = !!me?.spaces.some((s) => s.roles?.includes("validator"));
  const uploadSpaces = me?.spaces.filter((s) => s.roles?.includes("uploader")) ?? [];

  useEffect(() => {
    api<LibraryMe>("/api/library/me").then((m) => {
      setMe(m);
      setScope(m.spaces.some((s) => s.roles?.includes("validator")) && m.counts.pending ? "pending" : "all");
    }).catch((e) => toast(e.message, "err"));
  }, []);

  const load = useCallback(() => {
    if (!scope) return;
    api<{ documents: LibDoc[]; counts: LibCounts }>(`/api/library/documents?scope=${scope}${space ? `&space_id=${space}` : ""}`)
      .then((r) => { setDocs(r.documents); setCounts(r.counts); })
      .catch((e) => toast(e.message, "err"));
  }, [scope, space]);
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t); }, [load]);
  const refresh = () => { load(); changed(); };

  const shown = docs?.filter((d) => `${d.title} ${d.latest?.filename ?? ""}`.toLowerCase().includes(filter.toLowerCase())) ?? [];
  const tabs: { key: Scope; label: string; count?: number; icon: typeof Inbox }[] = [
    ...(isValidator ? [{ key: "pending" as Scope, label: "De validat", count: counts.pending, icon: Inbox }] : []),
    { key: "mine", label: "Încărcările mele", count: counts.mine_pending || undefined, icon: UserRound },
    { key: "all", label: "Toate documentele", icon: Library },
  ];

  return (
    <>
      <PageTitle title="Bibliotecă"
        action={uploadSpaces.length > 0 && <Button variant="primary" onClick={() => setUpload({})}><Upload className="size-4" /> Încarcă document</Button>} />

      <Card>
        <div className="flex border-b border-line px-2">
          {tabs.map((t) => (
            <button key={t.key} onClick={() => { setScope(t.key); setDocs(null); }}
              className={cx("-mb-px flex h-11 items-center gap-2 border-b-2 px-3 text-[13.5px] font-medium transition-colors",
                scope === t.key ? "border-brand text-fg" : "border-transparent text-fg-2 hover:text-fg")}>
              {t.label}
              {!!t.count && <span className={cx("rounded-sm px-1.5 text-[11px] leading-[18px] font-semibold tabular-nums", t.key === "pending" ? "bg-warn text-white" : "bg-surface-3 text-fg-2")}>{t.count}</span>}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
          {me && !me.admin && (
            <div className="flex flex-wrap items-center gap-1.5 text-[12.5px] text-fg-3">
              {me.spaces.map((s) => (
                <span key={s.id} className="rounded-sm border border-line bg-surface-2 px-1.5 py-px" title={s.roles?.includes("admin") ? "Administrator" : [s.roles?.includes("uploader") && "Contributor", s.roles?.includes("validator") && "Validator"].filter(Boolean).join(", ")}>
                  {s.name} · <span className="text-fg-2">{s.roles?.includes("admin") ? "Admin" : [s.roles?.includes("uploader") && "C", s.roles?.includes("validator") && "V"].filter(Boolean).join("/")}</span>
                </span>
              ))}
            </div>
          )}
          <div className="flex-1" />
          {me && me.spaces.length > 1 && (
            <div className="w-52">
              <Select value={space} onChange={(e) => setSpace(e.target.value)}>
                <option value="">Toate spațiile</option>
                {me.spaces.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            </div>
          )}
          <div className="relative w-full sm:w-56">
            <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-fg-3" />
            <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Caută…" className="pl-9" />
          </div>
        </div>

        {!docs ? (
          <div className="flex items-center justify-center gap-2 py-14 text-[13px] text-fg-3"><Loader2 className="size-4 animate-spin" /> Se încarcă…</div>
        ) : shown.length === 0 ? (
          scope === "pending"
            ? <Empty icon={<CheckCircle2 className="size-5" />} title="Nimic de validat" />
            : <Empty icon={<FileStack className="size-5" />} title={filter ? "Niciun rezultat" : "Niciun document"}
                action={!filter && uploadSpaces.length > 0 ? <Button variant="primary" onClick={() => setUpload({})}><Upload className="size-4" /> Încarcă document</Button> : undefined} />
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr><th>Document</th><th>Spațiu</th><th>Stare</th><th>Versiune</th><th>Valabil până la</th><th className="num">{scope === "pending" ? "Trimis" : "Modificat"}</th></tr>
              </thead>
              <tbody>
                {shown.map((d) => {
                  const v = scope === "pending" ? d.pending : d.latest;
                  const until = (scope === "pending" ? v : d.current ?? v)?.valid_until;
                  return (
                    <tr key={d.id} onClick={() => setOpen(d.id)} className="cursor-pointer">
                      <td>
                        <div className="max-w-[320px] truncate font-medium">{d.title}</div>
                        <div className="max-w-[320px] truncate text-[12px] text-fg-3">{v?.filename}</div>
                      </td>
                      <td className="text-fg-2">
                        {d.space_name}
                        {d.extra_spaces.length > 0 && <div className="max-w-[200px] truncate text-[12px] text-fg-3" title={d.extra_spaces.map((x) => x.name).join(", ")}>+ {d.extra_spaces.map((x) => x.name).join(", ")}</div>}
                      </td>
                      <td>
                        <div className="flex flex-wrap gap-1">
                          <Badge tone={STATE[d.state].tone}>{STATE[d.state].label}</Badge>
                          {d.pending && d.state !== "pending" && <Badge tone="warn">v{d.pending.number} în așteptare</Badge>}
                        </div>
                      </td>
                      <td className="text-fg-2 tabular-nums">{d.current ? `v${d.current.number}` : "—"}</td>
                      <td className={cx("whitespace-nowrap", d.state === "expired" ? "font-medium text-err" : "text-fg-2")}>{fmtDate(until ?? null) ?? <span className="text-fg-3">nelimitat</span>}</td>
                      <td className="num whitespace-nowrap text-fg-3">
                        {v ? <>{scope === "pending" ? v.uploaded_by_name || v.uploaded_by : ""}{scope === "pending" ? " · " : ""}{fmtTime(v.reviewed_at ?? v.uploaded_at)}</> : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {upload && <UploadDialog spaces={uploadSpaces} doc={upload.doc} onClose={() => setUpload(null)} onDone={() => { setUpload(null); refresh(); }} />}
      {open && <DocDrawer id={open} onClose={() => setOpen(null)} onChanged={refresh}
        validatorSpaces={me?.spaces.filter((s) => s.roles?.includes("validator")) ?? []}
        onNewVersion={(d) => setUpload({ doc: d })} />}
    </>
  );
}

// ---------------------------------------------------------------- încărcare
function UploadDialog({ spaces, doc, onClose, onDone }: { spaces: Space[]; doc?: LibDoc; onClose: () => void; onDone: () => void }) {
  const [space, setSpace] = useState(doc?.space_id ?? spaces[0]?.id ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [from, setFrom] = useState("");
  const [until, setUntil] = useState("");
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  const sp = spaces.find((s) => s.id === space);

  const pick = (f?: File) => {
    if (!f) return;
    if (!ACCEPT.some((x) => f.name.toLowerCase().endsWith(x))) { toast(`${f.name}: format nesuportat`, "err"); return; }
    setFile(f);
    if (!title && !doc) setTitle(f.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " "));
  };

  async function submit() {
    if (!file) return;
    setBusy(true);
    const qs = new URLSearchParams({ space_id: space, filename: file.name, note, ...(doc ? { doc_id: doc.id } : { title }), ...(from && { valid_from: from }), ...(until && { valid_until: until }) });
    try {
      const r = await fetch(`${API_BASE}/api/library/upload?${qs}`, { method: "POST", body: file, headers: { Authorization: `Bearer ${getToken()}` } });
      const j = await r.json();
      if (!r.ok) throw new Error(j.detail);
      toast(j.status === "pending"
        ? <><b>{file.name}</b> a fost trimis spre validare. Va fi folosit în răspunsuri după aprobare.</>
        : <><b>{file.name}</b> a fost publicat (spațiul nu cere validare).</>);
      onDone();
    } catch (e) { toast((e as Error).message, "err"); }
    setBusy(false);
  }

  return (
    <Modal title={doc ? "Versiune nouă" : "Încărcare document"} subtitle={doc ? `${doc.title} · versiunea curentă v${doc.current?.number ?? "—"}` : undefined} onClose={onClose}
      footer={<>
        <Button size="sm" variant="ghost" onClick={onClose}>Renunță</Button>
        <Button size="sm" variant="primary" loading={busy} disabled={!file || !space || (!doc && !title.trim())} onClick={submit}>
          {sp?.require_approval === false ? "Publică" : "Trimite spre validare"}
        </Button>
      </>}>
      <div
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); pick(e.dataTransfer.files[0]); }}
        onClick={() => ref.current?.click()}
        className={cx("flex cursor-pointer items-center gap-3 rounded-md border border-dashed px-4 py-4 transition-colors",
          over ? "border-brand bg-brand-soft" : "border-line-strong hover:border-brand/60")}>
        <CloudUpload className="size-5 shrink-0 text-fg-3" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13.5px] font-medium">{file ? file.name : "Selectați fișierul"}</div>
          <div className="text-[12px] text-fg-3">{file ? fmtBytes(file.size) : "PDF, DOCX, XLSX, TXT, RTF, MD, CSV, JSON, HTML"}</div>
        </div>
        <input ref={ref} type="file" hidden accept={ACCEPT.join(",")} onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
      </div>
      {!doc && (
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Spațiu">
            <Select value={space} onChange={(e) => setSpace(e.target.value)}>
              {spaces.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          </Field>
          <Field label="Titlu"><Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="ex. Tarife carduri persoane fizice" /></Field>
        </div>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Valabil de la" hint="Gol = imediat după aprobare."><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="Valabil până la" hint="După această dată documentul nu mai este folosit."><Input type="date" value={until} min={from || undefined} onChange={(e) => setUntil(e.target.value)} /></Field>
      </div>
      <Field label="Notă pentru validator">
        <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Opțional" />
      </Field>
    </Modal>
  );
}

// ---------------------------------------------------------------- detaliu
function DocDrawer({ id, onClose, onChanged, onNewVersion, validatorSpaces }: {
  id: string; onClose: () => void; onChanged: () => void; onNewVersion: (d: LibDoc) => void; validatorSpaces: Space[];
}) {
  const [d, setD] = useState<LibDocDetail | null>(null);
  const [me, setMe] = useState<{ username: string; local: boolean }>({ username: "", local: false });
  const load = useCallback(() => api<LibDocDetail>(`/api/library/documents/${id}`).then(setD).catch((e) => { toast(e.message, "err"); onClose(); }), [id, onClose]);
  useEffect(() => { load(); api<{ user: { username: string; source: string } | null }>("/api/auth/session").then((s) => setMe({ username: s.user?.username ?? "", local: s.user?.source === "local" })).catch(() => {}); }, [load]);
  const done = () => { load(); onChanged(); };
  const withdrawScheduled = async (v: LibVersion) => {
    if (!confirm(`Retragi versiunea programată v${v.number}? Versiunea activă rămâne în folosință.`)) return;
    try { await api(`/api/library/versions/${v.id}/withdraw`, { method: "POST", json: { comment: "" } }); toast(`v${v.number} retrasă`); done(); }
    catch (e) { toast((e as Error).message, "err"); }
  };

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/35" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="flex h-full w-full max-w-[560px] flex-col border-l border-line bg-surface shadow-pop">
        <div className="flex items-start gap-3 border-b border-line px-5 py-3.5">
          <div className="min-w-0 flex-1">
            <h3 className="truncate font-semibold">{d?.title ?? "…"}</h3>
            {d && <div className="mt-0.5 flex items-center gap-2 text-[12.5px] text-fg-3">{d.space_name} <Badge tone={STATE[d.state].tone}>{STATE[d.state].label}</Badge></div>}
          </div>
          <button onClick={onClose} aria-label="Închide" className="-mr-1 grid size-8 place-items-center rounded-md text-fg-3 hover:bg-surface-2 hover:text-fg"><X className="size-4" /></button>
        </div>
        {!d ? (
          <div className="flex flex-1 items-center justify-center text-fg-3"><Loader2 className="size-5 animate-spin" /></div>
        ) : (
          <div className="flex-1 space-y-5 overflow-y-auto p-5">
            {d.can_validate && validatorSpaces.length > 1
              ? <SpacesBox d={d} spaces={validatorSpaces} onDone={done} />
              : d.extra_spaces.length > 0 && <p className="text-[13px] text-fg-2">Vizibil și în: {d.extra_spaces.map((x) => x.name).join(", ")}</p>}
            {d.pending && <PendingBox v={d.pending} canValidate={d.can_validate} mine={d.pending.uploaded_by === me.username} selfApprove={me.local} onDone={done} />}
            {d.current && <CurrentBox d={d} onDone={done} />}
            {d.can_upload && d.current && !d.pending && (
              <Button className="w-full" onClick={() => { onNewVersion(d); onClose(); }}><Upload className="size-4" /> Versiune nouă</Button>
            )}
            <section>
              <h4 className="mb-2 text-[11.5px] font-semibold tracking-wider text-fg-3 uppercase">Versiuni</h4>
              <div className="divide-y divide-line rounded-md border border-line">
                {d.all_versions.map((v) => (
                  <div key={v.id} className="flex items-center gap-3 px-3 py-2.5 text-[13px]">
                    <span className="w-7 font-semibold tabular-nums">v{v.number}</span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate">{v.filename}</div>
                      <div className="truncate text-[11.5px] text-fg-3">{v.uploaded_by_name || v.uploaded_by} · {fmtTime(v.uploaded_at)} · {fmtBytes(v.size)}</div>
                      {v.review_comment && v.status !== "approved" && <div className="mt-0.5 text-[11.5px] text-fg-2">„{v.review_comment}” — {v.reviewed_by_name}</div>}
                    </div>
                    <Badge tone={VSTATUS[v.status].tone}>{VSTATUS[v.status].label}{v.status === "scheduled" && ` · din ${fmtDate(v.valid_from)}`}</Badge>
                    {v.status === "scheduled" && d.can_validate && <Button size="sm" variant="ghost" title="Retrage versiunea programată" onClick={() => withdrawScheduled(v)}><Undo2 className="size-3.5" /></Button>}
                    <a href={versionUrl(v.id)} target="_blank" rel="noreferrer" title="Deschide" className="grid size-7 place-items-center rounded-md text-fg-3 hover:bg-surface-2 hover:text-fg"><Eye className="size-3.5" /></a>
                  </div>
                ))}
              </div>
            </section>
            <section>
              <h4 className="mb-2 text-[11.5px] font-semibold tracking-wider text-fg-3 uppercase">Jurnal de audit</h4>
              <ol className="space-y-2.5 border-l border-line pl-4">
                {d.events.map((e) => {
                  const num = d.all_versions.find((v) => v.id === e.version_id)?.number;
                  return (
                    <li key={e.id} className="relative text-[12.5px]">
                      <span className={cx("absolute top-1.5 -left-[20.5px] size-2 rounded-full",
                        e.action === "approve" ? "bg-ok" : e.action === "reject" ? "bg-err" : e.action === "upload" ? "bg-brand" : "bg-fg-3")} />
                      <span className="font-medium">{e.user_name || e.user}</span> {ACTION[e.action] ?? e.action}{num ? ` v${num}` : ""}
                      <span className="text-fg-3"> · {fmtTime(e.ts)}</span>
                      {e.detail && <div className="text-fg-3">{e.detail}</div>}
                    </li>
                  );
                })}
              </ol>
            </section>
          </div>
        )}
      </aside>
    </div>
  );
}

/** Spațiul proprietar (validare, versiuni) + spațiile suplimentare în care documentul e doar vizibil. */
function SpacesBox({ d, spaces, onDone }: { d: LibDocDetail; spaces: Space[]; onDone: () => void }) {
  const [target, setTarget] = useState(d.space_id);
  const savedExtra = d.extra_spaces.map((x) => x.id).sort().join(",");
  const [extra, setExtra] = useState<string[]>(d.extra_spaces.map((x) => x.id));
  const [busy, setBusy] = useState("");
  const others = spaces.filter((s) => s.id !== d.space_id);
  const dirty = [...extra].sort().join(",") !== savedExtra;
  const call = async (kind: "move" | "share") => {
    if (kind === "move") {
      const name = spaces.find((s) => s.id === target)?.name;
      if (!confirm(`Muți „${d.title}” în spațiul „${name}”? Validarea și versiunile vor fi gestionate de validatorii acelui spațiu.`)) return;
    }
    setBusy(kind);
    try {
      if (kind === "move") await api(`/api/library/documents/${d.id}/space`, { method: "PUT", json: { space_id: target } });
      else await api(`/api/library/documents/${d.id}/shared`, { method: "PUT", json: { space_ids: extra } });
      toast(kind === "move" ? "Spațiul proprietar a fost schimbat" : "Spațiile au fost actualizate");
      onDone();
    } catch (e) { toast((e as Error).message, "err"); }
    setBusy("");
  };
  return (
    <section className="rounded-md border border-line">
      <div className="space-y-4 p-4">
        <Field label="Spațiu proprietar" hint="Validatorii acestui spațiu aprobă versiunile și setează valabilitatea.">
          <div className="flex gap-2">
            <Select value={target} onChange={(e) => setTarget(e.target.value)}>
              {spaces.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
            <Button disabled={target === d.space_id} loading={busy === "move"} onClick={() => call("move")}>Mută</Button>
          </div>
        </Field>
        <Field label="Vizibil și în" hint="Cititorii acestor spații primesc răspunsuri din document. Fără reindexare.">
          <div className="divide-y divide-line rounded-md border border-line">
            {others.length === 0 && <div className="px-3 py-2 text-[13px] text-fg-3">Niciun alt spațiu</div>}
            {others.map((s) => {
              const on = extra.includes(s.id);
              return (
                <label key={s.id} className="flex h-9 cursor-pointer items-center gap-2.5 px-3 text-[13px] hover:bg-surface-2">
                  <input type="checkbox" checked={on} onChange={() => setExtra(on ? extra.filter((x) => x !== s.id) : [...extra, s.id])} className="size-4 accent-[var(--brand)]" />
                  {s.name}
                </label>
              );
            })}
          </div>
        </Field>
      </div>
      <div className="flex justify-end border-t border-line px-4 py-2.5">
        <Button size="sm" variant="primary" disabled={!dirty} loading={busy === "share"} onClick={() => call("share")}>Salvează spațiile</Button>
      </div>
    </section>
  );
}

function PendingBox({ v, canValidate, mine, selfApprove, onDone }: { v: LibVersion; canValidate: boolean; mine: boolean; selfApprove: boolean; onDone: () => void }) {
  const [comment, setComment] = useState("");
  const [from, setFrom] = useState(v.valid_from ?? "");
  const [until, setUntil] = useState(v.valid_until ?? "");
  const [busy, setBusy] = useState("");
  const act = async (kind: "approve" | "reject" | "withdraw") => {
    if (kind === "reject" && !comment.trim()) { toast("Scrie motivul respingerii, ca autorul să poată corecta documentul", "err"); return; }
    setBusy(kind);
    try {
      const r = await api<LibVersion>(`/api/library/versions/${v.id}/${kind}`, { method: "POST", json: { comment, valid_from: from || null, valid_until: until || null } });
      toast(r.status === "scheduled" ? `v${v.number} aprobată — înlocuiește versiunea activă din ${fmtDate(r.valid_from)}` : kind === "approve" ? `v${v.number} aprobată — se indexează și va fi folosită în răspunsuri` : kind === "reject" ? `v${v.number} respinsă` : `v${v.number} retrasă`);
      onDone();
    } catch (e) { toast((e as Error).message, "err"); }
    setBusy("");
  };
  return (
    <section className="rounded-md border border-line">
      <div className="flex items-center gap-2 border-b border-line bg-warn/10 px-4 py-2.5">
        <span className="flex-1 text-[13.5px] font-semibold">Versiunea {v.number} · în așteptare</span>
        <a href={versionUrl(v.id)} target="_blank" rel="noreferrer" title="Deschide" className="grid size-8 place-items-center rounded-md text-fg-2 hover:bg-surface-2"><Eye className="size-4" /></a>
        <a href={versionUrl(v.id, true)} title="Descarcă" className="grid size-8 place-items-center rounded-md text-fg-2 hover:bg-surface-2"><Download className="size-4" /></a>
      </div>
      <dl className="grid grid-cols-[110px_1fr] gap-x-3 gap-y-1.5 px-4 py-3 text-[13px]">
        <dt className="text-fg-3">Fișier</dt><dd className="truncate">{v.filename}</dd>
        <dt className="text-fg-3">Trimis de</dt><dd>{v.uploaded_by_name || v.uploaded_by} · {fmtTime(v.uploaded_at)}</dd>
        {v.note && <><dt className="text-fg-3">Notă</dt><dd className="text-fg-2">{v.note}</dd></>}
      </dl>
      {canValidate && (!mine || selfApprove) && (
        <div className="space-y-3 border-t border-line px-4 py-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Valabil de la"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
            <Field label="Valabil până la"><Input type="date" value={until} min={from || undefined} onChange={(e) => setUntil(e.target.value)} /></Field>
          </div>
          <Field label="Comentariu" hint="Obligatoriu la respingere."><Textarea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Button variant="primary" loading={busy === "approve"} disabled={!!busy} onClick={() => act("approve")}>Aprobă</Button>
            <Button variant="danger" loading={busy === "reject"} disabled={!!busy} onClick={() => act("reject")}>Respinge</Button>
          </div>
        </div>
      )}
      {canValidate && mine && !selfApprove && (
        <p className="flex items-center gap-1.5 border-t border-line px-4 py-3 text-[13px] text-fg-2">Necesită aprobarea altui validator <Hint text="Principiul celor 4 ochi: nimeni nu își aprobă propriul document." /></p>
      )}
      {mine && (
        <div className="border-t border-line px-4 py-2.5"><Button size="sm" variant="ghost" loading={busy === "withdraw"} onClick={() => act("withdraw")}><Undo2 className="size-3.5" /> Retrage</Button></div>
      )}
    </section>
  );
}

function CurrentBox({ d, onDone }: { d: LibDocDetail; onDone: () => void }) {
  const v = d.current!;
  const [from, setFrom] = useState(v.valid_from ?? "");
  const [until, setUntil] = useState(v.valid_until ?? "");
  const [busy, setBusy] = useState("");
  const dirty = from !== (v.valid_from ?? "") || until !== (v.valid_until ?? "");
  const save = async () => {
    setBusy("save");
    try {
      await api(`/api/library/documents/${d.id}/validity`, { method: "PUT", json: { valid_from: from || null, valid_until: until || null } });
      toast("Valabilitatea a fost actualizată — se aplică imediat");
      onDone();
    } catch (e) { toast((e as Error).message, "err"); }
    setBusy("");
  };
  const withdraw = async () => {
    if (!confirm(`Retragi „${d.title}”? Nu va mai fi folosit în răspunsuri (rămâne în istoric).`)) return;
    setBusy("withdraw");
    try {
      await api(`/api/library/versions/${v.id}/withdraw`, { method: "POST", json: { comment: "" } });
      toast(`„${d.title}” a fost retras`);
      onDone();
    } catch (e) { toast((e as Error).message, "err"); }
    setBusy("");
  };
  return (
    <section className="rounded-md border border-line">
      <div className={cx("flex items-center gap-2 border-b border-line px-4 py-2.5", d.state === "active" ? "bg-ok/10" : d.state === "expired" ? "bg-err/10" : "bg-surface-2")}>
        <span className="flex-1 text-[13.5px] font-semibold">Versiunea {v.number} · {STATE[d.state].label.toLowerCase()}</span>
        <a href={versionUrl(v.id)} target="_blank" rel="noreferrer" title="Deschide" className="grid size-8 place-items-center rounded-md text-fg-2 hover:bg-surface-2"><Eye className="size-4" /></a>
      </div>
      <dl className="grid grid-cols-[110px_1fr] gap-x-3 gap-y-1.5 px-4 py-3 text-[13px]">
        <dt className="text-fg-3">Aprobată de</dt><dd>{v.reviewed_by_name || v.reviewed_by || "—"}{v.reviewed_at ? ` · ${fmtTime(v.reviewed_at)}` : ""}</dd>
        {!d.can_validate && <><dt className="text-fg-3">Valabilitate</dt><dd>{v.valid_from ? `${fmtDate(v.valid_from)} – ` : ""}{v.valid_until ? fmtDate(v.valid_until) : "nelimitat"}</dd></>}
      </dl>
      {d.can_validate && (
        <div className="space-y-3 border-t border-line px-4 py-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Valabil de la"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
            <Field label="Valabil până la"><Input type="date" value={until} min={from || undefined} onChange={(e) => setUntil(e.target.value)} /></Field>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="primary" disabled={!dirty || !!busy} loading={busy === "save"} onClick={save}>Salvează</Button>
            {until && <Button size="sm" variant="ghost" onClick={() => setUntil("")}>Fără termen</Button>}
            <div className="flex-1" />
            <Button size="sm" variant="danger" loading={busy === "withdraw"} disabled={!!busy} onClick={withdraw}>Retrage</Button>
          </div>
        </div>
      )}
    </section>
  );
}
