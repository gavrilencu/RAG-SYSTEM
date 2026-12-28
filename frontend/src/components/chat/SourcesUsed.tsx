"use client";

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
 * Sursele de sub răspuns, discret: doar numele fișierelor citate, pe un rând.
 * Click pe un nume -> deschide documentul la pasajul citat (marcat cu galben).
 */
export function SourcesUsed({ sources, answer, onOpen }: { sources: Source[]; answer: string; onOpen: (n: number) => void }) {
  const cited = citedNumbers(answer);
  if (!cited.size) return null;                     // răspunsul nu citează nimic -> nu s-a bazat pe documente
  const used = sources.map((s, i) => ({ ...s, n: i + 1 })).filter((s) => cited.has(s.n));

  const byFile = new Map<string, typeof used>();
  for (const s of used) byFile.set(s.source, [...(byFile.get(s.source) ?? []), s]);

  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-1 gap-y-0.5 text-[12px] text-fg-3">
      <span>Surse:</span>
      {[...byFile].map(([file, frags], i) => {
        const ext = file.split(".").pop()!.toLowerCase();
        const pages = [...new Set(frags.map((f) => f.page).filter(Boolean))];
        return (
          <span key={file} className="inline-flex items-center">
            <button onClick={() => onOpen(frags[0].n)} title={`${docName(file)}${pages.length ? ` · pag. ${pages.join(", ")}` : ""}`}
              className="inline-flex max-w-[260px] items-center gap-1 rounded-sm px-1 py-0.5 text-fg-2 hover:bg-surface-2 hover:text-brand">
              <span className={cx("size-1.5 shrink-0 rounded-full", TYPE_COLOR[ext] ?? "bg-slate-500")} />
              <span className="truncate underline decoration-line-strong underline-offset-2">{docName(file)}</span>
            </button>
            {i < byFile.size - 1 && <span className="text-fg-3">,</span>}
          </span>
        );
      })}
    </div>
  );
}
