"use client";

import { useEffect, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from "react";
import { AlertCircle, CheckCircle2, Info, Loader2, Moon, Sun, X } from "lucide-react";

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

// ---------- Button ----------
type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md" | "icon";
  loading?: boolean;
};
export function Button({ variant = "secondary", size = "md", loading, className, children, disabled, type = "button", ...p }: BtnProps) {
  return (
    <button
      type={type}
      {...p}
      disabled={disabled || loading}
      className={cx(
        "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md font-medium whitespace-nowrap transition-colors select-none",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/30 disabled:pointer-events-none disabled:opacity-45",
        size === "sm" && "h-8 px-3 text-[13px]",
        size === "md" && "h-9 px-4 text-[13.5px]",
        size === "icon" && "size-9",
        variant === "primary" && "bg-brand text-white hover:bg-brand-hover",
        variant === "secondary" && "border border-line-strong bg-surface text-fg hover:bg-surface-2",
        variant === "ghost" && "text-fg-2 hover:bg-surface-2 hover:text-fg",
        variant === "danger" && "border border-err/40 bg-surface text-err hover:bg-err hover:text-white",
        className,
      )}
    >
      {loading && <Loader2 className="size-4 animate-spin" />}
      {children}
    </button>
  );
}

// ---------- Card ----------
export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <section className={cx("rounded-md border border-line bg-surface", className)}>{children}</section>;
}
export function CardHeader({ title, action, hint }: { title: ReactNode; action?: ReactNode; hint?: ReactNode }) {
  return (
    <div className="flex min-h-12 items-center gap-3 border-b border-line px-4 py-2">
      <h2 className="flex min-w-0 flex-1 items-center gap-1.5 truncate text-[14px] font-semibold">{title}{hint && <Hint text={hint} />}</h2>
      {action}
    </div>
  );
}
export function CardFooter({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("flex items-center justify-end gap-2 border-t border-line px-4 py-3", className)}>{children}</div>;
}

// ---------- Badge ----------
const tones = {
  neutral: "bg-surface-2 text-fg-2 border-line",
  brand: "bg-brand-soft text-brand-fg border-brand/25",
  ok: "bg-ok/10 text-ok border-ok/25",
  warn: "bg-warn/10 text-warn border-warn/25",
  err: "bg-err/10 text-err border-err/25",
};
export function Badge({ tone = "neutral", children, className }: { tone?: keyof typeof tones; children: ReactNode; className?: string }) {
  return (
    <span className={cx("inline-flex items-center gap-1 rounded-sm border px-1.5 py-px text-[11.5px] font-medium whitespace-nowrap", tones[tone], className)}>
      {children}
    </span>
  );
}

export function StatusDot({ tone }: { tone: "ok" | "warn" | "err" | "idle" }) {
  return <span className={cx("inline-block size-2 shrink-0 rounded-full", tone === "ok" && "bg-ok", tone === "warn" && "bg-warn", tone === "err" && "bg-err", tone === "idle" && "bg-fg-3")} />;
}

/** Explicație discretă: iconiță „i” cu tooltip, în loc de text sub fiecare câmp. */
export function Hint({ text }: { text: ReactNode }) {
  return (
    <span className="group/hint relative inline-flex shrink-0 align-middle">
      <Info className="size-3.5 cursor-help text-fg-3" />
      <span role="tooltip" className="pointer-events-none absolute bottom-full left-1/2 z-50 mb-1.5 hidden w-64 -translate-x-1/2 rounded-md border border-line bg-surface px-2.5 py-2 text-[12px] leading-snug font-normal tracking-normal whitespace-normal text-fg-2 normal-case shadow-pop group-hover/hint:block">
        {text}
      </span>
    </span>
  );
}

// ---------- Inputs ----------
const fieldCls =
  "w-full rounded-md border border-line-strong bg-surface px-3 text-[13.5px] text-fg outline-none transition-colors placeholder:text-fg-3 focus:border-brand focus:ring-2 focus:ring-brand/15 disabled:bg-surface-2 disabled:text-fg-3";
