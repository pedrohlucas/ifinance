import type { TagTotal } from "../lib/api";
import { brl } from "../lib/format";
import { go } from "../lib/hooks";
import { Icon } from "./Icon";

/**
 * Gasto por tag no período. Uma transação pode ter várias tags, então as linhas não somam o total do mês.
 * Clicar abre as transações da tag. `month` (AAAA-MM) restringe a lista ao mês; sem ele, todos os meses.
 */
export function TagTotals({ tags, month, emptyHint = true }: { tags: TagTotal[]; month?: string; emptyHint?: boolean }) {
  const used = tags.filter((t) => t.count > 0);
  if (!used.length)
    return emptyHint ? (
      <div className="flex flex-col items-center gap-2 py-6 text-center">
        <span className="grid size-10 place-items-center rounded-full bg-accent-soft text-accent">
          <Icon name="tag" />
        </span>
        <p className="font-semibold">{tags.length ? "Nenhuma tag usada neste período" : "Você ainda não usou tags"}</p>
        <p className="max-w-xs text-sm text-muted">
          Clique em qualquer transação para corrigir a categoria ou marcar com tags como <em>viagem</em> ou <em>casa</em>. Os
          gastos de cada tag aparecem aqui.
        </p>
      </div>
    ) : null;

  const total = (t: TagTotal) => t.expenses + (t.not_mine_out ?? 0);
  const max = Math.max(...used.map(total), 1);
  return (
    <ul className="flex flex-col gap-1">
      {used.map((t) => (
        <li key={t.name}>
          <button
            type="button"
            onClick={() => go("transactions", month ? { tag: t.name, mes: month } : { tag: t.name, todos: "1" })}
            className="-mx-2 block w-[calc(100%+1rem)] rounded-lg px-2 py-2 text-left hover:bg-surface-2"
            title="Ver transações desta tag"
          >
            <span className="flex items-baseline justify-between gap-3 text-sm">
              <span className="truncate font-medium">
                <span className="text-accent">#</span>
                {t.name}
                <span className="ml-2 text-xs font-normal text-muted">
                  {t.count} {t.count === 1 ? "transação" : "transações"}
                </span>
              </span>
              <span className="num shrink-0 font-semibold">{brl(total(t))}</span>
            </span>
            {/* barra em duas partes: o que é seu (cheio) e o que é de outra pessoa (listrado) */}
            <span className="mt-1.5 flex h-1.5 gap-0.5 overflow-hidden rounded-full bg-surface-2">
              {t.expenses > 0 && <span className="block h-full rounded-full bg-accent" style={{ width: `${(t.expenses / max) * 100}%` }} />}
              {(t.not_mine_out ?? 0) > 0 && (
                <span
                  className="block h-full rounded-full"
                  style={{
                    width: `${((t.not_mine_out ?? 0) / max) * 100}%`,
                    background: "repeating-linear-gradient(135deg, var(--warn) 0 3px, transparent 3px 6px)",
                  }}
                />
              )}
            </span>
            {(t.not_mine_out ?? 0) > 0 && (
              <span className="num mt-1 block text-xs text-muted">
                {t.expenses > 0 && <>{brl(t.expenses)} seus · </>}
                <span className="text-warn">{brl(t.not_mine_out)} de outra pessoa</span>
              </span>
            )}
            {t.income > 0 && <span className="mt-1 block text-xs text-pos">+ {brl(t.income)} de entradas</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}
