import { useEffect, useMemo, useState } from "react";
import type { AppContext } from "../App";
import { CategoryDonut } from "../components/CategoryDonut";
import { Icon } from "../components/Icon";
import { TransactionRow } from "../components/TransactionRow";
import { TxEditor } from "../components/TxEditor";
import {
  Badge,
  Card,
  CardTitle,
  ErrorBox,
  Kpi,
  Loading,
} from "../components/ui";
import {
  api,
  type BillPoint,
  type CardBill,
  type Transaction,
} from "../lib/api";
import { niceTicks, topRoundedBar, useWidth } from "../lib/chart";
import {
  brl,
  brlCompact,
  dayMonth,
  monthName,
  monthShort,
  monthTitle,
  parseDay,
  pct,
} from "../lib/format";
import { go, PATHS, useLoad } from "../lib/hooks";

const STATUS: Record<
  BillPoint["status"],
  { label: string; tone: "accent" | "neutral" | "warn" }
> = {
  open: { label: "Aberta", tone: "accent" },
  closed: { label: "Fechada", tone: "neutral" },
  future: { label: "Próxima", tone: "warn" },
};

const FILTERS = [
  { id: "all", label: "Todas" },
  { id: "mine", label: "Só minhas" },
  { id: "others", label: "De outras pessoas" },
  { id: "installments", label: "Parceladas" },
] as const;
type Filter = (typeof FILTERS)[number]["id"];

const MINE = "var(--series-1)";
const OTHERS = "var(--series-ref)";

const daysBetween = (a: string, b: string) =>
  Math.round((parseDay(b).getTime() - parseDay(a).getTime()) / 86_400_000);

/**
 * Análise de uma fatura do cartão. Sem `?f=AAAA-MM`, abre a fatura aberta — em dezembro, a que
 * vence em janeiro. O mês da fatura é o do vencimento.
 */
export function Bill({
  ctx,
  params,
}: {
  ctx: AppContext;
  params: URLSearchParams;
}) {
  const raw = params.get("f");
  const wanted = raw && /^\d{4}-\d{2}$/.test(raw) ? raw : undefined;
  const state = useLoad(() => api.cardBill(wanted), [wanted, ctx.reloadKey]);
  const [editing, setEditing] = useState<Transaction | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [category, setCategory] = useState<string | null>(null);
  const [byValue, setByValue] = useState(false);

  const shown = state.kind === "ready" ? state.data.bill : null;
  useEffect(() => {
    setCategory(null);
    setFilter("all");
  }, [shown]);

  if (state.kind === "loading") return <Loading />;
  if (state.kind === "error") return <ErrorBox message={state.message} />;
  const b = state.data;
  if (!b.has_card || !b.bill || !b.totals)
    return (
      <Card>
        <p className="font-semibold">Nenhuma fatura de cartão encontrada.</p>
        <p className="mt-1 text-sm text-muted">
          Quando um cartão de crédito estiver conectado, as faturas aparecem
          aqui, uma por mês de vencimento.
        </p>
      </Card>
    );

  return (
    <div className="flex flex-col gap-5">
      <BillPicker b={b} />
      <Summary b={b} today={ctx.today} />
      <Kpis b={b} />

      <Card>
        <CardTitle aside={<Legend />}>Faturas mês a mês</CardTitle>
        <BillBars bills={visibleBills(b)} selected={b.bill} />
        <p className="mt-2 text-xs text-faint">
          As próximas faturas mostram só as parcelas já lançadas; compras novas
          ainda vão entrar. Clique numa barra para abrir a fatura.
        </p>
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card>
          <CardTitle
            aside={
              category ? (
                <ClearCategory onClear={() => setCategory(null)} />
              ) : (
                "clique para filtrar"
              )
            }
          >
            Sua parte por categoria
          </CardTitle>
          <CategoryDonut
            data={b.by_category}
            totalLabel="Sua parte"
            selected={category}
            onSelect={(c) => {
              setCategory((cur) => (cur === c ? null : c));
              setFilter("mine");
            }}
          />
        </Card>
        <WhoPays b={b} />
      </div>

      <TxList
        b={b}
        today={ctx.today}
        filter={filter}
        setFilter={(f) => {
          setFilter(f);
          if (f !== "mine") setCategory(null);
        }}
        category={category}
        clearCategory={() => setCategory(null)}
        byValue={byValue}
        setByValue={setByValue}
        onOpen={setEditing}
      />

      {editing && (
        <TxEditor
          tx={editing}
          onClose={() => setEditing(null)}
          onSaved={ctx.refresh}
        />
      )}
    </div>
  );
}

