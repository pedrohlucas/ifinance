import { useState } from "react";
import type { YearCategory } from "../lib/api";
import { brl, monthTitle, pct } from "../lib/format";
import { go } from "../lib/hooks";

const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const TOP = 10;

/** "1234.5" -> "1,2k"; "312" -> "312". Cabe numa célula estreita; o valor exato fica no title. */
function short(v: number): string {
  if (v >= 1000) return `${(v / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}k`;
  return Math.round(v).toLocaleString("pt-BR");
}

/**
 * Gasto por categoria (linhas) × mês (colunas). Quanto mais forte o azul, mais dinheiro.
 * Uma escala só para a tabela inteira, então dá para comparar qualquer célula com qualquer outra.
 * Clicar numa célula abre as transações daquela categoria naquele mês.
 */
export function CategoryHeatmap({
  year,
  categories,
  currentMonth,
}: {
  year: number;
  categories: YearCategory[];
  currentMonth: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const grand = categories.reduce((s, c) => s + c.total, 0);
  if (!grand) return <p className="py-6 text-sm text-muted">Sem gastos neste ano.</p>;

  const shown = expanded ? categories : categories.slice(0, TOP);
  const rest = categories.slice(TOP);
  const rows: (YearCategory & { other?: boolean })[] =
    !expanded && rest.length
      ? [
          ...shown,
          {
            category: "",
            category_label: `Outras ${rest.length} categorias`,
            total: rest.reduce((s, c) => s + c.total, 0),
            months: MONTHS.map((_, i) => rest.reduce((s, c) => s + (c.months[i] ?? 0), 0)),
            other: true,
          },
        ]
      : shown;
  const max = Math.max(...rows.flatMap((r) => r.months));
  const monthKey = (i: number) => `${year}-${String(i + 1).padStart(2, "0")}`;

  return (
    <div>
      <div className="-mx-5 overflow-x-auto">
        <table className="w-full min-w-[760px] border-separate border-spacing-0.5 px-4 text-xs">
          <thead>
            <tr className="text-muted">
              <th scope="col" className="sticky left-0 z-[1] bg-surface py-1.5 pr-3 text-left font-medium">
                Categoria
              </th>
              {MONTHS.map((m, i) => (
                <th
                  key={m}
                  scope="col"
                  className={`w-[6.5%] py-1.5 text-center font-medium ${monthKey(i) === currentMonth ? "text-fg" : ""} ${monthKey(i) > currentMonth ? "opacity-50" : ""}`}
                >
                  {m}
                </th>
              ))}
              <th scope="col" className="py-1.5 pl-3 text-right font-medium">
                Total
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.category_label} className="group">
                <th
                  scope="row"
                  className="sticky left-0 z-[1] max-w-44 truncate bg-surface py-1 pr-3 text-left text-[13px] font-medium group-hover:text-accent"
                  title={r.category_label}
                >
                  {r.category_label}
                </th>
                {r.months.map((v, i) => {
                  const a = v > 0 ? 0.1 + 0.8 * Math.sqrt(v / max) : 0;
                  const m = monthKey(i);
                  const label = `${r.category_label} em ${monthTitle(m)}: ${brl(v)}`;
                  const cell = (
                    <span
                      className={`num block rounded-md py-1.5 text-center ${a > 0.55 ? "font-semibold text-white" : v > 0 ? "text-fg" : "text-faint"} ${m > currentMonth ? "opacity-50" : ""}`}
                      style={{ background: a ? `color-mix(in oklab, var(--series-1) ${Math.round(a * 100)}%, transparent)` : "var(--surface-2)" }}
                    >
                      {v > 0 ? short(v) : "·"}
                    </span>
                  );
                  return (
                    <td key={m} className="p-0">
                      {v > 0 && !r.other ? (
                        <button
                          type="button"
                          title={`${label} — ver transações`}
                          aria-label={label}
                          onClick={() => go("transactions", { categoria: r.category, mes: m, tipo: "expense" })}
                          className="block w-full rounded-md hover:ring-2 hover:ring-accent"
                        >
                          {cell}
                        </button>
                      ) : (
                        <span title={label}>{cell}</span>
                      )}
                    </td>
                  );
                })}
                <td className="py-1 pl-3 text-right whitespace-nowrap">
                  <span className="num block text-[13px] font-semibold">{brl(r.total)}</span>
                  <span className="num block text-[11px] text-muted">{pct(r.total / grand)} do ano</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs text-muted">
        <span className="flex items-center gap-2">
          Menos
          <span
            className="inline-block h-2.5 w-28 rounded-full"
            style={{ background: "linear-gradient(90deg, color-mix(in oklab, var(--series-1) 10%, transparent), var(--series-1))" }}
            aria-hidden="true"
          />
          Mais · valores em reais (k = mil)
        </span>
        {rest.length > 0 && (
          <button type="button" onClick={() => setExpanded((e) => !e)} className="font-semibold text-accent hover:underline">
            {expanded ? `Mostrar só as ${TOP} maiores` : `Mostrar todas as ${categories.length} categorias`}
          </button>
        )}
      </div>
    </div>
  );
}
