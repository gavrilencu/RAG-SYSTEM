"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, ExternalLink, Highlighter, Loader2, Minus, Plus, Quote, X } from "lucide-react";
import { docName, fileUrl, type Source } from "@/lib/api";
import { highlightText } from "@/lib/highlight";
import { cx } from "@/components/ui";

const PdfPage = dynamic(() => import("./PdfPage"), {
  ssr: false,
  loading: () => <div className="grid place-items-center py-24 text-fg-3"><Loader2 className="size-5 animate-spin" /></div>,
});

const isPdf = (name: string) => name.toLowerCase().endsWith(".pdf");
const withParam = (url: string, kv: string) => url + (url.includes("?") ? "&" : "?") + kv;

/** Panou lateral care deschide documentul original la pagina citată, cu pasajul marcat cu galben. */
export default function SourceViewer({ sources, focus, onFocus, onClose }: {
  sources: Source[] | null; focus: number; onFocus: (n: number) => void; onClose: () => void;
}) {
  const open = !!sources?.length;
  const src = sources?.[focus - 1];
  const [zoom, setZoom] = useState(1);
  // Starea de navigare e legată de fragmentul curent: la alt fragment se revine automat la pagina lui.
  const key = src ? `${src.source}#${focus}` : "";
  const [nav, setNav] = useState({ key: "", page: 1 });
  const page = nav.key === key ? nav.page : src?.page || 1;
  const setPage = (fn: number | ((p: number) => number)) => setNav({ key, page: typeof fn === "function" ? fn(page) : fn });
  const [pagesOf, setPagesOf] = useState({ file: "", n: 0 });
  const pages = pagesOf.file === src?.source ? pagesOf.n : 0;
  const setPages = useCallback((n: number) => setPagesOf({ file: src?.source ?? "", n }), [src?.source]);
  const [foundAt, setFoundAt] = useState({ key: "", ok: false });
  const found = foundAt.key === `${key}@${page}` ? foundAt.ok : null;
  const [width, setWidth] = useState(700);
  const body = useRef<HTMLDivElement>(null);


  useLayoutEffect(() => {
    const el = body.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(320, el.clientWidth - 64)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight" && e.altKey && sources && focus < sources.length) onFocus(focus + 1);
      if (e.key === "ArrowLeft" && e.altKey && focus > 1) onFocus(focus - 1);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [open, onClose, onFocus, focus, sources]);

  const onHighlight = useCallback((ok: boolean) => setFoundAt({ key: `${key}@${page}`, ok }), [key, page]);
  const onSourcePage = src && page === (src.page || 1);

  return (
    <>
      <div onClick={onClose} className={cx("fixed inset-0 z-30 bg-black/35", !open && "hidden")} />
      <aside className={cx("fixed inset-y-0 right-0 z-40 flex w-full flex-col border-l border-line bg-surface shadow-pop sm:w-[min(1040px,94vw)]", !open && "hidden")}>
        {src && (
          <>
            {/* ---- antet ---- */}
            <div className="flex min-h-14 flex-wrap items-center gap-3 border-b border-line px-4 py-2 sm:px-5">
              <div className={cx("grid size-8 shrink-0 place-items-center rounded-sm text-[9px] font-bold text-white", isPdf(src.source) ? "bg-[#e5484d]" : src.source.toLowerCase().endsWith(".docx") ? "bg-[#2b579a]" : src.source.toLowerCase().endsWith(".xlsx") ? "bg-[#217346]" : "bg-slate-500")}>
                {src.source.split(".").pop()?.toUpperCase()}
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[14px] font-semibold" title={src.source}>{docName(src.source)}</div>
                <div className="flex items-center gap-1.5 text-xs text-fg-3">
                  {src.page ? <>Pagina {src.page}{pages > 0 && <> din {pages}</>}</> : "Document text"}
                  <span>·</span> relevanță {Math.round(src.score * 100)}%
                </div>
              </div>
              {isPdf(src.source) && (
                <div className="flex items-center gap-0.5 rounded-md border border-line p-0.5">
                  <ToolBtn title="Pagina anterioară" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}><ChevronLeft className="size-4" /></ToolBtn>
                  <span className="min-w-14 text-center text-xs tabular-nums text-fg-2">{page} / {pages || "…"}</span>
                  <ToolBtn title="Pagina următoare" disabled={!!pages && page >= pages} onClick={() => setPage((p) => p + 1)}><ChevronRight className="size-4" /></ToolBtn>
                  <span className="mx-1 h-5 w-px bg-line" />
                  <ToolBtn title="Micșorează" disabled={zoom <= 0.6} onClick={() => setZoom((z) => +(z - 0.15).toFixed(2))}><Minus className="size-4" /></ToolBtn>
                  <span className="min-w-11 text-center text-xs tabular-nums text-fg-2">{Math.round(zoom * 100)}%</span>
                  <ToolBtn title="Mărește" disabled={zoom >= 2} onClick={() => setZoom((z) => +(z + 0.15).toFixed(2))}><Plus className="size-4" /></ToolBtn>
                </div>
              )}
              <a href={/\.(docx|xlsx)$/i.test(src.source) ? withParam(fileUrl(src.source), "download=1") : fileUrl(src.source) + (src.page ? `#page=${src.page}` : "")} target="_blank" rel="noreferrer" title="Deschide originalul într-un tab nou"
                className="grid size-9 place-items-center rounded-md text-fg-2 hover:bg-surface-2 hover:text-fg"><ExternalLink className="size-4" /></a>
              <button onClick={onClose} title="Închide (Esc)" className="grid size-9 place-items-center rounded-md text-fg-2 hover:bg-surface-2 hover:text-fg"><X className="size-4" /></button>
            </div>

            {/* ---- fragmentele răspunsului ---- */}
            {sources!.length > 1 && (
              <div className="flex gap-1.5 overflow-x-auto border-b border-line bg-surface-2 px-4 py-2 sm:px-5">
                {sources!.map((s, i) => (
                  <button key={i} onClick={() => onFocus(i + 1)}
                    className={cx("flex h-7 shrink-0 items-center gap-1.5 rounded-sm border pr-2.5 pl-1 text-xs transition-colors",
                      focus === i + 1 ? "border-brand bg-brand-soft font-medium text-brand-fg" : "border-line bg-surface text-fg-2 hover:border-brand/40 hover:text-fg")}>
                    <span className={cx("grid size-5 place-items-center rounded-sm text-[10.5px] font-semibold", focus === i + 1 ? "bg-brand text-white" : "bg-surface-2")}>{s.n ?? i + 1}</span>
                    <span className="max-w-[180px] truncate">{docName(s.source)}</span>
                    {s.page && <span className="text-fg-3">p.{s.page}</span>}
                  </button>
                ))}
              </div>
            )}

            {/* ---- pasajul citat ---- */}
            <div className="flex items-start gap-2.5 border-b border-line bg-[#fffbe6] px-4 py-2.5 text-[12.5px] text-[#5c4a00] sm:px-5 dark:bg-[#2a2510] dark:text-[#f3e3a0]">
              <Highlighter className="mt-0.5 size-4 shrink-0 text-[#d4a300]" />
              <div className="min-w-0 flex-1">
                <span className="font-semibold">
                  {src.kind === "table" && <span className="mr-1.5 rounded bg-[#d4a300]/20 px-1.5 py-px text-[10.5px] tracking-wide uppercase">Rânduri din tabel</span>}
                  {src.ocr && <span className="mr-1.5 rounded bg-[#d4a300]/20 px-1.5 py-px text-[10.5px] tracking-wide uppercase" title="Pagină scanată: textul a fost recunoscut automat. Verifică cifrele în imaginea documentului.">Recunoscut prin OCR</span>}
                  {found === false && onSourcePage ? "Pasajul nu a fost localizat exact pe pagină" : "Pasaj citat"}
                </span>
                <p className="mt-0.5 line-clamp-3 whitespace-pre-line opacity-80" title={src.text}><Quote className="mr-1 inline size-3 -translate-y-px" />{src.kind === "table" ? src.text.replace(/^\[Tabel[^\]]*\]\n?/, "").trim() : src.text.replace(/\s+/g, " ").trim()}</p>
              </div>
              {!onSourcePage && src.page && (
                <button onClick={() => setPage(src.page!)} className="shrink-0 rounded-sm bg-[#b88d00] px-2.5 py-1 text-[11.5px] font-semibold text-white hover:bg-[#9c7700]">Mergi la pasaj</button>
              )}
            </div>

            {/* ---- documentul ---- */}
            <div ref={body} className="flex-1 overflow-auto bg-[#e9ebef] dark:bg-[#07080b]">
              <div className="flex min-h-full justify-center p-4 sm:p-8">
                {isPdf(src.source) ? (
                  <PdfPage url={fileUrl(src.source)} page={page} width={Math.round(width * zoom)}
                    highlight={onSourcePage ? src.text : undefined} boxes={onSourcePage ? src.boxes : undefined} pw={src.pw}
                    onPages={setPages} onHighlight={onHighlight} />
                ) : (
                  <TextDoc name={src.source} fragment={src.text} onHighlight={onHighlight} />
                )}
              </div>
            </div>
          </>
        )}
      </aside>
    </>
  );
}