/** Últimas 6 fechadas, a aberta e as próximas (só parcelas). Mantém a escolhida mesmo se for antiga. */
function visibleBills(b: CardBill): BillPoint[] {
  const closed = b.bills.filter((x) => x.status === "closed");
  const keep = new Set(closed.slice(-6).map((x) => x.bill));
  if (b.bill) keep.add(b.bill);
  return b.bills.filter((x) => x.status !== "closed" || keep.has(x.bill));
}

// --- escolha da fatura ------------------------------------------------------------

function BillPicker({ b }: { b: CardBill }) {
  const names = b.bills.map((x) => x.bill);
  const i = names.indexOf(b.bill!);
  const prev = i > 0 ? names[i - 1] : null;
  const next = i >= 0 && i < names.length - 1 ? names[i + 1] : null;
  const btn =
    "grid size-9 place-items-center rounded-lg border border-line text-muted hover:text-fg disabled:opacity-40";
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex w-full items-center gap-2 sm:w-auto">
        <button
          type="button"
          className={btn}
          disabled={!prev}
          onClick={() => prev && go("bill", { f: prev })}
          aria-label="Fatura anterior"
        >
          <Icon name="left" className="size-4" />
        </button>
        <label className="sr-only" htmlFor="bill-pick">
          Fatura
        </label>
        <select
          id="bill-pick"
          value={b.bill!}
          onChange={(e) => go("bill", { f: e.target.value })}
          className="min-h-9 min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 text-sm font-semibold sm:flex-none"
        >
          {[...b.bills].reverse().map((x) => (
            <option key={x.bill} value={x.bill}>
              Fatura de {monthTitle(x.bill).toLowerCase()} ·{" "}
              {STATUS[x.status].label.toLowerCase()}
            </option>
          ))}
        </select>
        <button
          type="button"
          className={btn}
          disabled={!next}
          onClick={() => next && go("bill", { f: next })}
          aria-label="Próxima fatura"
        >
          <Icon name="right" className="size-4" />
        </button>
      </div>
      {b.open_bill && b.bill !== b.open_bill && (
        <button
          type="button"
          onClick={() => go("bill", { f: b.open_bill! })}
          className="min-h-9 rounded-lg px-3 text-sm font-medium text-accent hover:bg-accent-soft"
        >
          Ir para a fatura aberta
        </button>
      )}
    </div>
  );
}

// --- resumo -------------------------------------------------------------------------

