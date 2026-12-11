import type { Overview } from "../../api";
import type { MonthSplit } from "../period";
import { brl, monthName, plural, signedBrl } from "../text";

interface Props {
  overview: Overview;
  split: MonthSplit;
}

/** Hierarquia: o saldo em conta ocupa metade da largura; entradas e saídas do mês dividem o resto. */
export function BalanceCards({ overview, split }: Props) {
  const { net_worth: nw } = overview;
  const { soFar, scheduled, isCurrentMonth } = split;
  const month = monthName(overview.month);
  const upTo = isCurrentMonth ? " até hoje" : "";

  return (
    <section aria-label="Resumo" className="grid grid-cols-[repeat(2,minmax(0,1fr))] gap-3 lg:grid-cols-[repeat(4,minmax(0,1fr))]">
      <article className="col-span-2 rounded-md border-[1.5px] border-ink px-5 py-5 sm:px-7 sm:py-6">
        <h2 className="text-base font-medium">Saldo em conta</h2>
        <p
          className={`stretch-wide mt-2 text-[clamp(2.5rem,7vw,4.25rem)] leading-none font-extrabold tracking-tight whitespace-nowrap ${
            nw.cash < 0 ? "text-alert" : ""
          }`}
        >
          {signedBrl(nw.cash)}
        </p>
        <p className="mt-4 text-sm text-graphite">
          Fatura do cartão em aberto: <span className="font-semibold text-ink">{brl(nw.credit_card_debt)}</span>
        </p>
      </article>

      <article className="rounded-md border-[1.5px] border-ink px-4 py-5 sm:px-5">
        <h2 className="text-base font-medium">Entrou em {month}</h2>
        <p className="stretch-wide mt-2 text-[clamp(1.2rem,2.3vw,1.75rem)] leading-tight font-bold whitespace-nowrap text-cobalt">
          {brl(soFar.income)}
        </p>
        <p className="mt-3 text-sm text-graphite">
          {plural(soFar.incomeCount, "entrada", "entradas")}
          {upTo}
        </p>
      </article>

      <article className="rounded-md border-[1.5px] border-ink px-4 py-5 sm:px-5">
        <h2 className="text-base font-medium">Saiu em {month}</h2>
        <p className="stretch-wide mt-2 text-[clamp(1.2rem,2.3vw,1.75rem)] leading-tight font-bold whitespace-nowrap">
          {brl(soFar.expenses)}
        </p>
        <p className="mt-3 text-sm text-graphite">
          {plural(soFar.expenseCount, "saída", "saídas")}
          {upTo}
        </p>
        {scheduled.expenses > 0 && (
          <p className="mt-1 text-sm text-graphite">
            Mais <span className="font-semibold text-ink">{brl(scheduled.expenses)}</span> em parcelas agendadas
          </p>
        )}
      </article>
    </section>
  );
}
