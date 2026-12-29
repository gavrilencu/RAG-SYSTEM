"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { FileStack, Library, LockKeyhole, RefreshCw, Search, Trash2 } from "lucide-react";
import { api, docName, fmtBytes, fmtTime, type DocInfo, type GroupRef, type Source } from "@/lib/api";
import { GroupPicker } from "@/components/admin/GroupPicker";
import { PageTitle } from "@/components/admin/AdminShell";
import { Badge, Button, Card, CardHeader, Empty, Field, Input, Modal, Select, Stat, cx, toast } from "@/components/ui";

const TYPE_COLOR: Record<string, string> = { pdf: "bg-[#e5484d]", docx: "bg-[#2b579a]", xlsx: "bg-[#217346]", txt: "bg-slate-500", md: "bg-violet-600", csv: "bg-emerald-600", json: "bg-amber-600", html: "bg-orange-600" };

export default function DocumentsPage() {
  const [docs, setDocs] = useState<DocInfo[] | null>(null);
  const [chunks, setChunks] = useState(0);
  const [filter, setFilter] = useState("");
  const [aclDoc, setAclDoc] = useState<DocInfo | null>(null);

  const load = useCallback(() =>
    api<{ documents: DocInfo[]; chunks: number }>("/api/admin/documents")
      .then((r) => { setDocs(r.documents); setChunks(r.chunks); })
      .catch((e) => toast(e.message, "err")), []);

  const busy = docs?.some((d) => d.state === "queued" || d.state === "indexing");
  useEffect(() => { load(); const t = setInterval(load, busy ? 1500 : 6000); return () => clearInterval(t); }, [load, busy]);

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
      <PageTitle title="Index documente"
        action={<>
          <Link href="/admin/library"><Button><Library className="size-4" /> Bibliotecă</Button></Link>
          <Button onClick={() => reindex()} disabled={busy}><RefreshCw className={cx("size-4", busy && "animate-spin")} /> Reindexează tot</Button>
        </>} />

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Documente" value={docs?.length ?? "—"} />
        <Stat label="Fragmente" value={chunks.toLocaleString("ro")} />
        <Stat label="Dimensiune" value={docs ? fmtBytes(docs.reduce((a, d) => a + d.size, 0)) : "—"} />
        <Stat label="Erori indexare" value={docs?.filter((d) => d.state === "error").length ?? "—"} tone={docs?.some((d) => d.state === "error") ? "err" : "ok"} />
      </div>

      <Card className="mt-4">
        <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
          {origins.length > 1 && (
            <div className="w-56">
              <Select value={origin} onChange={(e) => setOrigin(e.target.value)}>
                <option value="all">Toate sursele ({docs?.length})</option>
                {origins.map((o) => <option key={o} value={o}>{o} ({docs?.filter((d) => d.origin_name === o).length})</option>)}
              </Select>
            </div>
          )}
          <div className="flex-1" />
          <div className="relative w-full sm:w-64"><Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-fg-3" />
            <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Caută…" className="pl-9" /></div>
        </div>
        {docs && shown.length === 0 ? (
          <Empty icon={<FileStack className="size-5" />} title={filter ? "Niciun rezultat" : "Niciun document"} />
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr><th>Document</th><th>Sursă</th><th>Stare</th><th className="num">Pagini</th><th className="num">Fragmente</th><th className="num">Dimensiune</th><th className="num">Modificat</th><th className="num">Acțiuni</th></tr>
              </thead>
              <tbody>
                {shown.map((d) => (
                  <tr key={d.name}>
                    <td>
                      <div className="flex items-center gap-3">
                        <div className={cx("grid size-8 shrink-0 place-items-center rounded-sm text-[9px] font-bold tracking-wide text-white", TYPE_COLOR[d.type] ?? "bg-slate-500")}>{d.type.toUpperCase()}</div>
                        <div className="min-w-0">
                          <div className="max-w-[320px] truncate font-medium" title={d.path}>{d.display}</div>
                          {d.origin !== "local" && <div className="max-w-[320px] truncate text-[12px] text-fg-3" title={d.path}>{d.path}</div>}
                        </div>
                      </div>
                    </td>
                    <td className="whitespace-nowrap">
                      {d.origin !== "library" ? (
                        <button onClick={() => setAclDoc(d)} title="Acces" className="flex items-center gap-1.5 text-fg-2 hover:text-brand">
                          {d.access?.length ? <><LockKeyhole className="size-3.5 text-warn" />{d.access.map((g) => g.name).join(", ")}</> : d.origin === "local" ? "Toți utilizatorii" : <>{d.origin_name}{d.space && <span className="text-fg-3"> · {d.space}</span>}</>}
                        </button>
                      ) : <span className="text-fg-2">{d.origin_name}</span>}
                    </td>
                    <td><DocState d={d} /></td>
                    <td className="num text-fg-2">{d.pages || "—"}</td>
                    <td className="num text-fg-2">{d.chunks}</td>
                    <td className="num text-fg-2">{fmtBytes(d.size)}</td>
                    <td className="num whitespace-nowrap text-fg-3">{fmtTime(d.modified)}</td>
                    <td>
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
  if (d.state === "ready") return <Badge tone="ok">Indexat</Badge>;
  if (d.state === "error") return <span title={d.error}><Badge tone="err">Eroare</Badge></span>;
  if (d.state === "queued") return <Badge>În coadă</Badge>;
  if (d.state === "pending") return <Badge tone="warn">Neindexat</Badge>;
  return (
    <div className="flex w-32 items-center gap-2">
      <div className="h-1.5 flex-1 overflow-hidden rounded-sm bg-surface-3"><div className="h-full bg-brand" style={{ width: `${Math.round(d.progress * 100)}%` }} /></div>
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
      <CardHeader title="Test căutare" hint="Fragmentele pe care le primește modelul pentru o întrebare, fără generare." />
      <div className="p-4">
        <div className="flex gap-2">
          <Input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && run()} placeholder="ex. Cât costă emiterea unui card?" />
          <Button variant="primary" onClick={run} loading={loading}>Caută</Button>
        </div>
        {res && (
          <div className="mt-4 space-y-2.5">
            <p className="text-[12px] text-fg-3">{res.hits.length} fragmente · {res.ms} ms</p>
            {res.hits.map((h, i) => (
              <div key={i} className="rounded-md border border-line">
                <div className="flex items-center gap-2 border-b border-line bg-surface-2 px-3 py-2 text-[12.5px]">
                  <span className="w-5 font-semibold text-fg-3 tabular-nums">{i + 1}</span>
                  <span className="flex-1 truncate font-medium">{docName(h.source)}{h.page ? ` · pag. ${h.page}` : ""}</span>
                  <span className="text-fg-2 tabular-nums">{Math.round(h.score * 100)}%</span>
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
  const everyone = doc.origin === "local" ? "toți utilizatorii" : "toți cititorii spațiului sursei";
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try {
      await api(`/api/admin/documents/${encodeURIComponent(doc.name)}/access`, { method: "PUT", json: { groups } });
      toast(groups.length ? <>„{doc.display}” e vizibil doar pentru {groups.map((g) => g.name).join(", ")}</> : <>„{doc.display}” e vizibil pentru {everyone}</>);
      onSaved();
    } catch (e) { toast((e as Error).message, "err"); }
    setSaving(false);
  };
  return (
    <Modal title="Acces la document" subtitle={doc.display} onClose={onClose}
      footer={<><Button size="sm" variant="ghost" onClick={onClose}>Renunță</Button><Button size="sm" variant="primary" loading={saving} onClick={save}>Salvează</Button></>}>
      <Field label="Grupe cu acces" hint={`Nicio grupă = vizibil pentru ${everyone}. Administratorii văd tot.`}>
        <GroupPicker value={groups} onChange={setGroups} />
      </Field>
    </Modal>
  );
}