function Summary({ b, today }: { b: CardBill; today: string }) {
  const t = b.totals!;
  const st = STATUS[b.status];
  const mine = Math.max(0, t.mine);
  const others = Math.max(0, b.others);
  const sum = mine + others || 1;

  let when: string | null = null;
  if (b.status === "open") {
    const parts = [];
    if (b.closes_on) {
      const d = daysBetween(today, b.closes_on);
      const close = `${b.closes_estimated ? "fecha por volta de" : "fecha em"} ${dayMonth(b.closes_on)}`;
      parts.push(
        d > 0 ? `${close} (faltam ${d} ${d === 1 ? "dia" : "dias"})` : close,
      );
    }
    if (b.due_date) parts.push(`vence em ${dayMonth(b.due_date)}`);
    when = parts.join(" · ");
  } else if (b.status === "closed") {
    when = [
      b.closes_on && `fechou em ${dayMonth(b.closes_on)}`,
      b.due_date && `venceu em ${dayMonth(b.due_date)}`,
    ]
      .filter(Boolean)
      .join(" · ");
  } else if (b.due_date) {
    when = `vence em ${dayMonth(b.due_date)}`;
  }

  const diff = b.previous ? t.total - b.previous.total : null;
  const avgDiff = b.average != null ? t.total - b.average : null;

  return (
    <Card>
      <div className="flex flex-wrap items-start gap-x-8 gap-y-4">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-sm text-muted">
            Fatura de {monthName(b.bill!)}
            <Badge tone={st.tone}>{st.label}</Badge>
          </p>
          <p className="num mt-1 text-[34px] leading-tight font-bold tracking-tight">
            {brl(t.total)}
          </p>
          {when && (
            <p className="mt-1 text-sm text-muted first-letter:uppercase">
              {when}
            </p>
          )}
        </div>
        <ul className="flex flex-col gap-1.5 text-sm sm:ml-auto sm:text-right">
          {diff != null && b.previous && (
            <li>
              <span
                className={`num font-semibold ${diff > 0 ? "text-neg" : "text-pos"}`}
              >
                {brl(diff)} {diff > 0 ? "a mais" : "a menos"}
              </span>{" "}
              <span className="text-muted">
                que a de {monthName(b.previous.bill)}
              </span>
            </li>
          )}
          {avgDiff != null && b.average != null && (
            <li className="text-muted">
              Média das últimas {b.average_of}:{" "}
              <span className="num font-semibold text-fg">
                {brl(b.average)}
              </span>
              {Math.abs(avgDiff) >= 1 && (
                <span className={avgDiff > 0 ? "text-neg" : "text-pos"}>
                  {" "}
                  ({avgDiff > 0 ? "+" : "−"}
                  {pct(Math.abs(avgDiff) / (b.average || 1))})
                </span>
              )}
            </li>
          )}
        </ul>
      </div>

      {/* sua parte × de outras pessoas: a mesma fatura, dividida */}
      <div className="mt-5">
        <div
          className="flex h-3 gap-0.5 overflow-hidden rounded-full"
          role="img"
          aria-label={`Sua parte ${brl(mine)}, de outras pessoas ${brl(others)}`}
        >
          {mine > 0 && (
            <div
              style={{ width: `${(mine / sum) * 100}%`, background: MINE }}
            />
          )}
          {others > 0 && (
            <div
              style={{ width: `${(others / sum) * 100}%`, background: OTHERS }}
            />
          )}
        </div>
        <div className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-sm">
          <Swatch
            color={MINE}
            label="Sua parte"
            value={`${brl(t.mine)} · ${pct(mine / sum)}`}
          />
          <Swatch
            color={OTHERS}
            label="De outras pessoas"
            value={`${brl(b.others)} · ${pct(others / sum)}`}
          />
        </div>
      </div>

      {b.status === "open" && (
        <p className="mt-4 text-xs text-faint">
          Ainda aberta: compras feitas até o fechamento entram nesta fatura.
        </p>
      )}
      {b.status === "future" && (
        <p className="mt-4 text-xs text-faint">
          Por enquanto só tem parcelas de compras já feitas; compras novas ainda
          vão entrar.
        </p>
      )}
    </Card>
  );
}

function Swatch({
  color,
  label,
  value,
}: {
  color: string;
  label: string;
  value: string;
}) {
  return (
    <span className="flex items-center gap-2">
      <span
        className="inline-block size-2.5 rounded-sm"
        style={{ background: color }}
        aria-hidden="true"
      />
      <span className="text-muted">{label}</span>
      <span className="num font-semibold">{value}</span>
    </span>
  );
}

function Kpis({ b }: { b: CardBill }) {
  const t = b.totals!;
  const inst = t.old_installments + t.new_installments;
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <Kpi label="Compras à vista" value={brl(t.one_time)}>
        {t.fees > 0 ? (
          <>Inclui {brl(t.fees)} de IOF, juros ou tarifas</>
        ) : (
          "Compras de uma vez só"
        )}
      </Kpi>
      <Kpi label="Parcelas" value={brl(inst)}>
        {brl(t.old_installments)} de compras antigas
        {t.new_installments > 0 && (
          <> · {brl(t.new_installments)} de parcelamentos novos</>
        )}
      </Kpi>
      <Kpi
        label="Estornos e créditos"
        value={t.credits ? `− ${brl(t.credits)}` : brl(0)}
      >
        Já descontados do total
      </Kpi>
      <Kpi label="Lançamentos" value={String(t.count)}>
        {t.first_day && t.last_day
          ? `De ${dayMonth(t.first_day)} a ${dayMonth(t.last_day)}`
          : null}
      </Kpi>
    </div>
  );
}