export function Input({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...p} className={cx(fieldCls, "h-9", className)} />;
}
export function Textarea({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...p} className={cx(fieldCls, "py-2 leading-relaxed", className)} />;
}
export function Select({ className, children, ...p }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select {...p} className={cx(fieldCls, "h-9 cursor-pointer pr-8", className)}>
      {children}
    </select>
  );
}
export function Field({ label, hint, children }: { label: ReactNode; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1.5 flex items-center gap-1.5 text-[12.5px] font-medium text-fg-2">{label}{hint && <Hint text={hint} />}</span>
      {children}
    </label>
  );
}
export function Switch({ checked, onChange, disabled }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx("relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-45", checked ? "bg-brand" : "bg-line-strong")}
    >
      <span className={cx("absolute top-0.5 size-4 rounded-full bg-white shadow-sm transition-all", checked ? "left-[18px]" : "left-0.5")} />
    </button>
  );
}
/** Rând cu o setare (titlu + comutator/valoare), aliniat uniform. */
export function SettingRow({ title, hint, children }: { title: ReactNode; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-11 items-center gap-4 border-b border-line py-2 last:border-0">
      <div className="flex flex-1 items-center gap-1.5 text-[13.5px]">{title}{hint && <Hint text={hint} />}</div>
      {children}
    </div>
  );
}
/** Selector segmentat (tab-uri / intervale). */
export function Segmented<T extends string | number>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode }[] }) {
  return (
    <div className="inline-flex rounded-md border border-line-strong bg-surface p-0.5">
      {options.map((o) => (
        <button key={String(o.value)} type="button" onClick={() => onChange(o.value)}
          className={cx("flex h-7 items-center gap-1.5 rounded-sm px-3 text-[13px] font-medium transition-colors", value === o.value ? "bg-brand text-white" : "text-fg-2 hover:text-fg")}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Indicator numeric (dashboard / monitorizare). */
export function Stat({ label, value, sub, tone }: { label: ReactNode; value: ReactNode; sub?: ReactNode; tone?: "ok" | "warn" | "err" }) {
  return (
    <div className="rounded-md border border-line bg-surface px-4 py-3.5">
      <div className="flex items-center gap-2 text-[12px] font-medium tracking-wide text-fg-3 uppercase">
        {tone && <StatusDot tone={tone} />}<span className="truncate">{label}</span>
      </div>
      <div className="mt-2 truncate text-[24px] leading-tight font-semibold tabular-nums">{value}</div>
      {sub && <div className="mt-1 truncate text-[12px] text-fg-3">{sub}</div>}
    </div>
  );
}

export function Logo({ size = 32 }: { size?: number }) {
  return (
    <div style={{ width: size, height: size }} className="grid shrink-0 place-items-center rounded-md bg-brand text-white">
      <svg width={size * 0.5} height={size * 0.5} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
        <path d="M4 6h16M4 12h11M4 18h7" />
      </svg>
    </div>
  );
}

/** Marca aplicației: logoul OTP Bank (verde pe fundal deschis, alb pe tema întunecată) + numele produsului. */
export const PRODUCT = "OTP Insight";
export function Brand({ size = 24 }: { size?: number }) {
  const [failed, setFailed] = useState(false);
  if (failed) return (
    <div className="flex min-w-0 items-center gap-2.5"><Logo size={28} /><span className="truncate text-[14px] font-semibold">{PRODUCT}</span></div>
  );
  return (
    <div className="flex min-w-0 items-center gap-3" title={PRODUCT}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/logo.svg" alt="OTP Bank" style={{ height: size }} className="w-auto shrink-0 dark:hidden" onError={() => setFailed(true)} />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/logo-white.svg" alt="OTP Bank" style={{ height: size }} className="hidden w-auto shrink-0 dark:block" />
      <span className="h-5 w-px shrink-0 bg-line-strong" />
      <span className="truncate text-[15px] font-semibold">Insight</span>
    </div>
  );
}

// ---------- Theme ----------
export function ThemeToggle() {
  // Fără stare React: iconița e aleasă prin CSS după clasa .dark de pe <html>.
  const toggle = () => {
    const d = !document.documentElement.classList.contains("dark");
    document.documentElement.classList.toggle("dark", d);
    localStorage.setItem("theme", d ? "dark" : "light");
  };
  return (
    <Button variant="ghost" size="icon" onClick={toggle} title="Temă" aria-label="Schimbă tema">
      <Sun className="hidden size-4 dark:block" />
      <Moon className="size-4 dark:hidden" />
    </Button>
  );
}

// ---------- Modal ----------
export function Modal({ title, subtitle, children, footer, onClose, size = "md" }: {
  title: ReactNode; subtitle?: ReactNode; children: ReactNode; footer?: ReactNode; onClose: () => void; size?: "sm" | "md" | "lg";
}) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4 sm:items-center" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={cx("flex max-h-[calc(100vh-2rem)] w-full flex-col rounded-md border border-line bg-surface shadow-pop", size === "sm" && "max-w-md", size === "md" && "max-w-xl", size === "lg" && "max-w-3xl")}>
        <div className="flex items-start gap-3 border-b border-line px-5 py-3.5">
          <div className="min-w-0 flex-1">
            <h3 className="text-[15px] font-semibold">{title}</h3>
            {subtitle && <p className="mt-0.5 truncate text-[12.5px] text-fg-3">{subtitle}</p>}
          </div>
          <button onClick={onClose} aria-label="Închide" className="-mr-1 grid size-8 place-items-center rounded-md text-fg-3 hover:bg-surface-2 hover:text-fg"><X className="size-4" /></button>
        </div>
        <div className="flex-1 space-y-4 overflow-y-auto p-5">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

// ---------- Toasts ----------
type Toast = { id: number; msg: ReactNode; tone: "ok" | "err" };
export function toast(msg: ReactNode, tone: "ok" | "err" = "ok") {
  window.dispatchEvent(new CustomEvent("app-toast", { detail: { msg, tone } }));
}
export function Toaster() {
  const [items, setItems] = useState<Toast[]>([]);
  useEffect(() => {
    const h = (e: Event) => {
      const { msg, tone } = (e as CustomEvent).detail;
      const id = Date.now() + Math.random();
      setItems((x) => [...x, { id, msg, tone }]);
      setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), 4500);
    };
    window.addEventListener("app-toast", h);
    return () => window.removeEventListener("app-toast", h);
  }, []);
  return (
    <div className="pointer-events-none fixed right-4 bottom-4 z-[60] flex flex-col gap-2">
      {items.map((t) => (
        <div key={t.id} className={cx("pointer-events-auto flex max-w-md min-w-72 items-start gap-2.5 rounded-md border border-l-4 border-line bg-surface px-3.5 py-3 text-[13px] shadow-pop", t.tone === "ok" ? "border-l-ok" : "border-l-err")}>
          {t.tone === "ok" ? <CheckCircle2 className="mt-px size-4 shrink-0 text-ok" /> : <AlertCircle className="mt-px size-4 shrink-0 text-err" />}
          <div className="flex-1">{t.msg}</div>
          <button onClick={() => setItems((x) => x.filter((i) => i.id !== t.id))} className="text-fg-3 hover:text-fg">
            <X className="size-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}

export function Empty({ icon, title, action }: { icon: ReactNode; title: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      <div className="mb-2.5 text-fg-3">{icon}</div>
      <p className="text-[13.5px] text-fg-2">{title}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx("rounded-md bg-surface-3/60", className)} />;
}
