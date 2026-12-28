"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Loader2, Plus, Search, UsersRound, X } from "lucide-react";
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
  const seq = useRef(0);

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => {
      const my = ++seq.current;                    // doar ultimul răspuns contează (fără rezultate vechi peste cele noi)
      setLoading(true);
      api<{ groups: LdapGroup[] }>(`/api/admin/ldap/groups?q=${encodeURIComponent(q)}`)
        .then((r) => { if (my === seq.current) { setItems(r.groups); setErr(""); } })
        .catch((e) => { if (my === seq.current) { setItems([]); setErr(e.message); } })
        .finally(() => { if (my === seq.current) setLoading(false); });
    }, 350);
    return () => clearTimeout(t);
  }, [q, open]);
  // DN introdus manual (ex. când directorul nu e accesibil): CN=Grupa,OU=...,DC=...
  const manual = /^\s*cn=[^,]+,.+=.+/i.test(q) ? { dn: q.trim(), name: q.trim().replace(/^cn=([^,]+),.*$/i, "$1") } : null;

  useEffect(() => {
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const has = (dn: string) => value.some((g) => g.dn.toLowerCase() === dn.toLowerCase());
  const toggle = (g: GroupRef) => onChange(has(g.dn) ? value.filter((x) => x.dn.toLowerCase() !== g.dn.toLowerCase()) : [...value, { dn: g.dn, name: g.name }]);

  return (
    <div ref={box} className="relative">
      <div className={cx("flex min-h-9 flex-wrap items-center gap-1.5 rounded-md border bg-surface px-2 py-1.5 transition",
        open ? "border-brand ring-2 ring-brand/15" : "border-line-strong")} onClick={() => setOpen(true)}>
        {value.map((g) => (
          <span key={g.dn} title={g.dn} className="flex items-center gap-1 rounded-sm border border-brand/25 bg-brand-soft px-1.5 py-px text-[12px] font-medium text-brand-fg">
            <UsersRound className="size-3" /> {g.name || g.dn}
            <button onClick={(e) => { e.stopPropagation(); toggle(g); }} className="ml-0.5 opacity-60 hover:opacity-100"><X className="size-3" /></button>
          </span>
        ))}
        <div className="flex min-w-40 flex-1 items-center gap-1.5 px-1">
          <Search className="size-3.5 text-fg-3" />
          <input value={q} onChange={(e) => setQ(e.target.value)} onFocus={() => setOpen(true)}
            placeholder={value.length ? "Adaugă…" : empty ?? placeholder} className="h-6 flex-1 bg-transparent text-[13px] outline-none placeholder:text-fg-3" />
        </div>
      </div>
      {open && (
        <div className="bg-surface border border-line absolute z-30 mt-1.5 max-h-72 w-full overflow-y-auto rounded-xl p-1 shadow-pop">
          {loading && <div className="flex items-center gap-2 px-3 py-2.5 text-[13px] text-fg-3"><Loader2 className="size-3.5 animate-spin" /> Se caută…</div>}
          {err && (
            <div className="px-3 py-2.5 text-[13px] text-err">
              {err}
              {/nu este configurat|nu poate fi contactat/.test(err) && <div className="mt-1"><Link href="/admin/access" className="font-medium text-brand hover:underline">Configurează LDAP</Link></div>}
              <div className="mt-1 text-[12px] text-fg-3">Puteți introduce manual DN-ul grupei: CN=Grupa,OU=Grupuri,DC=banca,DC=local</div>
            </div>
          )}
          {manual && !has(manual.dn) && (
            <button onClick={() => { toggle(manual); setQ(""); }} className="flex w-full items-center gap-2 rounded-sm px-3 py-2 text-left text-[13px] hover:bg-surface-2">
              <Plus className="size-3.5 text-brand" /> Adaugă grupa <b className="truncate">{manual.name}</b>
            </button>
          )}
          {!loading && !err && !manual && items.length === 0 && <div className="px-3 py-2.5 text-[13px] text-fg-3">Nicio grupă găsită</div>}
          {!loading && items.map((g) => (
            <button key={g.dn} onClick={() => toggle(g)}
              className={cx("flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition hover:bg-surface-2", has(g.dn) && "bg-brand-soft")}>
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