function WhoPays({ b }: { b: CardBill }) {
  const t = b.totals!;
  const rows = [
    { name: "Você", amount: t.mine, color: MINE },
    ...b.people.map((p) => ({
      name: p.person,
      amount: p.amount,
      color: OTHERS,
    })),
    ...(t.not_mine
      ? [
          {
            name: "Marcadas como não é minha",
            amount: t.not_mine,
            color: OTHERS,
          },
        ]
      : []),
  ];
  const max = Math.max(1, ...rows.map((r) => r.amount));
  return (
    <Card>
      <CardTitle
        aside={
          b.others > 0 ? (
            <a href={PATHS.people} className="text-accent hover:underline">
              Acerto de contas
            </a>
          ) : null
        }
      >
        De quem é esta fatura
      </CardTitle>
      <ul className="flex flex-col gap-3">
        {rows.map((r) => (
          <li key={r.name} className="text-sm">
            <div className="flex items-baseline justify-between gap-3">
              <span className="truncate">{r.name}</span>
              <span className="num shrink-0 font-semibold">
                {brl(r.amount)}
              </span>
            </div>
            <div className="mt-1 h-1.5 rounded-full bg-surface-2">
              <div
                className="h-full rounded-full"
                style={{
                  width: `${(Math.max(0, r.amount) / max) * 100}%`,
                  background: r.color,
                }}
              />
            </div>
          </li>
        ))}
      </ul>
      {b.others > 0 && (
        <p className="mt-4 text-xs text-muted">
          Você paga a fatura inteira ao banco; {brl(b.others)} são de outras
          pessoas e não contam nos seus gastos.
        </p>
      )}
    </Card>
  );
}

// --- gráfico das faturas ----------------------------------------------------------

const H_BARS = 180;
const PAD = { top: 10, right: 8, bottom: 22, left: 56 };