function ToolBtn(p: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button {...p} className="grid size-7 place-items-center rounded-md text-fg-2 transition hover:bg-surface-2 hover:text-fg disabled:opacity-35 disabled:hover:bg-transparent" />;
}

/** Documente text: tot fișierul, cu fragmentul marcat. */
function TextDoc({ name, fragment, onHighlight }: { name: string; fragment: string; onHighlight: (f: boolean) => void }) {
  const [text, setText] = useState<string | null>(null);
  const mark = useRef<HTMLElement>(null);
  useEffect(() => {
    let live = true;
    fetch(fileUrl(name)).then((r) => r.text()).then((t) => live && setText(t)).catch(() => live && setText(""));
    return () => { live = false; };
  }, [name]);
  const range = text ? highlightText(text, fragment) : null;
  useEffect(() => {
    if (text === null) return;
    onHighlight(!!range);
    requestAnimationFrame(() => mark.current?.scrollIntoView({ block: "center", behavior: "smooth" }));
  }, [text, range?.[0], range?.[1]]); // eslint-disable-line react-hooks/exhaustive-deps
  if (text === null) return <Loader2 className="mt-24 size-5 animate-spin text-fg-3" />;
  return (
    <div className="w-full max-w-[820px] border border-[#d5d9df] bg-white px-6 py-7 text-[13px] leading-relaxed whitespace-pre-wrap text-slate-800 sm:px-10 sm:py-9">
      {range ? <>{text.slice(0, range[0])}<mark ref={mark} className="src-hl-text">{text.slice(range[0], range[1])}</mark>{text.slice(range[1])}</> : text}
    </div>
  );
}
