"use client";

import { FileSearch, Highlighter } from "lucide-react";
import { docName, type Source } from "@/lib/api";
import { cx } from "@/components/ui";

const TYPE_COLOR: Record<string, string> = { pdf: "bg-[#e5484d]", docx: "bg-[#2b579a]", xlsx: "bg-[#217346]", txt: "bg-slate-500", md: "bg-violet-600", csv: "bg-emerald-600", json: "bg-amber-600", html: "bg-orange-600" };

/** Numerele [n] citate efectiv în textul răspunsului. */
export function citedNumbers(answer: string): Set<number> {
  const out = new Set<number>();
  for (const m of answer.matchAll(/\[(\d{1,2}(?:\s*,\s*\d{1,2})*)\]/g))
    m[1].split(/\s*,\s*/).forEach((n) => out.add(Number(n)));
  return out;
}

/**
 * Lista „Surse folosite” de sub răspuns: fișierele grupate, fiecare cu paginile/fragmentele citate.
 * Click pe un fragment -> deschide documentul cu pasajul marcat cu galben.
 */
export function SourcesUsed({ sources, answer, onOpen }: { sources: Source[]; answer: string; onOpen: (n: number) => void }) {
  const cited = citedNumbers(answer);
  const used = sources.map((s, i) => ({ ...s, n: i + 1 })).filter((s) => !cited.size || cited.has(s.n));
  const extra = sources.length - used.length;

  const byFile = new Map<string, typeof used>();
  for (const s of used) byFile.set(s.source, [...(byFile.get(s.source) ?? []), s]);

  return (
    <div className="glass mt-4 overflow-hidden rounded-xl shadow-soft">
      <div className="flex items-center gap-2 border-b border-glass-line bg-surface-2/40 px-3.5 py-2 text-xs">
        <FileSearch className="size-3.5 text-brand" />
        <span className="font-semibold text-fg">Surse folosite</span>
        <span className="text-fg-3">· {byFile.size} {byFile.size === 1 ? "document" : "documente"}</span>
        <span className="ml-auto hidden items-center gap-1 text-fg-3 sm:flex"><Highlighter className="size-3" /> click pentru a vedea pasajul în document</span>
      </div>
      <div className="divide-y divide-glass-line">
        {[...byFile].map(([file, frags]) => {
          const ext = file.split(".").pop()!.toLowerCase();
          return (
            <div key={file} className="flex items-center gap-3 px-3.5 py-2.5">
              <button onClick={() => onOpen(frags[0].n)} className={cx("grid h-8 w-7 shrink-0 place-items-center rounded-[4px] text-[8.5px] font-bold text-white", TYPE_COLOR[ext] ?? "bg-slate-500")}>
                {ext.toUpperCase()}
              </button>
              <button onClick={() => onOpen(frags[0].n)} className="min-w-0 flex-1 text-left">
                <div className="truncate text-[13px] font-medium text-fg hover:text-brand" title={file}>{docName(file)}</div>
                <div className="text-[11.5px] text-fg-3">{frags.length} {frags.length === 1 ? "pasaj citat" : "pasaje citate"}</div>
              </button>
              <div className="flex flex-wrap justify-end gap-1.5">
                {frags.map((f) => (
                  <button key={f.n} onClick={() => onOpen(f.n)} title={f.text.replace(/\s+/g, " ").slice(0, 220) + "…"}
                    className="group flex h-7 items-center gap-1.5 rounded-lg border border-line bg-surface pr-2.5 pl-1 text-xs text-fg-2 transition hover:border-[#d4a300] hover:bg-[#fffbe6] hover:text-[#5c4a00] dark:hover:bg-[#2a2510] dark:hover:text-[#f3e3a0]">
                    <span className="grid size-5 place-items-center rounded-md bg-brand-soft text-[10.5px] font-bold text-brand-fg group-hover:bg-[#ffd500] group-hover:text-[#5c4a00]">{f.n}</span>
                    {f.page ? `pag. ${f.page}` : "fragment"}
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>
      {extra > 0 && (
        <div className="border-t border-line px-3.5 py-1.5 text-[11.5px] text-fg-3">
          + {extra} {extra === 1 ? "fragment consultat dar necitat" : "fragmente consultate dar necitate"} ·{" "}
          <button className="underline underline-offset-2 hover:text-fg" onClick={() => onOpen(sources.findIndex((_, i) => !cited.has(i + 1)) + 1)}>vezi</button>
        </div>
      )}
    </div>
  );
}