function BillBars({
  bills,
  selected,
}: {
  bills: BillPoint[];
  selected: string;
}) {
  const { ref, width } = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const H = PAD.top + H_BARS + PAD.bottom;
  const band = (width - PAD.left - PAD.right) / Math.max(1, bills.length);
  const barW = Math.min(band * 0.6, 40);
  const ticks = niceTicks(Math.max(1, ...bills.map((x) => x.total)) * 1.05);
  const top = ticks[ticks.length - 1] ?? 1;
  const y = (v: number) => PAD.top + H_BARS - (v / top) * H_BARS;
  const hv = hover !== null ? bills[hover] : null;
  // rótulos: "jan/27" com espaço; "jan" apertado; no celular, um sim um não (a escolhida sempre)
  const label = (ym: string) =>
    band >= 44 ? monthShort(ym) : monthShort(ym).slice(0, 3);
  const selIdx = bills.findIndex((x) => x.bill === selected);
  const showLabel = (i: number) =>
    band >= 26 ||
    i === selIdx ||
    ((i - selIdx) % 2 === 0 && Math.abs(i - selIdx) > 1);

  return (
    <div ref={ref} className="relative">
      <svg
        width={width}
        height={H}
        viewBox={`0 0 ${width} ${H}`}
        role="img"
        aria-label="Total de cada fatura, com a sua parte e a de outras pessoas"
        className="block select-none"
        onPointerLeave={() => setHover(null)}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line
              x1={PAD.left}
              x2={width - PAD.right}
              y1={y(t)}
              y2={y(t)}
              stroke="var(--border)"
              strokeWidth={1}
            />
            <text
              x={PAD.left - 8}
              y={y(t)}
              dy="0.32em"
              textAnchor="end"
              fontSize={11}
              fill="var(--faint)"
            >
              {brlCompact(t)}
            </text>
          </g>
        ))}
        {bills.map((x, i) => {
          const mine = Math.max(0, Math.min(x.mine, x.total));
          const others = Math.max(0, x.total - mine);
          const bx = PAD.left + i * band + (band - barW) / 2;
          const isSel = x.bill === selected;
          const op =
            x.status === "future"
              ? 0.45
              : hover === null || hover === i || isSel
                ? 1
                : 0.6;
          const hMine = y(0) - y(mine);
          const hOthers = y(0) - y(others);
          return (
            <g
              key={x.bill}
              opacity={op}
              style={{ transition: "opacity 120ms" }}
            >
              {/* sua parte embaixo; a de outras pessoas em cima, separada por 2px */}
              <path
                d={
                  others > 0
                    ? squareBar(bx, y(mine), barW, hMine)
                    : topRoundedBar(bx, y(mine), barW, hMine)
                }
                fill={MINE}
              />
              {others > 0 && (
                <path
                  d={topRoundedBar(
                    bx,
                    y(mine) - hOthers - (mine > 0 ? 2 : 0),
                    barW,
                    hOthers,
                  )}
                  fill={OTHERS}
                />
              )}
              {showLabel(i) && (
                <text
                  x={bx + barW / 2}
                  y={H - 6}
                  textAnchor="middle"
                  fontSize={11}
                  fontWeight={isSel ? 700 : 400}
                  fill={isSel ? "var(--text)" : "var(--faint)"}
                >
                  {label(x.bill)}
                </text>
              )}
              {isSel && (
                <rect
                  x={bx}
                  y={H - 3}
                  width={barW}
                  height={2}
                  rx={1}
                  fill="var(--accent)"
                />
              )}
            </g>
          );
        })}
        {bills.map((x, i) => (
          <rect
            key={x.bill}
            x={PAD.left + i * band}
            y={PAD.top}
            width={band}
            height={H - PAD.top}
            fill="var(--text)"
            fillOpacity={hover === i ? 0.04 : 0}
            className="cursor-pointer"
            onPointerEnter={() => setHover(i)}
            onClick={() => go("bill", { f: x.bill })}
          >
            <title>{`Fatura de ${monthTitle(x.bill).toLowerCase()}: ${brl(x.total)}`}</title>
          </rect>
        ))}
      </svg>
      {hv && hover !== null && (
        <div
          className="pointer-events-none absolute top-0 z-10 w-56 rounded-lg border border-line bg-surface-2 px-3 py-2 text-xs shadow-lg"
          style={{
            left: Math.min(
              Math.max(PAD.left + hover * band + band / 2 - 112, 0),
              width - 224,
            ),
          }}
        >
          <p className="mb-1 font-semibold">
            Fatura de {monthName(hv.bill)}
            <span className="font-normal text-muted">
              {" "}
              · {STATUS[hv.status].label.toLowerCase()}
            </span>
          </p>
          <TipRow color={MINE} label="Sua parte" value={brl(hv.mine)} />
          <TipRow
            color={OTHERS}
            label="De outras pessoas"
            value={brl(Math.max(0, hv.total - hv.mine))}
          />
          <p className="mt-1 flex justify-between gap-3 border-t border-line pt-1">
            <span className="text-muted">Total</span>
            <span className="num font-semibold">{brl(hv.total)}</span>
          </p>
        </div>
      )}
    </div>
  );
}

function squareBar(x: number, y: number, w: number, h: number) {
  return h > 0 && w > 0 ? `M${x},${y}h${w}v${h}h${-w}Z` : "";
}

function TipRow({
  color,
  label,
  value,
}: {
  color: string;
  label: string;
  value: string;
}) {
  return (
    <p className="flex items-center justify-between gap-3">
      <span className="flex items-center gap-1.5 text-muted">
        <span
          className="inline-block size-2.5 rounded-sm"
          style={{ background: color }}
        />
        {label}
      </span>
      <span className="num font-semibold">{value}</span>
    </p>
  );
}

