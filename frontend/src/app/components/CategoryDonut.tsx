import { useState } from "react";
import { brl, pct } from "../lib/format";
import { go } from "../lib/hooks";

interface Cat {
  category: string;
  category_label: string;
  total: number;
}

const COLORS = ["var(--cat-1)", "var(--cat-2)", "var(--cat-3)", "var(--cat-4)", "var(--cat-5)"];
const OTHER = "var(--series-ref)";
const MAX_SLICES = 5; // + "Outras": rosca com mais de 6 fatias vira leitura impossível

const SIZE = 200;
const C = SIZE / 2;
const R_OUT = 92;
const R_IN = 62;

/** Fatia de anel entre os ângulos a0 e a1 (radianos, 0 = 3 h, sentido horário). */
function arc(r0: number, r1: number, a0: number, a1: number): string {
  const large = a1 - a0 > Math.PI ? 1 : 0;
  const p = (r: number, a: number) => `${C + r * Math.cos(a)},${C + r * Math.sin(a)}`;
  return `M${p(r1, a0)}A${r1},${r1} 0 ${large} 1 ${p(r1, a1)}L${p(r0, a1)}A${r0},${r0} 0 ${large} 0 ${p(r0, a0)}Z`;
}

/**
 * Para onde foi o dinheiro: rosca com as 5 maiores categorias + "Outras", total no centro, e a
 * legenda ao lado com valor e % (a rosca dá a proporção; a legenda dá os números para comparar).
 * Passar o mouse (ou focar) numa fatia ou linha destaca as duas; clicar abre as transações.
 */
export function CategoryDonut({
  data,
  month,
  onSelect,
  totalLabel = "Total do mês",
  selected,
}: {
  data: Cat[];
  month?: string;
  /** Em vez de abrir Transações, avisa quem usa (ex.: filtrar a lista da fatura). */
  onSelect?: (category: string) => void;
  totalLabel?: string;
  /** Categoria escolhida fora daqui: fica destacada. */
  selected?: string | null;
}) {
  const [active, setActive] = useState<number | null>(null);
  const total = data.reduce((s, c) => s + Math.max(0, c.total), 0);
  if (!total) return <p className="py-6 text-sm text-muted">Sem gastos neste mês.</p>;

  const positive = data.filter((c) => c.total > 0);
  const top = positive.slice(0, MAX_SLICES);
  const restItems = positive.slice(MAX_SLICES);
  const rest = restItems.reduce((s, c) => s + c.total, 0);
  const slices = [
    ...top.map((c, i) => ({ ...c, color: COLORS[i]! })),
    ...(rest > 0
      ? [{ category: "", category_label: `Outras (${restItems.length})`, total: rest, color: OTHER }]
      : []),
  ];

  let angle = -Math.PI / 2;
  const arcs = slices.map((s) => {
    const sweep = (s.total / total) * Math.PI * 2;
    const a0 = angle;
    const a1 = angle + Math.min(sweep, Math.PI * 2 - 1e-4); // fatia única: círculo quase fechado
    angle += sweep;
    return { a0, a1 };
  });

  const open = (c: Cat) => {
    if (!c.category) return;
    if (onSelect) onSelect(c.category);
    else go("transactions", { categoria: c.category, ...(month ? { mes: month } : {}), tipo: "expense" });
  };
  const picked = selected ? slices.findIndex((s) => s.category === selected) : -1;
  const lit = active ?? (picked >= 0 ? picked : null);
  const shown = lit !== null ? slices[lit] : null;

  return (
    <div className="grid items-center gap-6 sm:grid-cols-[200px_minmax(0,1fr)]">
      <svg
        viewBox={`0 0 ${SIZE} ${SIZE}`}
        className="mx-auto w-48 max-w-full select-none sm:w-full"
        role="img"
        aria-label={`Gasto por categoria: ${slices.map((s) => `${s.category_label} ${pct(s.total / total)}`).join(", ")}`}
        onPointerLeave={() => setActive(null)}
      >
        {slices.map((s, i) => {
          const { a0, a1 } = arcs[i]!;
          const on = lit === i;
          return (
            <path
              key={s.category_label}
              d={arc(R_IN, on ? R_OUT + 4 : R_OUT, a0, a1)}
              fill={s.color}
              stroke="var(--surface)"
              strokeWidth={2}
              strokeLinejoin="round"
              opacity={lit === null || on ? 1 : 0.4}
              className={s.category ? "cursor-pointer" : ""}
              style={{ transition: "opacity 120ms, d 120ms" }}
              onPointerEnter={() => setActive(i)}
              onClick={() => open(s)}
            >
              <title>{`${s.category_label}: ${brl(s.total)} (${pct(s.total / total)})`}</title>
            </path>
          );
        })}
        <text x={C} y={C - 12} textAnchor="middle" fontSize={11} fill="var(--muted)">
          {shown ? (shown.category_label.length > 20 ? `${shown.category_label.slice(0, 19)}…` : shown.category_label) : totalLabel}
        </text>
        <text x={C} y={C + 10} textAnchor="middle" fontSize={19} fontWeight={700} fill="var(--text)" className="num">
          {brl(shown ? shown.total : total)}
        </text>
        <text x={C} y={C + 28} textAnchor="middle" fontSize={11} fill="var(--muted)">
          {shown ? pct(shown.total / total) : `${positive.length} categorias`}
        </text>
      </svg>

      <ul className="flex flex-col" onPointerLeave={() => setActive(null)}>
        {slices.map((s, i) => {
          const body = (
            <>
              <span className="inline-block size-3 shrink-0 rounded-sm" style={{ background: s.color }} aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate text-left">{s.category_label}</span>
              <span className="num shrink-0 font-semibold">{brl(s.total)}</span>
              <span className="num w-10 shrink-0 text-right text-xs text-muted">{pct(s.total / total)}</span>
            </>
          );
          const cls = `flex w-full items-center gap-3 rounded-lg px-2 py-2 text-sm transition-opacity ${
            lit !== null && lit !== i ? "opacity-50" : ""
          } ${lit === i ? "bg-surface-2" : ""}`;
          return (
            <li key={s.category_label}>
              {s.category ? (
                <button
                  type="button"
                  className={cls}
                  onPointerEnter={() => setActive(i)}
                  onFocus={() => setActive(i)}
                  onBlur={() => setActive(null)}
                  onClick={() => open(s)}
                  title={onSelect ? "Filtrar por esta categoria" : "Ver transações desta categoria"}
                >
                  {body}
                </button>
              ) : (
                <div className={cls} onPointerEnter={() => setActive(i)}>
                  {body}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
