import clsx from "clsx";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Database as DatabaseIcon } from "lucide-react";
import { siMariadb, siMongodb, siMysql, siPostgresql, siRedis } from "simple-icons";
import type { ReactNode, ButtonHTMLAttributes, InputHTMLAttributes, SelectHTMLAttributes } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";

export function Button({
  variant = "primary",
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "ghost" | "danger" | "outline" }) {
  const styles = {
    primary:
      "bg-accent text-accent-foreground hover:brightness-110 font-semibold shadow-[0_0_0_1px_rgba(61,220,132,0.3),0_4px_14px_-4px_rgba(61,220,132,0.4)]",
    ghost: "text-muted hover:text-text hover:bg-surface3",
    outline: "border border-border2 text-text hover:border-faint hover:bg-surface2",
    danger: "bg-danger/10 text-danger border border-danger/30 hover:bg-danger/20",
  };
  return (
    <button
      className={clsx(
        "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-[13px] transition-all duration-150 active:scale-[0.98] disabled:opacity-40 disabled:active:scale-100",
        styles[variant],
        className,
      )}
      {...props}
    />
  );
}

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={clsx(
        "w-full rounded-md border border-border bg-surface2 px-2.5 py-1.5 text-[13px] text-text outline-none transition-colors placeholder:text-faint focus:border-accent/50 focus:ring-2 focus:ring-accent/10",
        className,
      )}
      {...props}
    />
  );
}

export function MiniSelect({
  value,
  options,
  onChange,
  className,
}: {
  value: string;
  options: { v: string; label: string; dot?: "ok" | "bad" | "unknown" }[];
  onChange: (v: string) => void;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ x: 0, y: 0, w: 0, maxHeight: 224 });
  const btnRef = useRef<HTMLButtonElement>(null);
  const sel = options.find((o) => o.v === value);
  const label = sel?.label ?? value;
  const positionMenu = useCallback(() => {
    const button = btnRef.current;
    if (!button) return;
    const rect = button.getBoundingClientRect();
    const gutter = 8;
    const maxHeight = Math.max(64, Math.min(224, window.innerHeight - gutter * 2));
    const estimatedHeight = Math.min(maxHeight, options.length * 32 + 8);
    const below = window.innerHeight - rect.bottom - gutter;
    const above = rect.top - gutter;
    const openAbove = below < estimatedHeight && above > below;
    const height = Math.max(48, Math.min(estimatedHeight, openAbove ? above : below));
    const width = Math.max(0, Math.min(Math.max(rect.width, 144), window.innerWidth - gutter * 2));
    const x = Math.max(gutter, Math.min(rect.left, window.innerWidth - width - gutter));
    const y = openAbove
      ? Math.max(gutter, rect.top - height - 4)
      : Math.max(gutter, Math.min(rect.bottom + 4, window.innerHeight - height - gutter));
    setPos({ x, y, w: width, maxHeight: height });
  }, [options.length]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        btnRef.current?.focus();
      }
    };
    window.addEventListener("resize", positionMenu);
    window.addEventListener("scroll", positionMenu, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("resize", positionMenu);
      window.removeEventListener("scroll", positionMenu, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, positionMenu]);

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => {
          positionMenu();
          setOpen(true);
        }}
        className={clsx(
          "inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border bg-surface2 px-2.5 py-1.5 text-[12px] text-text transition-colors hover:border-accent/40 hover:bg-surface3",
          open && "border-accent/40",
          className,
        )}
      >
        {sel?.dot && <StatusDot status={sel.dot} live={sel.dot === "ok"} />}
        <span className="min-w-0 flex-1 truncate text-left">{label}</span>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-3 w-3 shrink-0 text-faint">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open &&
        createPortal(
          <>
            <div className="fixed inset-0 z-[60]" onClick={(e) => { e.stopPropagation(); setOpen(false); }} />
            <div
              role="listbox"
              className="fixed z-[70] min-w-0 overflow-x-hidden overflow-y-auto overscroll-contain rounded-lg border border-line bg-panel p-1 shadow-xl shadow-black/30 animate-in fade-in-0 zoom-in-95 duration-100 motion-reduce:animate-none"
              style={{ left: pos.x, top: pos.y, width: pos.w, maxHeight: pos.maxHeight }}
              onClick={(e) => e.stopPropagation()}
            >
            {options.map((o) => (
              <button
                key={o.v}
                type="button"
                role="option"
                aria-selected={o.v === value}
                onClick={() => {
                  onChange(o.v);
                  setOpen(false);
                  btnRef.current?.focus();
                }}
                className={clsx(
                  "flex min-h-8 w-full min-w-0 cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left font-mono text-[11.5px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60",
                  o.v === value ? "bg-accent/10 text-accent" : "text-muted hover:bg-surface3 hover:text-text",
                )}
                title={o.label}
              >
                {o.dot && <StatusDot status={o.dot} live={o.dot === "ok"} />}
                <span className="min-w-0 flex-1 truncate">{o.label}</span>
                {o.v === value && (
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="ml-auto h-3 w-3">
                    <path d="M20 6 9 17l-5-5" />
                  </svg>
                )}
              </button>
            ))}
            </div>
          </>,
          document.body,
        )}
    </>
  );
}

export function Select({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={clsx(
        "w-full rounded-md border border-border bg-surface2 px-2.5 py-1.5 text-[13px] text-text outline-none transition-colors focus:border-accent/50",
        className,
      )}
      {...props}
    />
  );
}