function Legend() {
  return (
    <span className="flex flex-wrap items-center gap-3 text-xs">
      <span className="flex items-center gap-1.5">
        <span
          className="inline-block size-2.5 rounded-sm"
          style={{ background: MINE }}
        />
        Sua parte
      </span>
      <span className="flex items-center gap-1.5">
        <span
          className="inline-block size-2.5 rounded-sm"
          style={{ background: OTHERS }}
        />
        De outras pessoas
      </span>
    </span>
  );
}

function ClearCategory({ onClear }: { onClear: () => void }) {
  return (
    <button
      type="button"
      onClick={onClear}
      className="text-accent hover:underline"
    >
      Limpar filtro
    </button>
  );
}

// --- lançamentos ------------------------------------------------------------------

function TxList({
  b,
  today,
  filter,
  setFilter,
  category,
  clearCategory,
  byValue,
  setByValue,
  onOpen,
}: {
  b: CardBill;
  today: string;
  filter: Filter;
  setFilter: (f: Filter) => void;
  category: string | null;
  clearCategory: () => void;
  byValue: boolean;
  setByValue: (v: boolean) => void;
  onOpen: (t: Transaction) => void;
}) {
  const rows = useMemo(() => {
    const counts = (t: Transaction) =>
      t.kind === "expense" || t.kind === "refund";
    const list = b.transactions.filter((t) => {
      if (filter === "mine" && (!counts(t) || (t.my_share ?? 1) <= 0))
        return false;
      if (
        filter === "others" &&
        t.kind !== "not_mine" &&
        !(t.splits ?? []).length
      )
        return false;
      if (filter === "installments" && !(t.installments && t.installments > 1))
        return false;
      if (category && (t.category !== category || !counts(t))) return false;
      return true;
    });
    return [...list].sort((x, y) =>
      byValue
        ? Math.abs(y.amount) - Math.abs(x.amount)
        : y.date.localeCompare(x.date),
    );
  }, [b.transactions, filter, category, byValue]);
  const sum = rows.reduce(
    (s, t) => s + (t.type === "CREDIT" ? -1 : 1) * Math.abs(t.amount),
    0,
  );
  const catLabel = category
    ? b.by_category.find((c) => c.category === category)?.category_label
    : null;
  const chip = (on: boolean) =>
    `min-h-8 rounded-full border px-3 text-[13px] font-medium whitespace-nowrap ${
      on
        ? "border-accent bg-accent-soft text-accent"
        : "border-line text-muted hover:text-fg"
    }`;

  return (
    <Card>
      <CardTitle aside={`${rows.length} · ${brl(sum)}`}>
        Lançamentos da fatura
      </CardTitle>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            aria-pressed={filter === f.id}
            className={chip(filter === f.id)}
            onClick={() => setFilter(f.id)}
          >
            {f.label}
          </button>
        ))}
        {catLabel && (
          <button
            type="button"
            className={chip(true)}
            onClick={clearCategory}
            aria-label={`Remover filtro ${catLabel}`}
          >
            {catLabel} ×
          </button>
        )}
        <span className="ml-auto flex items-center gap-1 text-[13px]">
          <span className="text-muted">Ordenar:</span>
          <button
            type="button"
            aria-pressed={!byValue}
            className={chip(!byValue)}
            onClick={() => setByValue(false)}
          >
            Data
          </button>
          <button
            type="button"
            aria-pressed={byValue}
            className={chip(byValue)}
            onClick={() => setByValue(true)}
          >
            Valor
          </button>
        </span>
      </div>
      {rows.length ? (
        <ul className="divide-y divide-line">
          {rows.map((t) => (
            <TransactionRow
              key={t.id}
              t={t}
              today={today}
              compact
              onOpen={onOpen}
            />
          ))}
        </ul>
      ) : (
        <p className="py-6 text-sm text-muted">Nada com esse filtro.</p>
      )}
      <p className="mt-3 text-xs text-faint">
        Clique num lançamento para mudar a categoria, dividir com alguém ou
        marcar que não é seu. O pagamento da fatura anterior não aparece aqui.
      </p>
    </Card>
  );
}
