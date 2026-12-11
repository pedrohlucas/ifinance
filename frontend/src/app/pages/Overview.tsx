import type { AppContext } from "../App";
import { CategoryBars } from "../components/CategoryBars";
import { SpendingPace } from "../components/SpendingPace";
import { TransactionRow } from "../components/TransactionRow";
import { Card, CardTitle, ErrorBox, Kpi, Loading } from "../components/ui";
import { api, type CardSummary, type CashflowDay } from "../lib/api";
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
  const state = useLoad(
    () =>
      Promise.all([
        api.overview(month),
        api.cashflow(month),
        api.cashflow(prev),
        api.transactions({ month, kind: "own_transfer", limit: 500, offset: 0 }),
        api.transactions({ month, limit: 30, offset: 0 }),
      ]),
    [month, reloadKey],
  );
  if (state.kind === "loading") return <Loading />;
  if (state.kind === "error") return <ErrorBox message={state.message} />;
  const [ov, cf, cfPrev, own, recentPage] = state.data;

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
        </Kpi>
        <Kpi label="Resultado do mês" value={signed(net)} tone={net < 0 ? "neg" : "pos"}>
          Receita − gasto {until}.
          {ownTotal > 0 && <span className="block">Não conta {brl(ownTotal)} movidos entre suas contas.</span>}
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

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardTitle aside={monthTitle(month)}>Para onde foi o dinheiro</CardTitle>
          <CategoryBars data={ov.by_category} month={month} />
          {scheduled.expenses > 0 && <p className="mt-4 text-xs text-faint">Inclui parcelas do cartão agendadas para este mês.</p>}
        </Card>
        <Card>
          <CardTitle aside={<a href={PATHS.transactions} className="text-accent hover:underline">Ver todas</a>}>
            Últimas transações
          </CardTitle>
          {recent.length ? (
            <ul className="-my-2 divide-y divide-line">
              {recent.map((t) => (
                <TransactionRow key={t.id} t={t} today={today} compact />
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">Nenhuma transação neste mês.</p>
          )}
        </Card>
      </div>
    </div>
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
      <CardTitle>Cartão de crédito</CardTitle>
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
