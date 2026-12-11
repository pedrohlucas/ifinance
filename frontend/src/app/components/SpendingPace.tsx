import { useLayoutEffect, useRef, useState } from "react";
import { brl, brlCompact, monthName } from "../lib/format";

interface Props {
  month: string;
  prevMonth: string;
  /** gasto acumulado por dia (índice 0 = dia 1). `current` termina em hoje no mês corrente. */
  current: number[];
  previous: number[];
}

const H = 260;
const PAD = { top: 16, right: 84, bottom: 28, left: 52 };

/** Gasto acumulado: este mês × mês anterior. Uma linha por mês, rótulo direto no fim de cada uma. */
export function SpendingPace({ month, prevMonth, current, previous }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [hover, setHover] = useState<number | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => e && setWidth(Math.max(280, e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const days = Math.max(previous.length, 28, current.length);
  const max = Math.max(1, ...current, ...previous) * 1.08;
  const iw = width - PAD.left - PAD.right;
  const ih = H - PAD.top - PAD.bottom;
  const x = (i: number) => PAD.left + (days <= 1 ? 0 : (i / (days - 1)) * iw);
  const y = (v: number) => PAD.top + ih - (v / max) * ih;
  const path = (vals: number[]) => vals.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const ticks = niceTicks(max);
  const lastCur = current.length - 1;
  const curName = cap(monthName(month));
  const prevName = cap(monthName(prevMonth));

  // rótulos diretos no fim das linhas, afastados se colidirem
  let yCur = y(current[lastCur] ?? 0);
  let yPrev = y(previous[previous.length - 1] ?? 0);
  if (Math.abs(yCur - yPrev) < 16 && lastCur === previous.length - 1) {
    if (yCur <= yPrev) yCur -= 8, yPrev += 8;
    else yCur += 8, yPrev -= 8;
  }

  function onMove(e: React.PointerEvent<SVGSVGElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * width;
    const i = Math.round(((px - PAD.left) / iw) * (days - 1));
    setHover(Math.min(days - 1, Math.max(0, i)));
  }

  const hv = hover !== null ? { cur: current[hover], prev: previous[hover] } : null;

  return (
    <div ref={ref} className="relative">
      <svg
        width={width}
        height={H}
        viewBox={`0 0 ${width} ${H}`}
        role="img"
        aria-label={`Gasto acumulado em ${curName} comparado com ${prevName}`}
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
        className="block touch-none select-none"
      >
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} stroke="var(--border)" strokeWidth={1} />
            <text x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end" fontSize={11} fill="var(--faint)">
              {brlCompact(t)}
            </text>
          </g>
        ))}
        {[1, 5, 10, 15, 20, 25, days].map((d) => (
          <text key={d} x={x(d - 1)} y={H - 8} textAnchor="middle" fontSize={11} fill="var(--faint)">
            {d}
          </text>
        ))}

        <path d={path(previous)} fill="none" stroke="var(--series-ref)" strokeWidth={2} strokeDasharray="5 4" />
        <path d={path(current)} fill="none" stroke="var(--series-1)" strokeWidth={2.5} strokeLinejoin="round" />
        {lastCur >= 0 && (
          <circle cx={x(lastCur)} cy={y(current[lastCur] ?? 0)} r={4.5} fill="var(--series-1)" stroke="var(--surface)" strokeWidth={2} />
        )}

        <text x={x(previous.length - 1) + 8} y={yPrev} dy="0.32em" fontSize={12} fill="var(--muted)">
          {prevName}
        </text>
        {lastCur >= 0 && (
          <text x={x(lastCur) + 8} y={yCur} dy="0.32em" fontSize={12} fontWeight={600} fill="var(--text)">
            {curName}
          </text>
        )}

        {hover !== null && (
          <g pointerEvents="none">
            <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={PAD.top + ih} stroke="var(--faint)" strokeWidth={1} />
            {hv?.prev !== undefined && <circle cx={x(hover)} cy={y(hv.prev)} r={4} fill="var(--series-ref)" stroke="var(--surface)" strokeWidth={2} />}
            {hv?.cur !== undefined && <circle cx={x(hover)} cy={y(hv.cur)} r={4} fill="var(--series-1)" stroke="var(--surface)" strokeWidth={2} />}
          </g>
        )}
      </svg>

      {hover !== null && (
        <div
          className="pointer-events-none absolute top-2 z-10 min-w-44 rounded-lg border border-line bg-surface-2 px-3 py-2 text-xs shadow-lg"
          style={{ left: Math.min(Math.max(x(hover) - 88, 0), width - 184) }}
        >
          <p className="mb-1 font-semibold">Até o dia {hover + 1}</p>
          <Row color="var(--series-1)" label={curName} value={hv?.cur} />
          <Row color="var(--series-ref)" label={prevName} value={hv?.prev} />
        </div>
      )}
    </div>
  );
}

function Row({ color, label, value }: { color: string; label: string; value: number | undefined }) {
  return (
    <p className="flex items-center justify-between gap-4">
      <span className="flex items-center gap-1.5 text-muted">
        <span className="inline-block h-0.5 w-3 rounded" style={{ background: color }} />
        {label}
      </span>
      <span className="num font-semibold">{value === undefined ? "—" : brl(value)}</span>
    </p>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function niceTicks(max: number): number[] {
  const raw = max / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = 0; v <= max; v += step) out.push(v);
  return out;
}
