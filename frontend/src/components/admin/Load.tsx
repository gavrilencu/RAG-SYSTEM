import { cx } from "@/components/ui";

/** Încărcarea unui server AI: cereri active din capacitate. */
export function Load({ active, capacity }: { active: number; capacity: number }) {
  const pct = Math.min(100, (active / Math.max(1, capacity)) * 100);
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 w-16 overflow-hidden rounded-sm bg-surface-3"><div className={cx("h-full", pct >= 100 ? "bg-warn" : "bg-brand")} style={{ width: `${pct}%` }} /></div>
      <span className="text-[12px] text-fg-2 tabular-nums">{active}/{capacity}</span>
    </div>
  );
}
