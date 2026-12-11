import { useMemo, useState, type ReactNode } from "react";
import type { AppContext } from "../App";
import { Card, CardTitle, ErrorBox, Kpi, Loading } from "../components/ui";
import { api, type Plan } from "../lib/api";
import { niceTicks, useWidth } from "../lib/chart";
import { brl, brlCompact, monthShort, monthTitle, signed } from "../lib/format";
import { useLoad } from "../lib/hooks";

const QUICK = [1, 3, 6, 10, 12];
const MIN_MONTHS = 12;

/** "1.234,56" ou "1234.56" → número; vazio/inválido → 0. */
function parseMoney(s: string): number {
  const t = s.replace(/[^\d,.-]/g, "");
  const n = Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Parcela fixa (Price). Juros 0 → valor dividido igualmente. */
function installment(value: number, n: number, ratePct: number): number {
  const r = ratePct / 100;
  if (!value || n < 1) return 0;
  if (r <= 0) return value / n;
  return (value * r) / (1 - (1 + r) ** -n);
}

interface Row {
  month: string;
  daily: number;
  committed: number;
  count: number;
  added: number;
  total: number;
  left: number;
}

export function Simulate({ ctx }: { ctx: AppContext }) {
  const state = useLoad(() => api.plan(36), [ctx.reloadKey]);
  if (state.kind === "loading") return <Loading />;
  if (state.kind === "error") return <ErrorBox message={state.message} />;
  return <Simulator plan={state.data} />;
}

function Simulator({ plan }: { plan: Plan }) {
  const [valueText, setValueText] = useState("");
  const [count, setCount] = useState(10);
  const [rateText, setRateText] = useState("0");
  const [start, setStart] = useState(0); // índice em plan.months (0 = próximo mês)
  const [allPlans, setAllPlans] = useState(false);

  const value = parseMoney(valueText);
  const rate = Math.min(20, parseMoney(rateText));
  const pmt = installment(value, count, rate);
  const totalPaid = pmt * count;
  const interest = totalPaid - value;

  const rows: Row[] = useMemo(() => {
    const span = Math.min(plan.months.length, Math.max(MIN_MONTHS, value ? start + count : 0));
    return plan.months.slice(0, span).map((m, i) => {
      const added = value && i >= start && i < start + count ? pmt : 0;
      const total = plan.avg_daily + m.installments + added;
      return { month: m.month, daily: plan.avg_daily, committed: m.installments, count: m.count, added, total, left: plan.avg_income - total };
    });
  }, [plan, value, start, count, pmt]);

  const withPurchase = rows.filter((r) => r.added > 0);
  const worst = (withPurchase.length ? withPurchase : rows).reduce((a, r) => (r.left < a.left ? r : a), rows[0]!);
  const redMonths = rows.filter((r) => r.left < 0);
  const nowLeft = plan.avg_income - plan.avg_expenses;
  const noBase = plan.base_months.length === 0;
  const overLimit = plan.has_card && value > plan.available_credit;

  return (
    <div className="flex flex-col gap-5">
      <Card>
        <CardTitle aside="Simulação: nada é gravado">Quero comprar</CardTitle>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-[1.2fr_1.6fr_0.8fr_1fr]">
          <Field label="Valor da compra">
            <div className="flex items-center rounded-lg border border-line bg-surface-2 focus-within:border-accent">
              <span className="pl-3 text-muted">R$</span>
              <input
                inputMode="decimal"
                autoFocus
                placeholder="0,00"
                value={valueText}
                onChange={(e) => setValueText(e.target.value)}
                className="num min-h-10 w-full bg-transparent px-2 text-lg font-semibold outline-none"
                aria-label="Valor da compra em reais"
              />
            </div>
          </Field>
          <Field label={`Parcelas: ${count}x`}>
            <div className="flex flex-wrap items-center gap-1.5">
              {QUICK.map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setCount(n)}
                  aria-pressed={count === n}
                  className={`min-h-10 min-w-10 rounded-lg border px-2 text-sm font-semibold ${
                    count === n ? "border-accent bg-accent-soft text-accent" : "border-line text-muted hover:text-fg"
                  }`}
                >
                  {n === 1 ? "À vista" : `${n}x`}
                </button>
              ))}
              <input
                type="number"
                min={1}
                max={24}
                value={count}
                onChange={(e) => setCount(Math.min(24, Math.max(1, Math.round(Number(e.target.value) || 1))))}
                className="num min-h-10 w-16 rounded-lg border border-line bg-surface-2 px-2 text-sm"
                aria-label="Número de parcelas (1 a 24)"
              />
            </div>
          </Field>
          <Field label="Juros ao mês">
            <div className="flex items-center rounded-lg border border-line bg-surface-2 focus-within:border-accent">
              <input
                inputMode="decimal"
                value={rateText}
                onChange={(e) => setRateText(e.target.value)}
                className="num min-h-10 w-full bg-transparent px-3 outline-none"
                aria-label="Juros ao mês, em porcentagem"
              />
              <span className="pr-3 text-muted">%</span>
            </div>
          </Field>
          <Field label="1ª parcela em">
            <select
              value={start}
              onChange={(e) => setStart(Number(e.target.value))}
              className="min-h-10 w-full rounded-lg border border-line bg-surface-2 px-3 text-sm"
            >
              {plan.months.slice(0, 12).map((m, i) => (
                <option key={m.month} value={i}>
                  {monthShort(m.month)}
                  {i === 0 ? " · próxima fatura" : ""}
                </option>
              ))}
            </select>
          </Field>
        </div>
        {overLimit && (
          <p className="mt-4 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-sm text-warn" role="alert">
            ⚠ O limite disponível do cartão é {brl(plan.available_credit)}. Uma compra parcelada ocupa o valor inteiro do
            limite de uma vez, então essa compra não passaria agora.
          </p>
        )}
      </Card>

      {noBase ? (
        <Card>
          <p className="font-semibold">Ainda não há meses fechados para calcular sua média.</p>
          <p className="mt-1 text-sm text-muted">Sincronize pelo menos um mês completo para simular.</p>
        </Card>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Kpi label="Parcela" value={value ? `${count}x ${brl(pmt)}` : "—"}>
              {value ? (
                interest > 0.005 ? (
                  <>
                    Total {brl(totalPaid)} · <span className="text-warn">{brl(interest)} de juros</span>
                  </>
                ) : (
                  <>Total {brl(totalPaid)}, sem juros</>
                )
              ) : (
                "Digite o valor da compra"
              )}
            </Kpi>
            <Kpi label="Sobra média hoje" value={signed(nowLeft)} tone={nowLeft < 0 ? "neg" : "neutral"}>
              Renda {brl(plan.avg_income)} − gasto {brl(plan.avg_expenses)} por mês
            </Kpi>
            <Kpi
              label={value ? "Sobra no mês mais apertado" : "Mês mais apertado"}
              value={signed(worst.left)}
              tone={worst.left < 0 ? "neg" : "pos"}
            >
              {monthTitle(worst.month)}
              {worst.added > 0 && ", já com a nova parcela"}
            </Kpi>
            <Kpi
              label="Meses no vermelho"
              value={String(redMonths.length)}
              tone={redMonths.length ? "neg" : "pos"}
            >
              {redMonths.length
                ? `${redMonths.slice(0, 3).map((r) => monthShort(r.month)).join(", ")}${redMonths.length > 3 ? "…" : ""}`
                : `Nos próximos ${rows.length} meses`}
            </Kpi>
          </div>

          <Card>
            <CardTitle aside={<Legend hasNew={value > 0} />}>Seus próximos meses</CardTitle>
            <PlanChart rows={rows} income={plan.avg_income} />
            <p className="mt-3 text-xs text-faint">
              “Dia a dia” é a média de gastos sem parcelas em {plan.base_months.map(monthShort).join(", ")}. A renda é a
              média dos mesmos meses. As parcelas já assumidas são as que o banco já agendou (só a sua parte).
            </p>
          </Card>

          <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
            <Card>
              <CardTitle aside={`${plan.plans.length} em andamento · ${brl(plan.months[0]?.installments ?? 0)} na próxima fatura`}>Parcelamentos que você já tem</CardTitle>
              {plan.plans.length === 0 ? (
                <p className="text-sm text-muted">Nenhuma parcela agendada para os próximos meses.</p>
              ) : (
                <ul className="divide-y divide-line">
                  {(allPlans ? plan.plans : plan.plans.slice(0, 6)).map((p, i) => (
                    <li key={i} className="flex items-center justify-between gap-3 py-2.5">
                      <div className="min-w-0">
                        <p className="truncate font-medium">{p.description}</p>
                        <p className="text-xs text-muted">
                          faltam {p.remaining}
                          {p.of ? ` de ${p.of}` : ""} · acaba em {monthShort(p.last_month)}
                        </p>
                      </div>
                      <div className="shrink-0 whitespace-nowrap text-right">
                        <p className="num font-semibold">{brl(p.monthly)}/mês</p>
                        <p className="num text-xs text-faint">{brl(p.total_left)} no total</p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              {plan.plans.length > 6 && (
                <button
                  type="button"
                  onClick={() => setAllPlans((v) => !v)}
                  className="mt-2 text-sm font-medium text-accent hover:underline"
                >
                  {allPlans ? "Mostrar menos" : `Ver todos os ${plan.plans.length}`}
                </button>
              )}
            </Card>
            <Card>
              <CardTitle>Quando sobra mais</CardTitle>
              <Relief rows={rows} />
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-sm text-muted">{label}</span>
      {children}
    </label>
  );
}

/** Mostra os meses em que parcelas terminam: dica de quando é melhor começar uma compra nova. */
function Relief({ rows }: { rows: Row[] }) {
  const drops = rows
    .slice(1)
    .map((r, i) => ({ month: r.month, freed: rows[i]!.committed - r.committed }))
    .filter((d) => d.freed > 1);
  if (!drops.length) return <p className="text-sm text-muted">Nenhuma parcela termina nos próximos meses.</p>;
  return (
    <ul className="flex flex-col gap-2 text-sm">
      {drops.slice(0, 6).map((d) => (
        <li key={d.month} className="flex justify-between gap-3">
          <span>
            A partir de <span className="font-medium">{monthTitle(d.month)}</span>
          </span>
          <span className="num font-semibold text-pos">+{brl(d.freed)}/mês</span>
        </li>
      ))}
      <li className="mt-1 text-xs text-faint">Parcelas que terminam liberam esse valor no orçamento.</li>
    </ul>
  );
}

function Legend({ hasNew }: { hasNew: boolean }) {
  const item = (color: string, label: string) => (
    <span className="flex items-center gap-1.5">
      <span className="inline-block size-2.5 rounded-sm" style={{ background: color }} />
      {label}
    </span>
  );
  return (
    <span className="flex flex-wrap items-center justify-end gap-3 text-xs">
      {item("var(--series-ref)", "Dia a dia")}
      {item("var(--series-1)", "Parcelas já assumidas")}
      {hasNew && item("var(--series-3)", "Nova compra")}
      <span className="flex items-center gap-1.5">
        <svg width="16" height="4" aria-hidden>
          <line x1="0" x2="16" y1="2" y2="2" stroke="var(--text)" strokeWidth="2" strokeDasharray="4 3" />
        </svg>
        Renda média
      </span>
    </span>
  );
}

const H = 240;
const PAD = { top: 14, right: 8, bottom: 24, left: 56 };

/** Barras empilhadas por mês (dia a dia, parcelas, nova compra) contra a linha da renda média. */
function PlanChart({ rows, income }: { rows: Row[]; income: number }) {
  const { ref, width } = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const iw = width - PAD.left - PAD.right;
  const band = iw / rows.length;
  const barW = Math.min(band * 0.62, 40);
  const maxV = Math.max(income, ...rows.map((r) => r.total)) * 1.04;
  const ticks = niceTicks(maxV);
  const step = ticks.length > 1 ? ticks[1]! - ticks[0]! : maxV;
  while ((ticks[ticks.length - 1] ?? 0) < maxV) ticks.push((ticks[ticks.length - 1] ?? 0) + step);
  const top = ticks[ticks.length - 1] || 1;
  const y = (v: number) => PAD.top + H - (v / top) * H;
  const hv = hover !== null ? rows[hover] : null;

  /** Segmento empilhado; o de cima ganha cantos arredondados, e há 2px de folga entre segmentos. */
  const seg = (x: number, from: number, to: number, isTop: boolean) => {
    if (to - from <= 0) return "";
    const y1 = y(to);
    const y0 = y(from) - (from > 0 ? 2 : 0);
    const h = y0 - y1;
    if (h <= 0.5) return "";
    const r = isTop ? Math.min(4, barW / 2, h) : 0;
    return `M${x},${y0}V${y1 + r}Q${x},${y1} ${x + r},${y1}H${x + barW - r}Q${x + barW},${y1} ${x + barW},${y1 + r}V${y0}Z`;
  };

  return (
    <div ref={ref} className="relative">
      <svg
        width={width}
        height={PAD.top + H + PAD.bottom}
        role="img"
        aria-label="Gasto previsto de cada mês comparado com a renda média"
        className="block select-none"
        onPointerLeave={() => setHover(null)}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} stroke="var(--border)" />
            <text x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end" fontSize={11} fill="var(--faint)">
              {brlCompact(t)}
            </text>
          </g>
        ))}
        {rows.map((r, i) => {
          const x = PAD.left + i * band + (band - barW) / 2;
          const a = r.daily;
          const b = a + r.committed;
          const c = b + r.added;
          const over = r.left < 0;
          return (
            <g key={r.month} opacity={hover === null || hover === i ? 1 : 0.55} style={{ transition: "opacity 120ms" }}>
              <path d={seg(x, 0, a, r.committed <= 0 && r.added <= 0)} fill="var(--series-ref)" />
              <path d={seg(x, a, b, r.added <= 0)} fill="var(--series-1)" />
              <path d={seg(x, b, c, true)} fill="var(--series-3)" />
              <text
                x={PAD.left + i * band + band / 2}
                y={PAD.top + H + 17}
                textAnchor="middle"
                fontSize={11}
                fill={over ? "var(--neg)" : "var(--faint)"}
                fontWeight={over ? 700 : 400}
              >
                {band < 30 ? monthShort(r.month).charAt(0) : band < 44 ? monthShort(r.month).slice(0, 3) : monthShort(r.month)}
              </text>
            </g>
          );
        })}
        <line
          x1={PAD.left}
          x2={width - PAD.right}
          y1={y(income)}
          y2={y(income)}
          stroke="var(--text)"
          strokeWidth={2}
          strokeDasharray="6 4"
          opacity={0.8}
        />
        <text
          x={width - PAD.right}
          y={y(income) - 6}
          textAnchor="end"
          fontSize={11}
          fontWeight={600}
          fill="var(--text)"
          stroke="var(--surface)"
          strokeWidth={4}
          paintOrder="stroke"
        >
          renda {brlCompact(income)}
        </text>
        {rows.map((r, i) => (
          <rect
            key={r.month}
            x={PAD.left + i * band}
            y={PAD.top}
            width={band}
            height={H}
            fill="var(--text)"
            fillOpacity={hover === i ? 0.04 : 0}
            onPointerEnter={() => setHover(i)}
          />
        ))}
      </svg>

      {hv && hover !== null && (
        <div
          className="pointer-events-none absolute top-0 z-10 w-60 rounded-lg border border-line bg-surface-2 px-3 py-2 text-xs shadow-lg"
          style={{ left: Math.min(Math.max(PAD.left + hover * band + band / 2 - 120, 0), width - 240) }}
        >
          <p className="mb-1 font-semibold">{monthTitle(hv.month)}</p>
          <Tip color="var(--series-ref)" label="Dia a dia (média)" value={brl(hv.daily)} />
          <Tip
            color="var(--series-1)"
            label={`Parcelas já assumidas${hv.count ? ` (${hv.count})` : ""}`}
            value={brl(hv.committed)}
          />
          {hv.added > 0 && <Tip color="var(--series-3)" label="Nova compra" value={brl(hv.added)} />}
          <p className="mt-1 flex justify-between gap-3 border-t border-line pt-1">
            <span className="text-muted">Sobra (renda − gasto)</span>
            <span className={`num font-semibold ${hv.left < 0 ? "text-neg" : "text-pos"}`}>{signed(hv.left)}</span>
          </p>
        </div>
      )}
    </div>
  );
}

function Tip({ color, label, value }: { color: string; label: string; value: string }) {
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
