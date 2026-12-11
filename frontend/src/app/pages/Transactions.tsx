import { useEffect, useMemo, useState } from "react";
import type { AppContext } from "../App";
import { TransactionRow } from "../components/TransactionRow";
import { Card, ErrorBox, Loading } from "../components/ui";
import { api, type Transaction, type TransactionQuery } from "../lib/api";
import { brl, longDay, monthName } from "../lib/format";
import { useLoad } from "../lib/hooks";

type Kind = NonNullable<TransactionQuery["kind"]> | "";
const KINDS: { value: Kind; label: string }[] = [
  { value: "", label: "Tudo" },
  { value: "expense", label: "Gastos" },
  { value: "income", label: "Receitas" },
  { value: "own_transfer", label: "Entre suas contas" },
];
const PAGE = 300;

export function Transactions({ ctx, params }: { ctx: AppContext; params: URLSearchParams }) {
  const { month, today, reloadKey } = ctx;
  const [q, setQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [kind, setKind] = useState<Kind>((params.get("tipo") as Kind) ?? "");
  const [category, setCategory] = useState(params.get("categoria") ?? "");
  const [account, setAccount] = useState("");
  const [allMonths, setAllMonths] = useState(false);
  const [limit, setLimit] = useState(PAGE);

  // filtros vindos de um link (ex.: clique numa categoria na Visão geral)
  useEffect(() => {
    setKind((params.get("tipo") as Kind) ?? "");
    setCategory(params.get("categoria") ?? "");
  }, [params]);
  useEffect(() => {
    const id = setTimeout(() => setDebouncedQ(q.trim()), 250);
    return () => clearTimeout(id);
  }, [q]);
  useEffect(() => setLimit(PAGE), [month, debouncedQ, kind, category, account, allMonths]);

  const accounts = useLoad(() => api.overview(month).then((o) => o.accounts), [reloadKey]);
  const state = useLoad(
    () =>
      api.transactions({
        month: allMonths ? undefined : month,
        q: debouncedQ || undefined,
        kind: kind || undefined,
        category: category || undefined,
        account: account || undefined,
        limit,
        offset: 0,
      }),
    [month, debouncedQ, kind, category, account, allMonths, limit, reloadKey],
  );

  const page = state.kind === "ready" ? state.data : null;
  const groups = useMemo(() => groupByDay(page?.results ?? []), [page]);
  const totals = useMemo(() => {
    const rows = page?.results ?? [];
    let out = 0, inn = 0;
    for (const t of rows) {
      if (t.kind === "expense") out += Math.abs(t.amount);
      else if (t.kind === "refund") out -= Math.abs(t.amount);
      else if (t.kind === "income") inn += Math.abs(t.amount);
    }
    return { out, inn, complete: rows.length === (page?.total ?? 0) };
  }, [page]);

  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-1 rounded-lg bg-surface-2 p-1" role="group" aria-label="Tipo">
          {KINDS.map((k) => (
            <button
              key={k.value}
              type="button"
              aria-pressed={kind === k.value}
              onClick={() => setKind(k.value)}
              className={`flex-1 rounded-md px-3 py-1.5 text-sm font-medium whitespace-nowrap ${
                kind === k.value ? "bg-surface text-fg shadow-sm" : "text-muted hover:text-fg"
              }`}
            >
              {k.label}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Buscar por descrição, pessoa, loja…"
            aria-label="Buscar"
            className="min-h-9 rounded-lg border border-line bg-surface px-3 text-sm placeholder:text-faint"
          />
          <select
            value={account}
            onChange={(e) => setAccount(e.target.value)}
            aria-label="Conta"
            className="min-h-9 rounded-lg border border-line bg-surface px-3 text-sm"
          >
            <option value="">Todas as contas</option>
            {accounts.kind === "ready" &&
              accounts.data.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
          </select>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            aria-label="Categoria"
            className="min-h-9 rounded-lg border border-line bg-surface px-3 text-sm"
          >
            <option value="">Todas as categorias</option>
            {(page?.categories ?? (category ? [{ value: category, label: category }] : [])).map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
          <label className="flex min-h-9 items-center gap-2 px-1 text-sm text-muted">
            <input type="checkbox" checked={allMonths} onChange={(e) => setAllMonths(e.target.checked)} />
            Todos os meses
          </label>
        </div>
      </Card>

      {state.kind === "loading" && <Loading />}
      {state.kind === "error" && <ErrorBox message={state.message} />}
      {page && (
        <>
          <p className="px-1 text-sm text-muted">
            <span className="font-semibold text-fg">{page.total}</span> transações
            {allMonths ? " em todos os meses" : ` em ${monthName(month)}`}
            {totals.complete && (totals.out > 0 || totals.inn > 0) && (
              <>
                {" · "}gastos <span className="num font-semibold text-fg">{brl(totals.out)}</span>
                {" · "}receitas <span className="num font-semibold text-pos">{brl(totals.inn)}</span>
              </>
            )}
          </p>

          {groups.length === 0 ? (
            <Card>
              <p className="text-sm text-muted">Nenhuma transação com esses filtros.</p>
            </Card>
          ) : (
            <Card className="py-1">
              {groups.map(([day, rows]) => (
                <section key={day}>
                  <h3 className="-mx-5 flex items-center justify-between gap-3 border-y border-line bg-surface-2/60 px-5 py-1.5 text-xs font-semibold text-muted first:border-t-0">
                    <span className="first-letter:uppercase">{longDay(day)}</span>
                    {day > today && <span className="text-warn">Agendado</span>}
                  </h3>
                  <ul className="divide-y divide-line">
                    {rows.map((t) => (
                      <TransactionRow key={t.id} t={t} today={today} />
                    ))}
                  </ul>
                </section>
              ))}
            </Card>
          )}

          {page.results.length < page.total && (
            <button
              type="button"
              onClick={() => setLimit((l) => l + PAGE)}
              className="mx-auto rounded-lg border border-line px-4 py-2 text-sm font-medium hover:bg-surface-2"
            >
              Carregar mais ({page.total - page.results.length} restantes)
            </button>
          )}
        </>
      )}
    </div>
  );
}

function groupByDay(rows: Transaction[]): [string, Transaction[]][] {
  const map = new Map<string, Transaction[]>();
  for (const t of rows) {
    const list = map.get(t.date);
    if (list) list.push(t);
    else map.set(t.date, [t]);
  }
  return [...map.entries()];
}
