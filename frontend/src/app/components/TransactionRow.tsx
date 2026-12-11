import type { Transaction, TransactionKind } from "../lib/api";
import { brl, dayMonth } from "../lib/format";
import { describe } from "../lib/text";
import { Icon } from "./Icon";
import { Badge, TagChip } from "./ui";

/** O que cada tipo significa para os totais — aparece como etiqueta quando a transação NÃO é um gasto/receita comum. */
const KIND_BADGE: Partial<Record<TransactionKind, { label: string; title: string }>> = {
  own_transfer: { label: "Entre suas contas", title: "Transferência entre contas suas: não conta como gasto nem receita" },
  bill_payment: { label: "Pagamento de fatura", title: "As compras já contaram no cartão; o pagamento não conta de novo" },
  investment: { label: "Investimento", title: "Aplicação ou resgate: não é gasto nem receita" },
  refund: { label: "Estorno", title: "Devolução: abate o gasto da categoria" },
  not_mine: { label: "De outra pessoa", title: "Você marcou como de outra pessoa: não conta nos seus gastos nem receitas" },
  card_funded: { label: "Pago com cartão", title: "Pix no crédito: o gasto já conta na compra do cartão" },
  duplicate: { label: "Duplicada", title: "Você confirmou que é duplicada: não conta nos totais" },
};

/** Tipos que não entram em gasto nem receita: valor aparece apagado. */
const NEUTRAL: ReadonlySet<TransactionKind> = new Set([
  "own_transfer",
  "bill_payment",
  "investment",
  "card_funded",
  "not_mine",
  "duplicate",
]);

/**
 * Uma transação. Com `onOpen`, a linha inteira abre o editor (categoria, tags, de quem é).
 * Com `selected` definido, a linha vira uma caixa de seleção (modo de edição em lote).
 */
export function TransactionRow({
  t,
  today,
  compact = false,
  onOpen,
  selected,
  onToggle,
}: {
  t: Transaction;
  today: string;
  compact?: boolean;
  onOpen?: (t: Transaction) => void;
  selected?: boolean;
  onToggle?: (t: Transaction) => void;
}) {
  const { title, detail } = describe(t.description);
  const isIn = t.type === "CREDIT";
  const badge = KIND_BADGE[t.kind];
  const notMine = t.kind === "not_mine";
  const neutral = NEUTRAL.has(t.kind);
  const struck = notMine || t.kind === "duplicate";
  const maybeDup = Boolean(t.duplicate_of) && !NEUTRAL.has(t.kind);
  const future = t.date > today;
  const installment = t.installments && t.installments > 1 ? `Parcela ${t.installment} de ${t.installments}` : null;
  // `describe` já extrai "Parcela X de Y" do texto; evita repetir
  const extra = [detail, installment && !detail?.includes("Parcela") ? installment : null].filter(Boolean).join(" · ");
  const tags = t.tags ?? [];
  const splits = t.splits ?? [];

  const body = (
    <>
      {compact && <span className="num w-12 shrink-0 pt-0.5 text-xs text-faint">{dayMonth(t.date)}</span>}
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="truncate font-medium">{title}</span>
          {badge && (
            <span title={badge.title}>
              <Badge tone={t.kind === "refund" ? "accent" : notMine ? "warn" : "neutral"}>{badge.label}</Badge>
            </span>
          )}
          {maybeDup && (
            <span title="Parece repetida: mesmo valor e descrição de outra transação próxima. Ainda conta nos totais — abra para confirmar.">
              <Badge tone="warn">Possível duplicada</Badge>
            </span>
          )}
          {future && compact && <Badge tone="warn">Agendada</Badge>}
        </p>
        <p className="mt-0.5 flex min-w-0 items-center gap-1 text-xs text-muted">
          <span className="truncate">
            {[extra, t.category_label, compact ? null : t.account].filter(Boolean).join(" · ")}
          </span>
          {t.category_overridden && (
            <span title="Categoria escolhida por você" className="shrink-0 text-accent">
              <Icon name="edit" className="size-3" />
              <span className="sr-only">(categoria editada)</span>
            </span>
          )}
        </p>
        {splits.length > 0 && !neutral && (
          <p className="num mt-1 flex flex-wrap items-center gap-x-1.5 text-xs text-muted" title="Valor dividido: só a sua parte conta nos seus gastos">
            <span className="rounded bg-accent-soft px-1.5 py-px font-semibold text-accent">Dividido</span>
            <span>
              sua parte <strong className="font-semibold text-fg">{brl(Math.abs(t.amount) * (t.my_share ?? 1))}</strong>
            </span>
            {splits.map((s) => (
              <span key={s.person}>
                · {s.person} {brl(s.amount)}
              </span>
            ))}
          </p>
        )}
        {tags.length > 0 && (
          <p className="mt-1.5 flex flex-wrap gap-1">
            {tags.map((g) => (
              <TagChip key={g} name={g} />
            ))}
          </p>
        )}
      </div>
      <span className={`num shrink-0 pt-0.5 text-sm font-semibold ${neutral ? "text-faint" : isIn ? "text-pos" : "text-fg"} ${struck ? "line-through" : ""}`}>
        {isIn ? "+" : "−"}
        {brl(t.amount)}
      </span>
    </>
  );

  if (selected !== undefined && onToggle)
    return (
      <li>
        <label
          className={`-mx-2 flex cursor-pointer items-start gap-3 rounded-lg px-2 py-3 transition-colors ${selected ? "bg-accent-soft" : "hover:bg-surface-2"}`}
        >
          <input
            type="checkbox"
            checked={selected}
            onChange={() => onToggle(t)}
            className="mt-1 size-4 shrink-0 accent-[var(--accent)]"
            aria-label={`Selecionar ${title}`}
          />
          {body}
        </label>
      </li>
    );
  if (!onOpen) return <li className="flex items-start gap-3 py-3">{body}</li>;
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(t)}
        title="Editar categoria e tags"
        className="group -mx-2 flex w-[calc(100%+1rem)] items-start gap-3 rounded-lg px-2 py-3 text-left transition-colors hover:bg-surface-2"
      >
        {body}
        <Icon name="edit" className="mt-0.5 size-4 shrink-0 text-faint opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 [@media(hover:none)]:opacity-50" />
      </button>
    </li>
  );
}
