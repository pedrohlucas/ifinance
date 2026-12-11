import { useState } from "react";
import type { MonthPoint } from "../lib/api";
import { niceTicks, signedBar, topRoundedBar, useWidth } from "../lib/chart";
import { brl, brlCompact, monthTitle, signed } from "../lib/format";

const BARS_H = 220;
const NET_H = 84;
const GAP = 22; // entre o painel de barras e o de resultado
const PAD = { top: 10, right: 8, bottom: 22, left: 56 };
const LETTERS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

/**
 * Receita × gasto de cada mês (barras lado a lado) e, alinhado embaixo, o resultado do mês
 * (verde acima de zero, vermelho abaixo). Dois painéis com escalas próprias, nunca dois eixos no mesmo.
 * Meses depois do atual aparecem apagados (só parcelas agendadas). Clicar num mês abre a Visão geral dele.
 */
export function MonthBars({
  months,
  currentMonth,
  onSelect,
}: {
  months: MonthPoint[];
  currentMonth: string;
  onSelect: (month: string) => void;
}) {
  const { ref, width } = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const H = PAD.top + BARS_H + GAP + NET_H + PAD.bottom;
  const iw = width - PAD.left - PAD.right;
  const band = iw / months.length;
  const groupW = Math.min(band * 0.7, 44);
  const barW = (groupW - 2) / 2;
  const x0 = (i: number) => PAD.left + i * band + (band - groupW) / 2;

  const max = Math.max(1, ...months.flatMap((m) => [m.income, m.expenses])) * 1.05;
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1] ?? max;
  const y = (v: number) => PAD.top + BARS_H - (v / top) * BARS_H;

  const netMax = Math.max(1, ...months.map((m) => Math.abs(m.net)));
  const netTop = PAD.top + BARS_H + GAP;
  const zero = netTop + NET_H / 2;
  const ny = (v: number) => zero - (v / netMax) * (NET_H / 2 - 2);
  const netW = Math.min(band * 0.45, 28);

  const isFuture = (m: string) => m > currentMonth;
  const hv = hover !== null ? months[hover] : null;

  return (
    <div ref={ref} className="relative">
      <svg
        width={width}
        height={H}
        viewBox={`0 0 ${width} ${H}`}
        role="img"
        aria-label="Receita e gasto de cada mês, com o resultado do mês embaixo"
        className="block select-none"
        onPointerLeave={() => setHover(null)}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} stroke="var(--border)" strokeWidth={1} />
            <text x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end" fontSize={11} fill="var(--faint)">
              {brlCompact(t)}
            </text>
          </g>
        ))}
        <text x={PAD.left - 8} y={zero} dy="0.32em" textAnchor="end" fontSize={11} fill="var(--faint)">
          R$ 0
        </text>
        <text x={PAD.left - 8} y={netTop + 6} dy="0.32em" textAnchor="end" fontSize={10} fill="var(--faint)">
          sobra
        </text>
        <text x={PAD.left - 8} y={netTop + NET_H - 6} dy="0.32em" textAnchor="end" fontSize={10} fill="var(--faint)">
          falta
        </text>
        <line x1={PAD.left} x2={width - PAD.right} y1={zero} y2={zero} stroke="var(--faint)" strokeWidth={1} />

        {months.map((m, i) => {
          const future = isFuture(m.month);
          const op = future ? 0.35 : hover === null || hover === i ? 1 : 0.55;
          const bx = x0(i);
          const nx = PAD.left + i * band + (band - netW) / 2;
          return (
            <g key={m.month} opacity={op} style={{ transition: "opacity 120ms" }}>
              <path d={topRoundedBar(bx, y(m.income), barW, y(0) - y(m.income))} fill="var(--series-2)" />
              <path d={topRoundedBar(bx + barW + 2, y(m.expenses), barW, y(0) - y(m.expenses))} fill="var(--series-1)" />
              <path d={signedBar(nx, zero, netW, ny(m.net))} fill={m.net < 0 ? "var(--neg)" : "var(--pos)"} />
              <text
                x={PAD.left + i * band + band / 2}
                y={H - 6}
                textAnchor="middle"
                fontSize={11}
                fontWeight={m.month === currentMonth ? 700 : 400}
                fill={m.month === currentMonth ? "var(--text)" : "var(--faint)"}
              >
                {LETTERS[i]}
              </text>
            </g>
          );
        })}

        {/* alvos de clique/hover: a coluna inteira do mês */}
        {months.map((m, i) => (
          <rect
            key={m.month}
            x={PAD.left + i * band}
            y={PAD.top}
            width={band}
            height={H - PAD.top}
            fill={hover === i ? "var(--text)" : "transparent"}
            fillOpacity={hover === i ? 0.04 : 0}
            className="cursor-pointer"
            onPointerEnter={() => setHover(i)}
            onClick={() => onSelect(m.month)}
          >
            <title>{`${monthTitle(m.month)}: receita ${brl(m.income)}, gasto ${brl(m.expenses)}`}</title>
          </rect>
        ))}
      </svg>

      {hv && hover !== null && (
        <div
          className="pointer-events-none absolute top-0 z-10 w-52 rounded-lg border border-line bg-surface-2 px-3 py-2 text-xs shadow-lg"
          style={{ left: Math.min(Math.max(PAD.left + hover * band + band / 2 - 104, 0), width - 208) }}
        >
          <p className="mb-1 font-semibold">
            {monthTitle(hv.month)}
            {hv.month === currentMonth && <span className="font-normal text-muted"> · até hoje</span>}
            {isFuture(hv.month) && <span className="font-normal text-warn"> · só agendado</span>}
          </p>
          <TipRow color="var(--series-2)" label="Receita" value={brl(hv.income)} />
          <TipRow color="var(--series-1)" label="Gasto" value={brl(hv.expenses)} />
          <p className="mt-1 flex justify-between gap-3 border-t border-line pt-1">
            <span className="text-muted">Resultado</span>
            <span className={`num font-semibold ${hv.net < 0 ? "text-neg" : "text-pos"}`}>{signed(hv.net)}</span>
          </p>
          <p className="mt-1 text-faint">Clique para abrir o mês</p>
        </div>
      )}
    </div>
  );
}

function TipRow({ color, label, value }: { color: string; label: string; value: string }) {
  return (
    <p className="flex items-center justify-between gap-3">
      <span className="flex items-center gap-1.5 text-muted">
        <span className="inline-block size-2.5 rounded-sm" style={{ background: color }} />
        {label}
      </span>
      <span className="num font-semibold">{value}</span>
    </p>
  );
}

export function MonthBarsLegend() {
  const item = (color: string, label: string) => (
    <span className="flex items-center gap-1.5">
      <span className="inline-block size-2.5 rounded-sm" style={{ background: color }} />
      {label}
    </span>
  );
  return (
    <span className="flex flex-wrap items-center gap-3 text-xs">
      {item("var(--series-2)", "Receita")}
      {item("var(--series-1)", "Gasto")}
    </span>
  );
}
