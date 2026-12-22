"use client";

import { useEffect, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from "react";
import { AlertCircle, CheckCircle2, Loader2, Moon, Sun, X } from "lucide-react";

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

// ---------- Button ----------
type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md" | "icon";
  loading?: boolean;
};
export function Button({ variant = "secondary", size = "md", loading, className, children, disabled, ...p }: BtnProps) {
  return (
    <button
      {...p}
      disabled={disabled || loading}
      className={cx(
        "inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-all duration-150 select-none",
        "focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-brand/25 disabled:opacity-50 disabled:pointer-events-none",
        size === "sm" && "h-8 px-3 text-[13px]",
        size === "md" && "h-9 px-4 text-sm",
        size === "icon" && "h-9 w-9",
        variant === "primary" && "bg-brand text-white shadow-soft hover:bg-brand-hover",
        variant === "secondary" && "border border-line-strong bg-surface text-fg shadow-soft hover:bg-surface-2",
        variant === "ghost" && "text-fg-2 hover:bg-surface-2 hover:text-fg",
        variant === "danger" && "border border-err/30 bg-err/10 text-err hover:bg-err hover:text-white",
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
  return <div className={cx("glass rounded-2xl shadow-card", className)}>{children}</div>;
}
export function CardHeader({ title, desc, action, icon }: { title: ReactNode; desc?: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex items-start gap-3 border-b border-glass-line px-5 py-4">
      {icon && <div className="mt-0.5 grid size-8 place-items-center rounded-lg bg-gradient-to-br from-brand/15 to-violet-500/15 text-brand">{icon}</div>}
      <div className="min-w-0 flex-1">
        <h3 className="text-[15px] font-semibold tracking-tight">{title}</h3>
        {desc && <p className="mt-0.5 text-[13px] text-fg-3">{desc}</p>}
      </div>
      {action}
    </div>
  );
}

// ---------- Badge ----------
const tones = {
  neutral: "bg-surface-2 text-fg-2 border-line",
  brand: "bg-brand-soft text-brand-fg border-brand/20",
  ok: "bg-ok/10 text-ok border-ok/25",
  warn: "bg-warn/10 text-warn border-warn/25",
  err: "bg-err/10 text-err border-err/25",
};
export function Badge({ tone = "neutral", children, className }: { tone?: keyof typeof tones; children: ReactNode; className?: string }) {
  return (
    <span className={cx("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap", tones[tone], className)}>
      {children}
    </span>
  );
}

export function StatusDot({ tone }: { tone: "ok" | "warn" | "err" | "idle" }) {
  return (
    <span
      className={cx(
        "inline-block size-2 shrink-0 rounded-full",
        tone === "ok" && "bg-ok shadow-[0_0_0_3px] shadow-ok/20",
        tone === "warn" && "animate-pulse bg-warn shadow-[0_0_0_3px] shadow-warn/20",
        tone === "err" && "bg-err",
        tone === "idle" && "bg-fg-3",
      )}
    />
  );
}

// ---------- Inputs ----------
const fieldCls =
  "w-full rounded-lg border border-line-strong bg-surface px-3 text-sm text-fg shadow-soft outline-none transition placeholder:text-fg-3 focus:border-brand focus:ring-[3px] focus:ring-brand/15";
export function Input({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...p} className={cx(fieldCls, "h-9", className)} />;
}
export function Textarea({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...p} className={cx(fieldCls, "py-2.5 leading-relaxed", className)} />;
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
    <label className="block">
      <span className="mb-1.5 block text-[13px] font-medium text-fg">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-xs text-fg-3">{hint}</span>}
    </label>
  );
}
export function Switch({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={cx("relative h-5 w-9 shrink-0 rounded-full transition-colors", checked ? "bg-brand" : "bg-surface-3")}
    >
      <span className={cx("absolute top-0.5 size-4 rounded-full bg-white shadow transition-all", checked ? "left-[18px]" : "left-0.5")} />
    </button>
  );
}

export function Logo({ size = 34 }: { size?: number }) {
  return (
    <div
      style={{ width: size, height: size }}
      className="grid shrink-0 place-items-center rounded-[28%] bg-gradient-to-br from-brand to-indigo-500 text-white shadow-[0_6px_16px_-6px] shadow-brand/60"
    >
      <svg width={size * 0.5} height={size * 0.5} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
        <path d="M4 6h16M4 12h11M4 18h7" />
      </svg>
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
    <Button variant="secondary" size="icon" onClick={toggle} title="Schimbă tema" aria-label="Schimbă tema">
      <Sun className="hidden size-4 dark:block" />
      <Moon className="size-4 dark:hidden" />
    </Button>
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
    <div className="pointer-events-none fixed right-5 bottom-5 z-50 flex flex-col gap-2">
      {items.map((t) => (
        <div key={t.id} className="pointer-events-auto flex min-w-72 max-w-md animate-fade-up items-start gap-2.5 rounded-xl border border-line bg-surface px-4 py-3 text-[13px] shadow-pop">
          {t.tone === "ok" ? <CheckCircle2 className="mt-px size-4 text-ok" /> : <AlertCircle className="mt-px size-4 text-err" />}
          <div className="flex-1">{t.msg}</div>
          <button onClick={() => setItems((x) => x.filter((i) => i.id !== t.id))} className="text-fg-3 hover:text-fg">
            <X className="size-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}

export function Empty({ icon, title, desc, action }: { icon: ReactNode; title: string; desc?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-14 text-center">
      <div className="mb-3 grid size-11 place-items-center rounded-xl bg-surface-2 text-fg-3">{icon}</div>
      <p className="font-medium">{title}</p>
      {desc && <p className="mt-1 max-w-sm text-[13px] text-fg-3">{desc}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
