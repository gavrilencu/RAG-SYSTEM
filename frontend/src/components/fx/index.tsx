"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { cx } from "@/components/ui";

/** Scena 3D — încărcată doar în browser (WebGL). */
export const Orb = dynamic(() => import("./KnowledgeOrb"), {
  ssr: false,
  loading: () => <div className="size-full animate-pulse rounded-full bg-[radial-gradient(circle,rgb(59_130_246/0.18),transparent_65%)]" />,
});

/** Fundal „aurora”: pete de culoare care se mișcă lent + grilă fină, cu mască radială. */
export function Aurora({ className, intensity = 1 }: { className?: string; intensity?: number }) {
  return (
    <div className={cx("pointer-events-none absolute inset-0 overflow-hidden", className)} aria-hidden="true">
      <div className="aurora-blob aurora-a" style={{ opacity: 0.55 * intensity }} />
      <div className="aurora-blob aurora-b" style={{ opacity: 0.45 * intensity }} />
      <div className="aurora-blob aurora-c" style={{ opacity: 0.35 * intensity }} />
      <div className="aurora-grid" />
      <div className="aurora-noise" />
    </div>
  );
}

/** Card 3D: se înclină după mouse, cu reflexie de lumină. */
export function Tilt({ children, className, max = 8, glare = true, as: As = "div", ...rest }: {
  children: ReactNode; className?: string; max?: number; glare?: boolean; as?: "div" | "button";
} & React.HTMLAttributes<HTMLElement> & { onClick?: () => void }) {
  const ref = useRef<HTMLElement>(null);
  const frame = useRef(0);
  const onMove = (e: React.PointerEvent) => {
    const el = ref.current;
    if (!el || e.pointerType === "touch") return;
    const r = el.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height;
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      el.style.setProperty("--rx", `${(0.5 - py) * max}deg`);
      el.style.setProperty("--ry", `${(px - 0.5) * max}deg`);
      el.style.setProperty("--gx", `${px * 100}%`);
      el.style.setProperty("--gy", `${py * 100}%`);
      el.style.setProperty("--go", "1");
    });
  };
  const onLeave = () => {
    const el = ref.current;
    if (!el) return;
    cancelAnimationFrame(frame.current);
    el.style.setProperty("--rx", "0deg");
    el.style.setProperty("--ry", "0deg");
    el.style.setProperty("--go", "0");
  };
  return (
    <As ref={ref as never} onPointerMove={onMove} onPointerLeave={onLeave} className={cx("tilt", className)} {...rest}>
      {children}
      {glare && <span className="tilt-glare" aria-hidden="true" />}
    </As>
  );
}

/** Număr animat (pentru KPI-uri). */
export function CountUp({ value, decimals = 0, suffix = "", duration = 900 }: { value: number; decimals?: number; suffix?: string; duration?: number }) {
  const [shown, setShown] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    const start = performance.now(), a = from.current, b = value;
    let raf = 0;
    const step = (now: number) => {
      const k = Math.min(1, (now - start) / duration);
      const e = 1 - Math.pow(1 - k, 3);
      setShown(a + (b - a) * e);
      if (k < 1) raf = requestAnimationFrame(step);
      else from.current = b;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, duration]);
  return <>{shown.toLocaleString("ro-RO", { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}{suffix}</>;
}
