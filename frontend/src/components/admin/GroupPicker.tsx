"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Search, UsersRound, X } from "lucide-react";
import { api, type GroupRef, type LdapGroup } from "@/lib/api";
import { cx } from "@/components/ui";

/** Selectează grupe din director (căutare live). Grupele alese apar ca etichete. */
export function GroupPicker({ value, onChange, placeholder = "Caută o grupă în director…", empty }: {
  value: GroupRef[]; onChange: (v: GroupRef[]) => void; placeholder?: string; empty?: string;
}) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<LdapGroup[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => {
      setLoading(true);
      api<{ groups: LdapGroup[] }>(`/api/admin/ldap/groups?q=${encodeURIComponent(q)}`)
        .then((r) => { setItems(r.groups); setErr(""); })
        .catch((e) => setErr(e.message))
        .finally(() => setLoading(false));
    }, 250);
    return () => clearTimeout(t);
  }, [q, open]);

  useEffect(() => {
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const has = (dn: string) => value.some((g) => g.dn.toLowerCase() === dn.toLowerCase());
  const toggle = (g: GroupRef) => onChange(has(g.dn) ? value.filter((x) => x.dn.toLowerCase() !== g.dn.toLowerCase()) : [...value, { dn: g.dn, name: g.name }]);

  return (
    <div ref={box} className="relative">
      <div className={cx("flex min-h-10 flex-wrap items-center gap-1.5 rounded-lg border bg-surface/70 px-2 py-1.5 transition",
        open ? "border-brand ring-[3px] ring-brand/15" : "border-line-strong")} onClick={() => setOpen(true)}>
        {value.map((g) => (
          <span key={g.dn} title={g.dn} className="flex items-center gap-1 rounded-md border border-brand/25 bg-brand-soft px-2 py-0.5 text-[12px] font-medium text-brand-fg">
            <UsersRound className="size-3" /> {g.name || g.dn}
            <button onClick={(e) => { e.stopPropagation(); toggle(g); }} className="ml-0.5 opacity-60 hover:opacity-100"><X className="size-3" /></button>
          </span>
        ))}
        <div className="flex min-w-40 flex-1 items-center gap-1.5 px-1">
          <Search className="size-3.5 text-fg-3" />
          <input value={q} onChange={(e) => setQ(e.target.value)} onFocus={() => setOpen(true)}
            placeholder={value.length ? "Adaugă…" : placeholder} className="h-6 flex-1 bg-transparent text-[13px] outline-none placeholder:text-fg-3" />
        </div>
      </div>
      {!value.length && empty && !open && <p className="mt-1.5 text-xs text-fg-3">{empty}</p>}
      {open && (
        <div className="glass-strong absolute z-30 mt-1.5 max-h-72 w-full overflow-y-auto rounded-xl p-1 shadow-pop">
          {loading && <div className="flex items-center gap-2 px-3 py-2.5 text-[13px] text-fg-3"><Loader2 className="size-3.5 animate-spin" /> Se caută…</div>}
          {err && <div className="px-3 py-2.5 text-[13px] text-err">{err}</div>}
          {!loading && !err && items.length === 0 && <div className="px-3 py-2.5 text-[13px] text-fg-3">Nicio grupă găsită</div>}
          {!loading && items.map((g) => (
            <button key={g.dn} onClick={() => toggle(g)}
              className={cx("flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition hover:bg-surface-2/80", has(g.dn) && "bg-brand-soft/60")}>
              <span className={cx("grid size-4 place-items-center rounded border text-[10px]", has(g.dn) ? "border-brand bg-brand text-white" : "border-line-strong")}>{has(g.dn) && "✓"}</span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-medium">{g.name}</div>
                <div className="truncate text-[11px] text-fg-3" title={g.dn}>{g.description || g.dn}</div>
              </div>
              {g.members !== undefined && <span className="text-[11px] text-fg-3 tabular-nums">{g.members} membri</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
