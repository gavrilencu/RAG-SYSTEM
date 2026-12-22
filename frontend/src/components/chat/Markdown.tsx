"use client";

import { memo } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

/** Transformă citările [1] / [1, 2] în link-uri speciale, randate ca butoane. */
const linkCitations = (s: string) =>
  s.replace(/\[(\d{1,2}(?:\s*,\s*\d{1,2})*)\](?!\()/g, (_, ns: string) =>
    ns.split(/\s*,\s*/).map((n) => `[${n}](#cite-${n})`).join(""),
  );

export const Markdown = memo(function Markdown({ text, onCite }: { text: string; onCite: (n: number) => void }) {
  return (
    <div className="prose-chat">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a({ href, children }) {
            if (href?.startsWith("#cite-")) {
              const n = Number(href.slice(6));
              return (
                <button
                  onClick={() => onCite(n)}
                  className="mx-px inline-grid h-[18px] min-w-[18px] -translate-y-px place-items-center rounded-[5px] bg-brand-soft px-1 align-middle text-[10.5px] font-bold text-brand-fg no-underline transition hover:bg-brand hover:text-white"
                  title={`Vezi sursa ${n}`}
                >
                  {n}
                </button>
              );
            }
            return <a href={href} target="_blank" rel="noreferrer">{children}</a>;
          },
        }}
      >
        {linkCitations(text)}
      </ReactMarkdown>
    </div>
  );
});
