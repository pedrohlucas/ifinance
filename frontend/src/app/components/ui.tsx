import type { ReactNode } from "react";
import { signed } from "../lib/format";

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`min-w-0 rounded-2xl border border-line bg-surface p-5 ${className}`}>{children}</section>;
}

export function CardTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-4 flex items-baseline justify-between gap-3">
      <h2 className="text-[15px] font-semibold">{children}</h2>
      {aside && <div className="text-sm text-muted">{aside}</div>}
    </div>
  );
}

export function Kpi({
  label,
  value,
  tone = "neutral",
  children,
}: {
  label: string;
  value: string;
  tone?: "neutral" | "pos" | "neg";
  children?: ReactNode;
}) {
  const color = tone === "pos" ? "text-pos" : tone === "neg" ? "text-neg" : "text-fg";
  return (
    <Card className="flex flex-col gap-1">
      <span className="text-sm text-muted">{label}</span>
      <span className={`num text-[26px] leading-tight font-bold tracking-tight ${color}`}>{value}</span>
      {children && <div className="mt-1 text-[13px] leading-snug text-muted">{children}</div>}
    </Card>
  );
}

/** Valor com sinal e cor: negativo em vermelho, positivo neutro (ou verde com `positive="pos"`). */
export function Money({ value, positive = "neutral" }: { value: number; positive?: "neutral" | "pos" }) {
  const cls = value < 0 ? "text-neg" : positive === "pos" ? "text-pos" : "";
  return <span className={`num font-semibold ${cls}`}>{signed(value)}</span>;
}

export function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "accent" | "warn" }) {
  const cls =
    tone === "accent" ? "bg-accent-soft text-accent" : tone === "warn" ? "bg-warn/15 text-warn" : "bg-surface-2 text-muted";
  return <span className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${cls}`}>{children}</span>;
}

export function Button({
  children,
  onClick,
  variant = "ghost",
  disabled,
  type = "button",
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: "primary" | "ghost" | "danger";
  disabled?: boolean;
  type?: "button" | "submit";
}) {
  const cls =
    variant === "primary"
      ? "bg-accent text-white border-accent hover:brightness-110"
      : variant === "danger"
        ? "border-line text-neg hover:bg-surface-2"
        : "border-line text-fg hover:bg-surface-2";
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex min-h-9 items-center justify-center gap-2 rounded-lg border px-3.5 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-60 ${cls}`}
    >
      {children}
    </button>
  );
}

/** Esqueleto no lugar dos cards enquanto carrega: a página não "pula" quando os dados chegam. */
export function Loading({ label = "Carregando…" }: { label?: string }) {
  const block = "animate-pulse rounded-2xl border border-line bg-surface";
  return (
    <div className="flex flex-col gap-4" role="status" aria-label={label}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className={`${block} h-32`} />
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className={`${block} h-80 lg:col-span-2`} />
        <div className={`${block} h-80`} />
      </div>
    </div>
  );
}

/** Etiqueta de tag (#viagem). Com `onRemove`, vira um chip removível. */
export function TagChip({ name, onRemove, onClick }: { name: string; onRemove?: () => void; onClick?: () => void }) {
  const base = "inline-flex max-w-40 items-center gap-1 rounded-full border border-accent/30 bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent";
  const label = <span className="truncate">#{name}</span>;
  if (onRemove)
    return (
      <span className={base}>
        {label}
        <button type="button" onClick={onRemove} aria-label={`Remover tag ${name}`} className="-mr-1 rounded-full p-0.5 hover:bg-accent/20">
          <svg viewBox="0 0 24 24" className="size-3" fill="none" stroke="currentColor" strokeWidth={2.5} aria-hidden="true">
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
      </span>
    );
  if (onClick)
    return (
      <button type="button" onClick={onClick} className={`${base} hover:border-accent`}>
        {label}
      </button>
    );
  return <span className={base}>{label}</span>;
}

export function ErrorBox({ message }: { message: string }) {
  return (
    <Card>
      <p className="font-semibold">Não foi possível carregar.</p>
      <p className="mt-1 text-sm text-muted">{message}</p>
    </Card>
  );
}
