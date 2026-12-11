import type { CashflowDay } from "../api";

export interface Totals {
  income: number;
  expenses: number;
  incomeCount: number;
  expenseCount: number;
  net: number;
}

export interface MonthSplit {
  /** índice do último dia já acontecido (hoje, no mês corrente) */
  cutoff: number;
  isCurrentMonth: boolean;
  soFar: Totals;
  /** lançamentos com data depois de hoje (parcelas do cartão já agendadas) */
  scheduled: Totals;
  monthNet: number;
}

function sum(days: CashflowDay[]): Totals {
  const t = days.reduce(
    (acc, d) => ({
      income: acc.income + d.income,
      expenses: acc.expenses + d.expenses,
      incomeCount: acc.incomeCount + d.income_count,
      expenseCount: acc.expenseCount + d.expense_count,
    }),
    { income: 0, expenses: 0, incomeCount: 0, expenseCount: 0 },
  );
  return { ...t, net: t.income - t.expenses };
}

/** Separa o mês em "até hoje" e "agendado". Uma única regra para cards, frase e gráfico. */
export function splitMonth(month: string, days: CashflowDay[], today: string): MonthSplit {
  const isCurrentMonth = today.startsWith(month);
  const todayIdx = days.findIndex((d) => d.date === today);
  const cutoff = isCurrentMonth && todayIdx >= 0 ? todayIdx : days.length - 1;
  const soFar = sum(days.slice(0, cutoff + 1));
  const scheduled = sum(days.slice(cutoff + 1));
  return { cutoff, isCurrentMonth, soFar, scheduled, monthNet: soFar.net + scheduled.net };
}
