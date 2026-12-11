import type { Transaction, TransactionKind } from "../lib/api";
import { brl, dayMonth } from "../lib/format";
import { describe } from "../lib/text";
import { Badge } from "./ui";

/** O que cada tipo significa para os totais — aparece como etiqueta quando a transação NÃO é um gasto/receita comum. */
const KIND_BADGE: Partial<Record<TransactionKind, { label: string; title: string }>> = {
  own_transfer: { label: "Entre suas contas", title: "Transferência entre contas suas: não conta como gasto nem receita" },
  bill_payment: { label: "Pagamento de fatura", title: "As compras já contaram no cartão; o pagamento não conta de novo" },
  investment: { label: "Investimento", title: "Aplicação ou resgate: não é gasto nem receita" },
  refund: { label: "Estorno", title: "Devolução: abate o gasto da categoria" },
};

export function TransactionRow({ t, today, compact = false }: { t: Transaction; today: string; compact?: boolean }) {
  const { title, detail } = describe(t.description);
  const isIn = t.type === "CREDIT";
  const badge = KIND_BADGE[t.kind];
  const neutral = t.kind === "own_transfer" || t.kind === "bill_payment" || t.kind === "investment";
  const future = t.date > today;
  const installment = t.installments && t.installments > 1 ? `Parcela ${t.installment} de ${t.installments}` : null;
  // `describe` já extrai "Parcela X de Y" do texto; evita repetir
  const extra = [detail, installment && !detail?.includes("Parcela") ? installment : null].filter(Boolean).join(" · ");

  return (
    <li className="flex items-start gap-3 py-3">
      {compact && <span className="num w-14 shrink-0 pt-0.5 text-xs text-faint">{dayMonth(t.date)}</span>}
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="truncate font-medium">{title}</span>
          {badge && (
            <span title={badge.title}>
              <Badge tone={t.kind === "refund" ? "accent" : "neutral"}>{badge.label}</Badge>
            </span>
          )}
          {future && compact && <Badge tone="warn">Agendada</Badge>}
        </p>
        <p className="mt-0.5 truncate text-xs text-muted">
          {[extra, t.category_label, compact ? null : t.account].filter(Boolean).join(" · ")}
        </p>
      </div>
      <span
        className={`num shrink-0 pt-0.5 text-sm font-semibold ${
          neutral ? "text-faint" : isIn ? "text-pos" : "text-fg"
        }`}
      >
        {isIn ? "+" : "−"}
        {brl(t.amount)}
      </span>
    </li>
  );
}
