import type { Transaction } from "../../api";
import { brl, dayLabel, describe } from "../text";

interface Props {
  transactions: Transaction[];
  month: string;
}

export function RecentTransactions({ transactions, month }: Props) {
  return (
    <section aria-labelledby="recent-title">
      <div className="flex items-baseline justify-between gap-4">
        <h2 id="recent-title" className="text-xl font-bold">
          Transações recentes
        </h2>
        <a href="/#transactions" className="text-sm font-medium underline underline-offset-4 hover:text-cobalt">
          Ver todas as transações
        </a>
      </div>

      {transactions.length === 0 ? (
        <p className="mt-6 border-t-[1.5px] border-ink pt-6 text-graphite">
          Nenhuma transação neste mês ainda. Use Sincronizar para buscar as mais novas.
        </p>
      ) : (
        <table className="mt-4 w-full border-collapse text-left" data-month={month}>
          <thead>
            <tr className="border-b-[1.5px] border-ink text-sm text-graphite">
              <th scope="col" className="w-20 py-2 pr-3 font-medium">Dia</th>
              <th scope="col" className="py-2 pr-3 font-medium">Descrição</th>
              <th scope="col" className="hidden py-2 pr-3 font-medium md:table-cell">Categoria</th>
              <th scope="col" className="hidden py-2 pr-3 font-medium lg:table-cell">Conta</th>
              <th scope="col" className="py-2 text-right font-medium">Valor</th>
            </tr>
          </thead>
          <tbody>
            {transactions.map((t) => {
              const { title, detail } = describe(t.description);
              const isIn = t.type === "CREDIT";
              return (
                <tr key={t.id} className="border-b border-rule align-top">
                  <td className="stretch-narrow py-3 pr-3 whitespace-nowrap text-graphite">{dayLabel(t.date)}</td>
                  <td className="py-3 pr-3 [overflow-wrap:anywhere]">
                    <span className="font-medium">{title}</span>
                    {detail && <span className="block text-sm text-graphite">{detail}</span>}
                    <span className="block text-sm text-graphite md:hidden">{t.category_label}</span>
                  </td>
                  <td className="hidden py-3 pr-3 text-graphite md:table-cell">{t.category_label}</td>
                  <td className="hidden py-3 pr-3 text-graphite lg:table-cell">{t.account}</td>
                  <td className={`py-3 text-right font-semibold whitespace-nowrap ${isIn ? "text-cobalt" : ""}`}>
                    {isIn ? "+" : "−"}
                    {brl(t.amount)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}