export function Field({
  label,
  children,
  hint,
  hintError,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
  hintError?: boolean;
}) {
  return (
    <label className="block">
      <div className="mb-1 text-[12px] font-medium text-muted">{label}</div>
      {children}
      {hint && (
        <div className={clsx("mt-1 text-[11px]", hintError ? "text-danger" : "text-faint")}>{hint}</div>
      )}
    </label>
  );
}

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={clsx("rounded-lg border border-border bg-surface shadow-[0_8px_24px_-12px_rgba(0,0,0,0.6)]", className)}>
      {children}
    </div>
  );
}

export function Badge({ tone = "neutral", children }: { tone?: "ok" | "warn" | "bad" | "neutral"; children: ReactNode }) {
  const tones = {
    ok: "bg-accent/10 text-accent border-accent/25",
    warn: "bg-warn/10 text-warn border-warn/25",
    bad: "bg-danger/10 text-danger border-danger/25",
    neutral: "bg-surface2 text-muted border-border2",
  };
  return (
    <span className={clsx("inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium", tones[tone])}>
      {children}
    </span>
  );
}

const ENGINE_SI: Record<string, { path: string; hex: string }> = {
  postgres: siPostgresql,
  mysql: siMysql,
  mariadb: siMariadb,
  mongodb: siMongodb,
  redis: siRedis,
};

export function EngineLogo({ engine, className }: { engine: string; className?: string }) {
  const si = ENGINE_SI[engine];
  if (si)
    return (
      <svg viewBox="0 0 24 24" role="img" aria-label={engine} className={className ?? "h-4 w-4 shrink-0"} style={{ fill: `#${si.hex}` }}>
        <path d={si.path} />
      </svg>
    );
  return <DatabaseIcon className={className ?? "h-4 w-4 shrink-0 text-muted"} />;
}

export function StatusDot({ status, live }: { status: "ok" | "bad" | "unknown"; live?: boolean }) {
  return <span className={clsx("status-dot", status, live && "live")} />;
}

export function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="animate-in overflow-hidden rounded-lg border border-border bg-surface">
      <table className="w-full text-left text-[13px]">
        <thead>
          <tr className="border-b border-border">
            {head.map((h) => (
              <th key={h} className="px-4 py-2.5 text-[11px] font-semibold tracking-wider text-faint">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border/60">{children}</tbody>
      </table>
    </div>
  );
}

export function Modal({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}

export function Confirm({
  trigger,
  title,
  desc,
  confirmLabel = "Confirm",
  destructive,
  requireText,
  onConfirm,
}: {
  trigger: ReactNode;
  title: string;
  desc?: string;
  confirmLabel?: string;
  destructive?: boolean;
  requireText?: string;
  onConfirm: () => void;
}) {
  const [typed, setTyped] = useState("");
  return (
    <AlertDialog onOpenChange={() => setTyped("")}>
      <AlertDialogTrigger render={trigger as React.ReactElement} />
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          {desc && <AlertDialogDescription>{desc}</AlertDialogDescription>}
        </AlertDialogHeader>
        {requireText && (
          <div className="space-y-1.5">
            <div className="text-[12px] text-muted">
              Type <span className="font-mono font-medium text-text">{requireText}</span> to confirm
            </div>
            <Input
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder={requireText}
              autoFocus
            />
          </div>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant={destructive ? "destructive" : "default"}
            disabled={!!requireText && typed !== requireText}
            onClick={onConfirm}
          >
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function Empty({ icon, title, hint, action }: { icon?: ReactNode; title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="animate-in flex flex-col items-center gap-2 rounded-lg border border-dashed border-border2 bg-surface/50 px-8 py-12 text-center">
      {icon && <div className="mb-1 text-faint">{icon}</div>}
      <div className="font-medium text-text">{title}</div>
      {hint && <div className="max-w-sm text-[13px] text-muted">{hint}</div>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

export function PageHeader({ title, hint, children }: { title: string; hint?: string; children?: ReactNode }) {
  return (
    <div className="mb-6 flex items-end justify-between">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        {hint && <p className="mt-0.5 text-[13px] text-muted">{hint}</p>}
      </div>
      <div className="flex gap-2">{children}</div>
    </div>
  );
}

export function Stat({ label, value, sub, icon, highlight }: { label: string; value: ReactNode; sub?: string; icon?: ReactNode; highlight?: boolean }) {
  return (
    <Card className={highlight ? "border-accent/40 bg-accent/5 p-4" : "p-4"}>
      <div className="flex items-center justify-between">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-faint">{label}</div>
        {icon && (
          <div className="flex h-7 w-7 items-center justify-center rounded-md border border-accent/20 bg-accent/10 text-accent">
            {icon}
          </div>
        )}
      </div>
      <div className={`mt-2 font-mono font-semibold leading-none tracking-tight ${highlight ? "text-3xl text-accent" : "text-[26px]"}`}>{value}</div>
      {sub && <div className="mt-1.5 text-[12px] text-muted">{sub}</div>}
    </Card>
  );
}

export function SkeletonRows({ n = 3 }: { n?: number }) {
  return (
    <div className="space-y-2">
      {Array.from({ length: n }).map((_, i) => (
        <div key={i} className="skeleton h-11" style={{ animationDelay: `${i * 80}ms` }} />
      ))}
    </div>
  );
}
