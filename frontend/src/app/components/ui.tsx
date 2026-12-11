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
      className={`inline-flex min-h-9 items-center justify-center gap-2 rounded-lg border px-3.5 text-sm font-medium transition disabled:cursor-progress disabled:opacity-60 ${cls}`}
    >
      {children}
    </button>
  );
}

export function Loading({ label = "Carregando…" }: { label?: string }) {
  return <p className="py-16 text-center text-muted">{label}</p>;
}

export function ErrorBox({ message }: { message: string }) {
  return (
    <Card>
      <p className="font-semibold">Não foi possível carregar.</p>
      <p className="mt-1 text-sm text-muted">{message}</p>
    </Card>
  );
}
