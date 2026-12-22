"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Cloud, CloudUpload, FileSearch, FileStack, Globe2, Loader2, LockKeyhole, RefreshCw, Search, Trash2, X } from "lucide-react";
import { API_BASE, api, fmtBytes, fmtTime, getToken, type DocInfo, type GroupRef, type Source } from "@/lib/api";
import { GroupPicker } from "@/components/admin/GroupPicker";
import { PageTitle } from "@/components/admin/AdminShell";
import { Badge, Button, Card, CardHeader, Empty, Input, cx, toast } from "@/components/ui";

const ACCEPT = [".pdf", ".docx", ".xlsx", ".txt", ".md", ".csv", ".json", ".html"];
const TYPE_COLOR: Record<string, string> = { pdf: "bg-[#e5484d]", docx: "bg-[#2b579a]", xlsx: "bg-[#217346]", txt: "bg-slate-500", md: "bg-violet-600", csv: "bg-emerald-600", json: "bg-amber-600", html: "bg-orange-600" };

export default function DocumentsPage() {
  const [docs, setDocs] = useState<DocInfo[] | null>(null);
  const [chunks, setChunks] = useState(0);
  const [filter, setFilter] = useState("");
  const [aclDoc, setAclDoc] = useState<DocInfo | null>(null);
  const [over, setOver] = useState(false);
  const [uploading, setUploading] = useState<string[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(() =>
    api<{ documents: DocInfo[]; chunks: number }>("/api/admin/documents")
      .then((r) => { setDocs(r.documents); setChunks(r.chunks); })
      .catch((e) => toast(e.message, "err")), []);

  const busy = docs?.some((d) => d.state === "queued" || d.state === "indexing");
  useEffect(() => { load(); const t = setInterval(load, busy ? 1500 : 6000); return () => clearInterval(t); }, [load, busy]);

  async function upload(files: File[]) {
    for (const f of files) {
      if (!ACCEPT.some((ext) => f.name.toLowerCase().endsWith(ext))) { toast(`${f.name}: format nesuportat`, "err"); continue; }
      setUploading((u) => [...u, f.name]);
      try {
        const r = await fetch(`${API_BASE}/api/admin/documents?name=${encodeURIComponent(f.name)}`, {
          method: "POST", body: f, headers: { Authorization: `Bearer ${getToken()}` },
        });
        if (!r.ok) throw new Error((await r.json()).detail);
        toast(<><b>{f.name}</b> încărcat · indexarea a pornit</>);
      } catch (e) { toast(`${f.name}: ${(e as Error).message}`, "err"); }
      setUploading((u) => u.filter((n) => n !== f.name));
      load();
    }
  }

  async function remove(name: string) {
    if (!confirm(`Elimini „${name}” din baza de cunoștințe? Fișierul va fi șters.`)) return;
    await api(`/api/admin/documents/${encodeURIComponent(name)}`, { method: "DELETE" });
    toast(`„${name}” eliminat`);
    load();
  }
  async function reindex(name?: string) {
    if (!name && !confirm("Reconstruiești indexul complet? Căutarea va fi incompletă până la finalizare.")) return;
    await api(name ? `/api/admin/documents/${encodeURIComponent(name)}/reindex` : "/api/admin/reindex", { method: "POST" });
    toast(name ? `Reindexare „${name}” pornită` : "Reindexarea completă a pornit");
    setTimeout(load, 400);
  }

  const [origin, setOrigin] = useState<string>("all");
  const origins = [...new Set(docs?.map((d) => d.origin_name) ?? [])];
  const shown = docs?.filter((d) => (origin === "all" || d.origin_name === origin) && `${d.display} ${d.path}`.toLowerCase().includes(filter.toLowerCase())) ?? [];

  return (
    <>
      <PageTitle title="Documente" desc="Gestionează baza de cunoștințe: încarcă, reindexează și testează calitatea căutării."
        action={<Button onClick={() => reindex()} disabled={busy}><RefreshCw className={cx("size-4", busy && "animate-spin")} /> Reindexează tot</Button>} />

      <div
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); upload([...e.dataTransfer.files]); }}
        onClick={() => fileRef.current?.click()}
        className={cx("flex cursor-pointer items-center gap-4 rounded-xl border-2 border-dashed px-6 py-6 transition",
          over ? "border-brand bg-brand-soft" : "border-line-strong bg-surface hover:border-brand/60 hover:bg-brand-soft/40")}>
        <div className="grid size-12 place-items-center rounded-xl bg-brand-soft text-brand">
          {uploading.length ? <Loader2 className="size-6 animate-spin" /> : <CloudUpload className="size-6" />}
        </div>
        <div className="flex-1">
          <div className="font-semibold">{uploading.length ? `Se încarcă ${uploading[0]}…` : "Trage fișierele aici sau click pentru a selecta"}</div>
          <div className="mt-0.5 text-[13px] text-fg-3">PDF (inclusiv scanate, cu OCR), Word, Excel, TXT, MD, CSV, JSON, HTML · pentru S3, foldere de rețea și SharePoint vezi „Surse de date”</div>
        </div>
        <Button variant="primary" onClick={(e) => { e.stopPropagation(); fileRef.current?.click(); }}>Selectează fișiere</Button>
        <input ref={fileRef} type="file" multiple hidden accept={ACCEPT.join(",")} onChange={(e) => { upload([...(e.target.files ?? [])]); e.target.value = ""; }} />
      </div>

      <Card className="mt-4">
        <CardHeader icon={<FileStack className="size-4" />} title="Bază de cunoștințe"
          desc={docs ? `${docs.length} documente · ${chunks.toLocaleString("ro")} fragmente indexate · ${fmtBytes(docs.reduce((a, d) => a + d.size, 0))}` : "Se încarcă…"}
          action={<div className="relative w-60"><Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-fg-3" />
            <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filtrează…" className="pl-9" /></div>} />
        {origins.length > 1 && (
          <div className="flex flex-wrap gap-1.5 border-b border-glass-line px-5 py-2.5">
            {["all", ...origins].map((o) => (
              <button key={o} onClick={() => setOrigin(o)}
                className={cx("flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[12.5px] font-medium transition", origin === o ? "bg-brand-soft text-brand-fg" : "text-fg-2 hover:bg-surface-2/70")}>
                {o === "all" ? "Toate" : <>{o === "Încărcat manual" ? <CloudUpload className="size-3.5" /> : <Cloud className="size-3.5" />}{o}</>}
                <span className="text-fg-3 tabular-nums">{o === "all" ? docs?.length : docs?.filter((d) => d.origin_name === o).length}</span>
              </button>
            ))}
          </div>
        )}
        {docs && shown.length === 0 ? (
          <Empty icon={<FileStack className="size-5" />} title={filter ? "Niciun rezultat" : "Niciun document"} desc={filter ? undefined : "Încarcă primele documente pentru a construi baza de cunoștințe."} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="border-b border-line text-left text-xs text-fg-3">
                  <th className="px-5 py-2.5 font-medium">Document</th>
                  <th className="px-3 py-2.5 font-medium">Stare</th>
                  <th className="px-3 py-2.5 text-right font-medium">Pagini</th>
                  <th className="px-3 py-2.5 text-right font-medium">Fragmente</th>
                  <th className="px-3 py-2.5 text-right font-medium">Dimensiune</th>
                  <th className="px-3 py-2.5 font-medium">Acces</th>
                  <th className="px-3 py-2.5 font-medium">Modificat</th>
                  <th className="px-5 py-2.5 text-right font-medium">Acțiuni</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((d) => (
                  <tr key={d.name} className="border-b border-line last:border-0 hover:bg-surface-2/50">
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-3">
                        <div className={cx("grid h-9 w-8 shrink-0 place-items-center rounded-[5px] text-[9px] font-bold tracking-wide text-white", TYPE_COLOR[d.type] ?? "bg-slate-500")}>{d.type.toUpperCase()}</div>
                        <div className="min-w-0">
                          <div className="max-w-[340px] truncate font-medium" title={d.path}>{d.display}</div>
                          {d.origin !== "local" && <div className="flex max-w-[340px] items-center gap-1 truncate text-[11.5px] text-fg-3" title={d.path}><Cloud className="size-3 shrink-0 text-orange-500" />{d.origin_name} · {d.path}</div>}
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-3"><DocState d={d} /></td>
                    <td className="px-3 py-3 text-right text-fg-2 tabular-nums">{d.pages || "—"}</td>
                    <td className="px-3 py-3 text-right text-fg-2 tabular-nums">{d.chunks}</td>
                    <td className="px-3 py-3 text-right text-fg-2 tabular-nums">{fmtBytes(d.size)}</td>
                    <td className="px-3 py-3">
                      <button onClick={() => setAclDoc(d)} title="Modifică accesul"
                        className="flex max-w-[220px] flex-wrap items-center gap-1 rounded-lg px-1.5 py-1 text-left transition hover:bg-surface-2/70">
                        {d.access?.length
                          ? <><LockKeyhole className="size-3.5 text-warn" />{d.access.map((g) => <span key={g.dn} className="rounded-md bg-warn/10 px-1.5 py-0.5 text-[11.5px] font-medium text-warn">{g.name}</span>)}</>
                          : <span className="flex items-center gap-1 text-[12px] text-fg-3"><Globe2 className="size-3.5" /> Toți utilizatorii</span>}
                      </button>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap text-fg-3">{fmtTime(d.modified)}</td>
                    <td className="px-5 py-3">
                      <div className="flex justify-end gap-1">
                        <Button size="sm" variant="ghost" title="Reindexează" onClick={() => reindex(d.name)} disabled={d.state === "indexing" || d.state === "queued"}><RefreshCw className="size-3.5" /></Button>
                        {d.origin === "local" && <Button size="sm" variant="ghost" title="Elimină" onClick={() => remove(d.name)} className="hover:text-err"><Trash2 className="size-3.5" /></Button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <SearchTester />
      {aclDoc && <AccessDialog doc={aclDoc} onClose={() => setAclDoc(null)} onSaved={() => { setAclDoc(null); load(); }} />}
    </>
  );
}

function DocState({ d }: { d: DocInfo }) {
  if (d.state === "ready") return <Badge tone="ok"><CheckCircle2 className="size-3" /> Indexat</Badge>;
  if (d.state === "error") return <span title={d.error}><Badge tone="err"><AlertCircle className="size-3" /> Eroare</Badge></span>;
  if (d.state === "queued") return <Badge tone="neutral"><Loader2 className="size-3 animate-spin" /> În coadă</Badge>;
  if (d.state === "pending") return <Badge tone="warn">Neindexat</Badge>;
  return (
    <div className="flex w-32 items-center gap-2">
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-3"><div className="h-full rounded-full bg-brand transition-all" style={{ width: `${Math.round(d.progress * 100)}%` }} /></div>
      <span className="text-[11px] text-fg-2 tabular-nums">{Math.round(d.progress * 100)}%</span>
    </div>
  );
}

function SearchTester() {
  const [q, setQ] = useState("");
  const [res, setRes] = useState<{ hits: Source[]; ms: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const run = async () => {
    if (!q.trim()) return;
    setLoading(true);
    try { setRes(await api(`/api/admin/search?q=${encodeURIComponent(q)}`)); } catch (e) { toast((e as Error).message, "err"); }
    setLoading(false);
  };
  return (
    <Card className="mt-4">
      <CardHeader icon={<FileSearch className="size-4" />} title="Testează căutarea" desc="Vezi exact ce fragmente primește modelul pentru o întrebare (fără generare)." />
      <div className="p-5">
        <div className="flex gap-2">
          <Input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && run()} placeholder="ex. Cât costă emiterea unui card?" />
          <Button variant="primary" onClick={run} loading={loading}>Caută</Button>
        </div>
        {res && (
          <div className="mt-4 space-y-2.5">
            <p className="text-xs text-fg-3">{res.hits.length} fragmente în {res.ms} ms</p>
            {res.hits.map((h, i) => (
              <div key={i} className="rounded-lg border border-line">
                <div className="flex items-center gap-2 border-b border-line bg-surface-2 px-3 py-2 text-xs">
                  <span className="grid size-5 place-items-center rounded-md bg-brand-soft text-[10.5px] font-bold text-brand-fg">{i + 1}</span>
                  <span className="flex-1 truncate font-medium">{h.source}{h.page ? ` · pag. ${h.page}` : ""}</span>
                  <Badge tone={h.score >= 0.6 ? "ok" : h.score >= 0.4 ? "warn" : "neutral"}>{Math.round(h.score * 100)}% relevanță</Badge>
                </div>
                <p className="line-clamp-4 px-3 py-2.5 text-[12.5px] leading-relaxed whitespace-pre-wrap text-fg-2">{h.text}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </Card>
  );
}

/** Cine vede documentul: toți utilizatorii sau doar anumite grupe. */
function AccessDialog({ doc, onClose, onSaved }: { doc: DocInfo; onClose: () => void; onSaved: () => void }) {
  const [groups, setGroups] = useState<GroupRef[]>(doc.access ?? []);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try {
      await api(`/api/admin/documents/${encodeURIComponent(doc.name)}/access`, { method: "PUT", json: { groups } });
      toast(groups.length ? <>„{doc.display}” e vizibil doar pentru {groups.map((g) => g.name).join(", ")}</> : <>„{doc.display}” e vizibil pentru toți utilizatorii</>);
      onSaved();
    } catch (e) { toast((e as Error).message, "err"); }
    setSaving(false);
  };
  return (
    <div className="fixed inset-0 z-40 grid place-items-center bg-black/30 p-4 backdrop-blur-sm animate-fade-up" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="glass-strong w-full max-w-lg rounded-2xl shadow-pop">
        <div className="flex items-start gap-3 border-b border-glass-line px-5 py-4">
          <div className="grid size-9 place-items-center rounded-lg bg-gradient-to-br from-brand/15 to-violet-500/15 text-brand"><LockKeyhole className="size-4" /></div>
          <div className="min-w-0 flex-1"><h3 className="font-semibold">Acces la document</h3><p className="truncate text-[12.5px] text-fg-3" title={doc.path}>{doc.display}</p></div>
          <button onClick={onClose} className="grid size-8 place-items-center rounded-lg text-fg-2 hover:bg-surface-2"><X className="size-4" /></button>
        </div>
        <div className="space-y-3 p-5">
          <p className="text-[13px] text-fg-2">Alege grupele care pot vedea acest document. Ceilalți utilizatori nu vor primi fragmente din el în răspunsuri și nu îl pot deschide. Administratorii văd tot.</p>
          <GroupPicker value={groups} onChange={setGroups} empty="Nicio grupă = vizibil pentru toți utilizatorii." />
        </div>
        <div className="flex justify-end gap-2 border-t border-glass-line px-5 py-3">
          <Button size="sm" variant="ghost" onClick={onClose}>Renunță</Button>
          <Button size="sm" variant="primary" loading={saving} onClick={save}>Salvează accesul</Button>
        </div>
      </div>
    </div>
  );
}
