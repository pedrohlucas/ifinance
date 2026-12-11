import { brl, pct } from "../lib/format";
import { go } from "../lib/hooks";

interface Cat {
  category: string;
  category_label: string;
  total: number;
}

/** Para onde foi o dinheiro: barras horizontais com valor e % do total. Top 7 + "Outras". */
export function CategoryBars({ data, month }: { data: Cat[]; month: string }) {
  const total = data.reduce((s, c) => s + c.total, 0);
  if (!total) return <p className="py-6 text-sm text-muted">Sem gastos neste mês.</p>;
  const top = data.slice(0, 7);
  const rest = data.slice(7).reduce((s, c) => s + c.total, 0);
  const rows = rest > 0 ? [...top, { category: "", category_label: `Outras (${data.length - 7})`, total: rest }] : top;
  const max = Math.max(...rows.map((r) => r.total));

  return (
    <ul className="flex flex-col gap-3">
      {rows.map((c) => {
        const clickable = Boolean(c.category);
        const body = (
          <>
            <span className="flex items-baseline justify-between gap-3 text-sm">
              <span className="truncate">{c.category_label}</span>
              <span className="num shrink-0">
                <span className="font-semibold">{brl(c.total)}</span>
                <span className="ml-2 inline-block w-9 text-right text-xs text-muted">{pct(c.total / total)}</span>
              </span>
            </span>
            <span className="mt-1.5 block h-2 overflow-hidden rounded-full bg-surface-2">
              <span className="block h-full rounded-full bg-series-1" style={{ width: `${(c.total / max) * 100}%` }} />
            </span>
          </>
        );
        return (
          <li key={c.category_label}>
            {clickable ? (
              <button
                type="button"
                onClick={() => go("transactions", { categoria: c.category, mes: month, tipo: "expense" })}
                className="block w-full rounded-md text-left hover:opacity-80"
                title="Ver transações desta categoria"
              >
                {body}
              </button>
            ) : (
              <div>{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
