import { useState } from "react";
import type { AppContext } from "../App";
import { PeopleTotals } from "../components/PeopleTotals";
import { TagTotals } from "../components/TagTotals";
import { TxEditor } from "../components/TxEditor";
import { CategoryDonut } from "../components/CategoryDonut";
import { SpendingPace } from "../components/SpendingPace";
import { TransactionRow } from "../components/TransactionRow";
import { Card, CardTitle, ErrorBox, Kpi, Loading } from "../components/ui";
import { api, type Budgets, type CardSummary, type CashflowDay, type Transaction } from "../lib/api";
import { brl, monthName, monthTitle, pct, shiftMonth, signed } from "../lib/format";
import { PATHS, useLoad } from "../lib/hooks";

function cumulative(days: CashflowDay[], upTo: number): number[] {
  let run = 0;
  return days.slice(0, upTo + 1).map((d) => (run += d.expenses));
}

function sums(days: CashflowDay[]) {
  return days.reduce((a, d) => ({ income: a.income + d.income, expenses: a.expenses + d.expenses }), { income: 0, expenses: 0 });
}

export function Overview({ ctx }: { ctx: AppContext }) {
  const { month, today, reloadKey } = ctx;
  const prev = shiftMonth(month, -1);
  const [editing, setEditing] = useState<Transaction | null>(null);
  const state = useLoad(
    () =>
      Promise.all([
        api.overview(month),
        api.cashflow(month),
        api.cashflow(prev),
        api.transactions({ month, kind: "own_transfer", limit: 500, offset: 0 }),
        api.transactions({ month, limit: 30, offset: 0 }),
        api.tags(month),
        api.people(month),
        api.duplicates(),
        api.budgets(month),
      ]),
    [month, reloadKey],
  );
  if (state.kind === "loading") return <Loading />;
  if (state.kind === "error") return <ErrorBox message={state.message} />;
  const [ov, cf, cfPrev, own, recentPage, tags, people, dups, budgets] = state.data;
  const usedTags = tags.filter((t) => t.count > 0);
  const owedPeople = people.filter((p) => p.owed > 0.005 || p.received > 0.005);

  // "até hoje" no mês corrente; mês fechado inteiro nos meses passados
  const isCurrent = today.startsWith(month);
  const todayIdx = isCurrent ? cf.days.findIndex((d) => d.date === today) : cf.days.length - 1;
  const cut = todayIdx >= 0 ? todayIdx : cf.days.length - 1;
  const soFar = sums(cf.days.slice(0, cut + 1));
  const scheduled = sums(cf.days.slice(cut + 1));
  const net = soFar.income - soFar.expenses;
  const curCum = cumulative(cf.days, cut);
  const prevCum = cumulative(cfPrev.days, cfPrev.days.length - 1);
  const prevSameDay = prevCum[Math.min(cut, prevCum.length - 1)] ?? 0;
  const diff = soFar.expenses - prevSameDay;
  const ownTotal = own.results.reduce((s, t) => s + (t.type === "DEBIT" ? Math.abs(t.amount) : 0), 0);
  const recent = recentPage.results.filter((t) => t.date <= today).slice(0, 8);
  const nw = ov.net_worth;
  const until = isCurrent ? `até hoje (dia ${cut + 1})` : `em ${monthName(month)}`;

  return (
    <div className="flex flex-col gap-4">
      {dups.length > 0 && (
        <a
          href={PATHS.duplicates}
          className="flex items-center gap-3 rounded-2xl border border-warn/40 bg-warn/10 px-4 py-3 text-sm hover:bg-warn/15"
        >
          <span className="grid size-7 shrink-0 place-items-center rounded-full bg-warn/20 font-bold text-warn" aria-hidden="true">
            !
          </span>
          <span className="flex-1">
            <strong className="font-semibold">
              {dups.length} {dups.length === 1 ? "possível duplicada" : "possíveis duplicadas"}
            </strong>{" "}
            <span className="text-muted">ainda contam nos totais. Revise para os números ficarem certos.</span>
          </span>
          <span className="shrink-0 font-semibold text-warn">Revisar →</span>
        </a>
      )}
      {!!ctx.toReview && (
        <a
          href={PATHS.review}
          className="flex items-center gap-3 rounded-2xl border border-accent/40 bg-accent-soft/60 px-4 py-3 text-sm hover:bg-accent-soft"
        >
          <span className="num grid h-7 min-w-7 shrink-0 place-items-center rounded-full bg-accent px-1.5 text-xs font-bold text-white" aria-hidden="true">
            {ctx.toReview > 99 ? "99+" : ctx.toReview}
          </span>
          <span className="flex-1">
            <strong className="font-semibold">
              {ctx.toReview} {ctx.toReview === 1 ? "transação para conferir" : "transações para conferir"}
            </strong>{" "}
            <span className="text-muted">Diga de quem é cada uma; o app aprende com regras.</span>
          </span>
          <span className="shrink-0 font-semibold text-accent">Revisar →</span>
        </a>
      )}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Patrimônio líquido" value={signed(nw.total)} tone={nw.total < 0 ? "neg" : "neutral"}>
          <dl className="grid grid-cols-[1fr_auto] gap-x-3">
            <dt>Contas</dt>
            <dd className="num text-right">+ {brl(nw.cash)}</dd>
            <dt>Investimentos</dt>
            <dd className="num text-right">+ {brl(nw.investments)}</dd>
            <dt>Fatura atual</dt>
            <dd className="num text-right">− {brl(nw.credit_card_debt)}</dd>
          </dl>
        </Kpi>
        <Kpi label={`Receita ${isCurrent ? "do mês até hoje" : "do mês"}`} value={brl(soFar.income)} tone="pos">
          {scheduled.income > 0 ? `+ ${brl(scheduled.income)} previsto` : "Salário, Pix recebidos e outros créditos"}
        </Kpi>
        <Kpi label={`Gasto ${isCurrent ? "do mês até hoje" : "do mês"}`} value={brl(soFar.expenses)}>
          {prevSameDay > 0 && (
            <span className={diff > 0 ? "text-neg" : "text-pos"}>
              {diff > 0 ? "▲" : "▼"} {brl(diff)} ({pct(Math.abs(diff) / prevSameDay)}) {diff > 0 ? "a mais" : "a menos"} que{" "}
              {isCurrent ? `até ${cut + 1}/${prev.slice(5)}` : `em ${monthName(prev)}`}
            </span>
          )}
          {scheduled.expenses > 0 && <span className="block">+ {brl(scheduled.expenses)} em parcelas agendadas no mês</span>}
          {ov.summary.not_mine_out > 0 && (
            <a href={`${PATHS.transactions}?tipo=not_mine&mes=${month}`} className="block text-warn hover:underline">
              Fora {brl(ov.summary.not_mine_out)} de outras pessoas
            </a>
          )}
        </Kpi>
        <Kpi label="Resultado do mês" value={signed(net)} tone={net < 0 ? "neg" : "pos"}>
          Receita − gasto {until}.
          {ownTotal > 0 && <span className="block">Não conta {brl(ownTotal)} movidos entre suas contas.</span>}
          {ov.summary.not_mine_in > 0 && (
            <span className="block">Nem {brl(ov.summary.not_mine_in)} recebidos que eram de outras pessoas.</span>
          )}
        </Kpi>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardTitle aside={<Legend month={month} prev={prev} />}>Gasto acumulado no mês</CardTitle>
          <p className="-mt-2 mb-3 text-sm text-muted">
            {prevSameDay > 0 ? (
              <>
                {isCurrent ? `Até o dia ${cut + 1}` : `Em ${monthName(month)}`} você gastou{" "}
                <strong className="text-fg">{brl(soFar.expenses)}</strong> —{" "}
                <strong className={diff > 0 ? "text-neg" : "text-pos"}>
                  {brl(diff)} {diff > 0 ? "a mais" : "a menos"}
                </strong>{" "}
                que no mesmo ponto de {monthName(prev)}.
              </>
            ) : (
              <>
                {isCurrent ? `Até o dia ${cut + 1}` : `Em ${monthName(month)}`} você gastou{" "}
                <strong className="text-fg">{brl(soFar.expenses)}</strong>.
              </>
            )}
          </p>
          <SpendingPace month={month} prevMonth={prev} current={curCum} previous={prevCum} />
        </Card>

        <CardPanel card={ov.card} />
      </div>

      {/* duas colunas independentes: cards de alturas diferentes não deixam buraco */}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-4">
          <Card>
            <CardTitle aside={monthTitle(month)}>Para onde foi o dinheiro</CardTitle>
            <CategoryDonut data={ov.by_category} month={month} />
            {scheduled.expenses > 0 && <p className="mt-4 text-xs text-faint">Inclui parcelas do cartão agendadas para este mês.</p>}
          </Card>
          <BudgetCard budgets={budgets} isCurrent={isCurrent} day={cut + 1} daysInMonth={cf.days.length} />
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <Card>
            <CardTitle aside={<a href={PATHS.transactions} className="text-accent hover:underline">Ver todas</a>}>
              Últimas transações
            </CardTitle>
            {recent.length ? (
              <ul className="-my-2 divide-y divide-line">
                {recent.map((t) => (
                  <TransactionRow key={t.id} t={t} today={today} compact onOpen={setEditing} />
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">Nenhuma transação neste mês.</p>
            )}
            <p className="mt-3 text-xs text-faint">Clique numa transação para corrigir a categoria ou adicionar tags.</p>
          </Card>
          {owedPeople.length > 0 && (
            <Card>
              <CardTitle aside={<a href={PATHS.people} className="text-accent hover:underline">Acerto de contas</a>}>
                Divisões em {monthName(month)}
              </CardTitle>
              <PeopleTotals people={owedPeople} />
            </Card>
          )}
        </div>
      </div>

      {usedTags.length > 0 && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {usedTags.length > 0 && (
            <Card>
              <CardTitle aside={<a href={PATHS.year} className="text-accent hover:underline">Ver no ano</a>}>Gastos por tag em {monthName(month)}</CardTitle>
              <TagTotals tags={usedTags} month={month} />
            </Card>
          )}
        </div>
      )}

      {editing && <TxEditor tx={editing} onClose={() => setEditing(null)} onSaved={ctx.refresh} />}
    </div>
  );
}

/** Tetos do mês, os mais apertados primeiro; sem teto definido, um convite para definir. */
function BudgetCard({ budgets, isCurrent, day, daysInMonth }: { budgets: Budgets; isCurrent: boolean; day: number; daysInMonth: number }) {
  const items = budgets.items.filter((i) => i.amount).slice(0, 5);
  const link = <a href={`${PATHS.plan}?aba=orcamento`} className="text-accent hover:underline">{items.length ? "Editar" : "Definir"}</a>;
  if (!items.length)
    return (
      <Card>
        <CardTitle aside={link}>Orçamento do mês</CardTitle>
        <p className="text-sm text-muted">
          Defina um teto para as categorias que mais pesam (faculdade, compras, restaurantes…) e acompanhe aqui quanto já foi.
        </p>
      </Card>
    );
  const pace = isCurrent ? day / daysInMonth : 1;
  return (
    <Card>
      <CardTitle aside={link}>Orçamento do mês</CardTitle>
      <ul className="flex flex-col gap-3">
        {items.map((i) => {
          const ratio = i.spent / (i.amount ?? 1);
          const color = ratio > 1 ? "var(--neg)" : ratio >= 0.8 ? "var(--warn)" : "var(--series-1)";
          return (
            <li key={i.category}>
              <p className="flex items-baseline justify-between gap-3 text-sm">
                <span className="truncate font-medium">
                  {i.category_label}
                  {ratio > 1 && <span className="ml-2 text-xs font-semibold text-neg">estourou</span>}
                </span>
                <span className="num shrink-0">
                  <strong className="font-semibold">{brl(i.spent)}</strong> <span className="text-muted">de {brl(i.amount)}</span>
                </span>
              </p>
              <span className="relative mt-1.5 block h-1.5 rounded-full bg-surface-2">
                <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${Math.min(100, ratio * 100)}%`, background: color }} />
                {isCurrent && <span className="absolute -top-0.5 -bottom-0.5 w-0.5 rounded bg-fg/60" style={{ left: `${pace * 100}%` }} aria-hidden="true" />}
              </span>
            </li>
          );
        })}
      </ul>
      {isCurrent && <p className="mt-3 text-xs text-faint">O tracinho marca o ritmo do mês (dia {day} de {daysInMonth}).</p>}
    </Card>
  );
}

function Legend({ month, prev }: { month: string; prev: string }) {
  return (
    <span className="flex items-center gap-3 text-xs">
      <span className="flex items-center gap-1.5">
        <span className="inline-block h-0.5 w-4 rounded bg-series-1" />
        {monthName(month)}
      </span>
      <span className="flex items-center gap-1.5">
        <span className="inline-block w-4 border-t-2 border-dashed border-series-ref" />
        {monthName(prev)}
      </span>
    </span>
  );
}

function CardPanel({ card }: { card: CardSummary }) {
  if (!card.has_card) return null;
  const used = card.credit_limit ? card.used_limit / card.credit_limit : 0;
  const billMonth = card.open_bill_month ? monthName(card.open_bill_month) : null;
  return (
    <Card>
      <CardTitle
        aside={
          <a href={PATHS.bill} className="text-accent hover:underline">
            Analisar fatura
          </a>
        }
      >
        Cartão de crédito
      </CardTitle>
      <p className="text-sm text-muted">Fatura atual{billMonth ? ` (vence em ${billMonth})` : ""}</p>
      <p className="num text-[26px] font-bold tracking-tight">{brl(card.open_bill)}</p>
      <dl className="mt-4 flex flex-col gap-2 text-sm">
        <div className="flex justify-between gap-3">
          <dt className="text-muted">Parcelas das próximas faturas</dt>
          <dd className="num font-semibold">{brl(card.future_installments)}</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-muted">Limite disponível</dt>
          <dd className="num font-semibold">{brl(card.available_credit)}</dd>
        </div>
      </dl>
      <div className="mt-4">
        <div className="mb-1 flex justify-between text-xs text-muted">
          <span>Limite usado</span>
          <span className="num">
            {brl(card.used_limit)} de {brl(card.credit_limit)}
          </span>
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-surface-2">
          <div className={`h-full rounded-full ${used > 0.8 ? "bg-neg" : "bg-series-1"}`} style={{ width: `${Math.min(100, used * 100)}%` }} />
        </div>
      </div>
      <p className="mt-4 text-xs text-faint">
        O patrimônio desconta só a fatura atual. As parcelas futuras são um compromisso, ainda não vencido.
      </p>
    </Card>
  );
}
