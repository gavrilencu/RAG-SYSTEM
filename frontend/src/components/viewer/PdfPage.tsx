"use client";

// Încărcat doar în browser (next/dynamic, ssr:false) — pdf.js nu rulează pe server.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import "react-pdf/dist/Page/TextLayer.css";
import "react-pdf/dist/Page/AnnotationLayer.css";
import { AlertCircle, Loader2 } from "lucide-react";
import { escapeHtml, highlightItems } from "@/lib/highlight";

pdfjs.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs";
const OPTIONS = { cMapUrl: "/pdfjs/cmaps/", standardFontDataUrl: "/pdfjs/standard_fonts/", wasmUrl: "/pdfjs/wasm/", iccUrl: "/pdfjs/iccs/" };

export type PdfPageProps = {
  url: string;
  page: number;
  width: number;
  highlight?: string;               // fragmentul de marcat (doar pe pagina sursă)
  boxes?: number[][];               // coordonatele exacte [x0, top, x1, bottom] în puncte PDF (preferate)
  pw?: number | null;               // lățimea paginii în puncte PDF
  onPages?: (n: number) => void;
  onHighlight?: (found: boolean) => void;
};

export default function PdfPage({ url, page, width, highlight, boxes, pw, onPages, onHighlight }: PdfPageProps) {
  const [marks, setMarks] = useState<Map<number, [number, number]>>(new Map());
  const box = useRef<HTMLDivElement>(null);
  const file = useMemo(() => ({ url }), [url]);

  const useBoxes = !!(boxes?.length && pw);
  const onText = useCallback(({ items }: { items: readonly object[] }) => {
    if (useBoxes) { setMarks(new Map()); onHighlight?.(true); return; }
    const strs = items.map((i) => ("str" in i && typeof i.str === "string" ? i.str : ""));
    const m = highlight ? highlightItems(strs, highlight) : new Map<number, [number, number]>();
    setMarks(m);
    onHighlight?.(m.size > 0);
  }, [highlight, onHighlight, useBoxes]);

  const render = useCallback(({ str, itemIndex }: { str: string; itemIndex: number }) => {
    const r = marks.get(itemIndex);
    if (!r) return escapeHtml(str);
    return escapeHtml(str.slice(0, r[0])) + `<mark class="src-hl">${escapeHtml(str.slice(r[0], r[1]))}</mark>` + escapeHtml(str.slice(r[1]));
  }, [marks]);

  // Derulează la pasajul marcat după ce stratul de text e desenat.
  const scrollToMark = useCallback(() => {
    requestAnimationFrame(() => box.current?.querySelector("mark.src-hl, .src-box")?.scrollIntoView({ block: "center", behavior: "smooth" }));
  }, []);
  useEffect(() => { if (marks.size || useBoxes) scrollToMark(); }, [marks, useBoxes, scrollToMark]);
  const scale = useBoxes ? width / pw! : 0;

  return (
    <div ref={box} className="relative">
      <Document
        file={file}
        options={OPTIONS}
        suspense={false}
        onLoadSuccess={(d) => onPages?.(d.numPages)}
        loading={<State icon={<Loader2 className="size-5 animate-spin" />} text="Se deschide documentul…" />}
        error={<State icon={<AlertCircle className="size-5 text-err" />} text="Documentul nu a putut fi încărcat." />}
      >
        <Page
          key={`${page}-${highlight ?? ""}`}
          pageNumber={page}
          width={width}
          suspense={false}
          renderAnnotationLayer={false}
          customTextRenderer={render}
          onGetTextSuccess={onText}
          onRenderTextLayerSuccess={scrollToMark}
          loading={<div style={{ width, height: width * 1.41 }} className="grid place-items-center bg-white"><Loader2 className="size-5 animate-spin text-slate-400" /></div>}
          className="overflow-hidden rounded-sm bg-white shadow-[0_8px_30px_-8px_rgb(0_0_0/0.35)]"
        >
          {/* Marcaj exact: dreptunghiuri galbene pe rândurile/liniile folosite */}
          {useBoxes && boxes!.map(([x0, t, x1, b], i) => (
            <div key={i} className="src-box pointer-events-none absolute z-10"
              style={{ left: x0 * scale - 2, top: t * scale - 1.5, width: (x1 - x0) * scale + 4, height: (b - t) * scale + 3 }} />
          ))}
        </Page>
      </Document>
    </div>
  );
}

function State({ icon, text }: { icon: React.ReactNode; text: string }) {
  return <div className="flex flex-col items-center gap-2 py-24 text-[13px] text-fg-3">{icon}{text}</div>;
}
