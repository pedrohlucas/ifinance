import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { CashflowDay } from "../../api";
import type { MonthSplit } from "../period";
import { brl, dayLabel, monthName, signedBrl } from "../text";

const FLOW_H = 190; // painel de cima: hastes diárias
const GAP = 28;
const RUN_H = 120; // painel de baixo: resultado acumulado
const AXIS_H = 26;
const PAD_X = 8;
const LABEL_W = 0;

interface Props {
  month: string;
  days: CashflowDay[];
  today: string;
  split: MonthSplit;
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0); // 0 = ainda não medido: não desenha para não empurrar o layout
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => entry && setWidth(entry.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

/** Rótulo do valor final: abaixo do ponto se negativo, acima se positivo — sem sair do painel. */
function endLabelY(pointY: number, negative: boolean, runTop: number): number {
  const below = pointY + 20;
  const above = pointY - 14;
  const panelBottom = runTop + RUN_H;
  if (negative) return below <= panelBottom ? below : above;
  return above >= runTop + 12 ? above : below;
}

export function CashflowChart({ month, days, today, split }: Props) {
  const [wrapRef, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const clipId = useId();

  const { isCurrentMonth, cutoff } = split;
  const hasScheduled = cutoff < days.length - 1 && days.slice(cutoff + 1).some((d) => d.income || d.expenses);

  const geo = useMemo(() => {
    const plotW = Math.max(width - PAD_X * 2 - LABEL_W, 100);
    const step = plotW / days.length;
    const x = (i: number) => PAD_X + LABEL_W + step * (i + 0.5);

    const maxIn = Math.max(...days.map((d) => d.income), 0);
    const maxOut = Math.max(...days.map((d) => d.expenses), 0);
    const flowScale = (FLOW_H - 18) / Math.max(maxIn + maxOut, 1);
    const baseline = 9 + maxIn * flowScale;

    const runTop = FLOW_H + GAP;
    const values = days.map((d) => d.cumulative);
    const lo = Math.min(...values, 0);
    const hi = Math.max(...values, 0);
    const runScale = (RUN_H - 16) / Math.max(hi - lo, 1);
    const yRun = (v: number) => runTop + 8 + (hi - v) * runScale;

    const pts = days.map((d, i) => `${x(i).toFixed(1)},${yRun(d.cumulative).toFixed(1)}`);
    const realPath = `M${pts.slice(0, cutoff + 1).join("L")}`;
    const schedPath = hasScheduled ? `M${pts.slice(cutoff).join("L")}` : "";

    const biggestIn = maxIn > 0 ? days.findIndex((d) => d.income === maxIn) : -1;
    const biggestOut = maxOut > 0 ? days.findIndex((d) => d.expenses === maxOut) : -1;

    return {
      step, x, flowScale, baseline, runTop, yRun, zeroY: yRun(0), realPath, schedPath,
      biggestIn, biggestOut, stemW: Math.max(2, Math.min(6, step * 0.32)),
    };
  }, [width, days, cutoff, hasScheduled]);

  const totalH = FLOW_H + GAP + RUN_H + AXIS_H;
  const endIdx = cutoff;
  const endDay = days[endIdx];
  const tickEvery = width < 520 ? 5 : 1;
  const activeDay = active !== null ? days[active] : undefined;

  function onKey(e: KeyboardEvent<SVGSVGElement>) {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      const dir = e.key === "ArrowRight" ? 1 : -1;
      setActive((a) => Math.min(days.length - 1, Math.max(0, (a ?? endIdx) + dir)));
    }
    if (e.key === "Escape") setActive(null);
  }

  const summary = endDay
    ? `Fluxo de caixa de ${monthName(month)}: resultado acumulado de ${signedBrl(endDay.cumulative)} até ${dayLabel(endDay.date)}. Use as setas para ver cada dia.`
    : "Sem dados";

  return (
    <div ref={wrapRef} className="relative w-full min-w-0">
      {width > 0 && (
      <svg
        width={width}
        height={totalH}
        role="group"
        aria-roledescription="gráfico"
        aria-label={summary}
        tabIndex={0}
        onKeyDown={onKey}
        onBlur={() => setActive(null)}
        onMouseLeave={() => setActive(null)}
        className="block select-none"
      >
        <defs>
          <clipPath id={`${clipId}-above`}>
            <rect x={0} y={geo.runTop - 4} width={width} height={Math.max(geo.zeroY - geo.runTop + 4, 0)} />
          </clipPath>
          <clipPath id={`${clipId}-below`}>
            <rect x={0} y={geo.zeroY} width={width} height={Math.max(geo.runTop + RUN_H - geo.zeroY, 0)} />
          </clipPath>
        </defs>

        {/* ---- painel 1: entradas (para cima) e saídas (para baixo) por dia ---- */}
        <line x1={PAD_X} x2={width - PAD_X} y1={geo.baseline} y2={geo.baseline} stroke="var(--color-ink)" strokeWidth={1} />
        {days.map((d, i) => {
          const future = i > cutoff;
          const op = future ? 0.3 : 1;
          return (
            <g key={d.date} opacity={op}>
              {d.income > 0 && (
                <rect
                  x={geo.x(i) - geo.stemW / 2}
                  y={geo.baseline - d.income * geo.flowScale}
                  width={geo.stemW}
                  height={Math.max(d.income * geo.flowScale, 1)}
                  fill="var(--color-cobalt)"
                />
              )}
              {d.expenses > 0 && (
                <rect
                  x={geo.x(i) - geo.stemW / 2}
                  y={geo.baseline}
                  width={geo.stemW}
                  height={Math.max(d.expenses * geo.flowScale, 1)}
                  fill="var(--color-ink)"
                />
              )}
            </g>
          );
        })}
        {/* rótulo direto só no maior dia de entrada e no maior de saída */}
        {geo.biggestIn >= 0 && days[geo.biggestIn] && (
          <text
            x={geo.x(geo.biggestIn) + geo.stemW}
            y={geo.baseline - days[geo.biggestIn]!.income * geo.flowScale + 10}
            className="stretch-narrow fill-cobalt text-[12px] font-semibold"
            textAnchor={geo.x(geo.biggestIn) > width * 0.8 ? "end" : "start"}
            dx={geo.x(geo.biggestIn) > width * 0.8 ? -geo.stemW * 2 : 4}
          >
            +{brl(days[geo.biggestIn]!.income)}
          </text>
        )}
        {geo.biggestOut >= 0 && days[geo.biggestOut] && (
          <text
            x={geo.x(geo.biggestOut) + geo.stemW}
            y={geo.baseline + days[geo.biggestOut]!.expenses * geo.flowScale - 2}
            className="stretch-narrow fill-ink text-[12px] font-semibold"
            textAnchor={geo.x(geo.biggestOut) > width * 0.8 ? "end" : "start"}
            dx={geo.x(geo.biggestOut) > width * 0.8 ? -geo.stemW * 2 : 4}
          >
            −{brl(days[geo.biggestOut]!.expenses)}
          </text>
        )}

        {/* ---- painel 2: resultado acumulado ---- */}
        <line
          x1={PAD_X} x2={width - PAD_X} y1={geo.zeroY} y2={geo.zeroY}
          stroke="var(--color-rule)" strokeWidth={1}
        />
        <text x={width - PAD_X} y={geo.zeroY - 5} textAnchor="end" className="stretch-narrow fill-graphite text-[11px]">
          zero
        </text>
        <path
          d={`${geo.realPath}L${geo.x(cutoff)},${geo.zeroY}L${geo.x(0)},${geo.zeroY}Z`}
          fill="var(--color-alert)" opacity={0.09} clipPath={`url(#${clipId}-below)`}
        />
        <g fill="none" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round">
          <path d={geo.realPath} stroke="var(--color-ink)" clipPath={`url(#${clipId}-above)`} />
          <path d={geo.realPath} stroke="var(--color-alert)" clipPath={`url(#${clipId}-below)`} />
          {geo.schedPath && (
            <path d={geo.schedPath} stroke="var(--color-graphite)" strokeDasharray="3 4" strokeWidth={1.5} />
          )}
        </g>
        {endDay && (
          <>
            <circle
              cx={geo.x(endIdx)} cy={geo.yRun(endDay.cumulative)} r={4}
              fill={endDay.cumulative < 0 ? "var(--color-alert)" : "var(--color-ink)"}
            />
            <text
              x={geo.x(endIdx)}
              y={endLabelY(geo.yRun(endDay.cumulative), endDay.cumulative < 0, geo.runTop)}
              textAnchor={geo.x(endIdx) > width * 0.75 ? "end" : "middle"}
              dx={geo.x(endIdx) > width * 0.75 ? -10 : 0}
              className={`text-[13px] font-semibold ${endDay.cumulative < 0 ? "fill-alert" : "fill-ink"}`}
              stroke="var(--color-paper)"
              strokeWidth={5}
              strokeLinejoin="round"
              paintOrder="stroke"
            >
              {signedBrl(endDay.cumulative)}
              <tspan className="fill-graphite font-normal">{isCurrentMonth ? " hoje" : ` em ${dayLabel(endDay.date)}`}</tspan>
            </text>
          </>
        )}

        {/* ---- eixo dos dias ---- */}
        {days.map((d, i) =>
          (i + 1) % tickEvery === 0 || i === 0 ? (
            <text
              key={d.date}
              x={geo.x(i)}
              y={totalH - 8}
              textAnchor="middle"
              className={`stretch-narrow text-[11px] ${d.date === today ? "fill-ink font-bold" : "fill-graphite"}`}
            >
              {i + 1}
            </text>
          ) : null,
        )}

        {/* ---- marcador do dia ativo + áreas de hover ---- */}
        {active !== null && (
          <line
            x1={geo.x(active)} x2={geo.x(active)} y1={0} y2={totalH - AXIS_H + 4}
            stroke="var(--color-ink)" strokeWidth={1} strokeDasharray="2 3"
          />
        )}
        {days.map((d, i) => (
          <rect
            key={d.date}
            x={geo.x(i) - geo.step / 2}
            y={0}
            width={geo.step}
            height={totalH}
            fill="transparent"
            onPointerEnter={() => setActive(i)}
            onPointerDown={() => setActive(i)}
          />
        ))}
      </svg>
      )}
      {width === 0 && <div style={{ height: totalH }} aria-hidden="true" />}

      {activeDay && active !== null && (
        <div
          className="pointer-events-none absolute top-0 z-10 w-48 border border-ink bg-paper px-3 py-2 text-sm"
          style={{
            left: Math.min(Math.max(geo.x(active) - 96, 0), Math.max(width - 192, 0)),
          }}
          aria-hidden="true"
        >
          <p className="font-semibold">
            {dayLabel(activeDay.date)}
            {active > cutoff && <span className="font-normal text-graphite"> (agendado)</span>}
          </p>
          <dl className="mt-1 grid grid-cols-[1fr_auto] gap-x-3">
            <dt className="text-graphite">Entrou</dt>
            <dd className="text-right text-cobalt">{brl(activeDay.income)}</dd>
            <dt className="text-graphite">Saiu</dt>
            <dd className="text-right">{brl(activeDay.expenses)}</dd>
            <dt className="text-graphite">No mês</dt>
            <dd className={`text-right font-semibold ${activeDay.cumulative < 0 ? "text-alert" : ""}`}>
              {signedBrl(activeDay.cumulative)}
            </dd>
          </dl>
        </div>
      )}

      <p className="sr-only" aria-live="polite">
        {activeDay
          ? `${dayLabel(activeDay.date)}${active !== null && active > cutoff ? ", agendado" : ""}: entrou ${brl(activeDay.income)}, saiu ${brl(activeDay.expenses)}, resultado no mês ${signedBrl(activeDay.cumulative)}.`
          : ""}
      </p>

      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm text-graphite">
        <li className="flex items-center gap-2">
          <span className="inline-block h-3 w-1.5 bg-cobalt" aria-hidden="true" /> Entradas do dia
        </li>
        <li className="flex items-center gap-2">
          <span className="inline-block h-3 w-1.5 bg-ink" aria-hidden="true" /> Saídas do dia
        </li>
        <li className="flex items-center gap-2">
          <span className="inline-block h-0.5 w-4 bg-ink" aria-hidden="true" /> Resultado acumulado no mês
        </li>
        {hasScheduled && (
          <li className="flex items-center gap-2">
            <span className="inline-block w-4 border-t-2 border-dashed border-graphite" aria-hidden="true" /> Parcelas já agendadas
          </li>
        )}
      </ul>
    </div>
  );
}
