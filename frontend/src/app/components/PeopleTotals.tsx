import type { PersonTotal } from "../lib/api";
import { brl } from "../lib/format";

/**
 * Parte de cada pessoa nos gastos que você dividiu (ex.: parcela do empréstimo: mãe e irmão).
 * É o quanto cada uma te deve no período. Essa parte já não entra nos seus gastos.
 */
export function PeopleTotals({ people }: { people: PersonTotal[] }) {
  const rows = people.filter((p) => p.owed > 0.005 || p.received > 0.005);
  if (!rows.length) return null;
  const max = Math.max(...rows.map((p) => p.owed), 1);
  const total = rows.reduce((s, p) => s + p.owed, 0);
  return (
    <div>
      <ul className="flex flex-col gap-3">
        {rows.map((p) => (
          <li key={p.person}>
            <p className="flex items-baseline justify-between gap-3 text-sm">
              <span className="truncate font-medium">
                {p.person}
                <span className="ml-2 text-xs font-normal text-muted">
                  {p.count} {p.count === 1 ? "divisão" : "divisões"}
                </span>
              </span>
              <span className="num shrink-0 font-semibold">{brl(p.owed)}</span>
            </p>
            <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-surface-2">
              <span className="block h-full rounded-full bg-accent" style={{ width: `${(p.owed / max) * 100}%` }} />
            </span>
            {p.received > 0.005 && <p className="num mt-1 text-xs text-muted">+ {brl(p.received)} em entradas que eram de {p.person}</p>}
          </li>
        ))}
      </ul>
      <p className="mt-4 flex justify-between border-t border-line pt-3 text-sm">
        <span className="text-muted">Total que os outros te devem</span>
        <span className="num font-semibold">{brl(total)}</span>
      </p>
    </div>
  );
}
