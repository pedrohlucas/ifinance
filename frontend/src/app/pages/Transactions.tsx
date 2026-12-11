import { useEffect, useMemo, useState } from "react";
import type { AppContext } from "../App";
import { BulkBar } from "../components/BulkBar";
import { Icon } from "../components/Icon";
import { TransactionRow } from "../components/TransactionRow";
import { TxEditor } from "../components/TxEditor";
import { Card, ErrorBox, Loading } from "../components/ui";
import { api, type Transaction, type TransactionQuery } from "../lib/api";
import { brl, longDay, monthName } from "../lib/format";
import { go, useLoad } from "../lib/hooks";

type Kind = NonNullable<TransactionQuery["kind"]> | "";
const KINDS: { value: Kind; label: string }[] = [
  { value: "", label: "Tudo" },
  { value: "expense", label: "Gastos" },
  { value: "income", label: "Receitas" },
  { value: "own_transfer", label: "Entre suas contas" },
  { value: "not_mine", label: "De outras pessoas" },
];
const PAGE = 300;

export function Transactions({ ctx, params }: { ctx: AppContext; params: URLSearchParams }) {
  const { month, today, reloadKey } = ctx;
  const [q, setQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [kind, setKind] = useState<Kind>((params.get("tipo") as Kind) ?? "");
  const [category, setCategory] = useState(params.get("categoria") ?? "");
  const [tag, setTag] = useState(params.get("tag") ?? "");
  const [account, setAccount] = useState("");
  const [allMonths, setAllMonths] = useState(params.get("todos") === "1");
  const [editing, setEditing] = useState<Transaction | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Map<string, Transaction>>(new Map());
  const [toast, setToast] = useState<string | null>(null);
  const [limit, setLimit] = useState(PAGE);

  // filtros vindos de um link (ex.: clique numa categoria na Visão geral)
  useEffect(() => {
    setKind((params.get("tipo") as Kind) ?? "");
    setCategory(params.get("categoria") ?? "");
    setTag(params.get("tag") ?? "");
    setAllMonths(params.get("todos") === "1");
  }, [params]);
  useEffect(() => {
    const id = setTimeout(() => setDebouncedQ(q.trim()), 250);
    return () => clearTimeout(id);
  }, [q]);
  useEffect(() => {
    setLimit(PAGE);
    setSelected(new Map());
  }, [month, debouncedQ, kind, category, tag, account, allMonths]);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(id);
  }, [toast]);

  const accounts = useLoad(() => api.overview(month).then((o) => o.accounts), [reloadKey]);
  const tagList = useLoad(() => api.tags(), [reloadKey]);
  const state = useLoad(
    () =>
      api.transactions({
        month: allMonths ? undefined : month,
        q: debouncedQ || undefined,
        kind: kind || undefined,
        category: category || undefined,
        tag: tag || undefined,
        account: account || undefined,
        limit,
        offset: 0,
      }),
    [month, debouncedQ, kind, category, tag, account, allMonths, limit, reloadKey],
  );

  const page = state.kind === "ready" ? state.data : null;
  const catLabel = page?.categories.find((c) => c.value === category)?.label ?? category;
  const accLabel = accounts.kind === "ready" ? (accounts.data.find((a) => a.id === account)?.name ?? account) : account;
  const active = [
    kind && { key: "kind", label: KINDS.find((k) => k.value === kind)?.label ?? kind, clear: () => setKind("") },
    category && { key: "cat", label: catLabel, clear: () => setCategory("") },
    tag && { key: "tag", label: `#${tag}`, clear: () => setTag("") },
    account && { key: "acc", label: accLabel ?? "Conta", clear: () => setAccount("") },
    debouncedQ && { key: "q", label: `“${debouncedQ}”`, clear: () => setQ("") },
  ].filter(Boolean) as { key: string; label: string; clear: () => void }[];
  function toggle(t: Transaction) {
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(t.id)) next.delete(t.id);
      else next.set(t.id, t);
      return next;
    });
  }
  function selectAll() {
    const rows = page?.results ?? [];
    setSelected((prev) => (prev.size === rows.length ? new Map() : new Map(rows.map((t) => [t.id, t]))));
  }
  function stopSelecting() {
    setSelecting(false);
    setSelected(new Map());
  }
  function clearAll() {
    setKind("");
    setCategory("");
    setTag("");
    setAccount("");
    setQ("");
    if (location.hash.includes("?")) go("transactions");
  }
  const groups = useMemo(() => groupByDay(page?.results ?? []), [page]);
  const totals = useMemo(() => {
    const rows = page?.results ?? [];
    let out = 0, inn = 0;
    for (const t of rows) {
      const mine = Math.abs(t.amount) * (t.my_share ?? 1); // valor dividido: só a sua parte
      if (t.kind === "expense") out += mine;
      else if (t.kind === "refund") out -= mine;
      else if (t.kind === "income") inn += mine;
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
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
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
          <select
            value={tag}
            onChange={(e) => setTag(e.target.value)}
            aria-label="Tag"
            className="min-h-9 rounded-lg border border-line bg-surface px-3 text-sm"
          >
            <option value="">Todas as tags</option>
            {tag && !(tagList.kind === "ready" && tagList.data.some((t) => t.name === tag)) && <option value={tag}>#{tag}</option>}
            {tagList.kind === "ready" &&
              tagList.data.map((t) => (
                <option key={t.name} value={t.name}>
                  #{t.name}
                </option>
              ))}
          </select>
          <label className="flex min-h-9 items-center gap-2 px-1 text-sm text-muted">
            <input type="checkbox" checked={allMonths} onChange={(e) => setAllMonths(e.target.checked)} />
            Todos os meses
          </label>
        </div>
      </Card>

      {active.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 px-1 text-sm">
          <span className="text-muted">Filtrando por</span>
          {active.map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={f.clear}
              className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2.5 py-0.5 text-xs font-medium hover:border-accent hover:text-accent"
              title="Remover este filtro"
            >
              {f.label}
              <Icon name="close" className="size-3" />
            </button>
          ))}
          <button type="button" onClick={clearAll} className="text-xs font-semibold text-accent hover:underline">
            Limpar tudo
          </button>
        </div>
      )}

      {state.kind === "loading" && <Loading />}
      {state.kind === "error" && <ErrorBox message={state.message} />}
      {page && (
        <>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-1">
          <p className="mr-auto text-sm text-muted">
            <span className="font-semibold text-fg">{page.total}</span> transações
            {allMonths ? " em todos os meses" : ` em ${monthName(month)}`}
            {totals.complete && (totals.out > 0 || totals.inn > 0) && (
              <>
                {" · "}gastos <span className="num font-semibold text-fg">{brl(totals.out)}</span>
                {" · "}receitas <span className="num font-semibold text-pos">{brl(totals.inn)}</span>
              </>
            )}
          </p>
          {page.results.length > 0 &&
            (selecting ? (
              <button type="button" onClick={selectAll} className="text-sm font-semibold text-accent hover:underline">
                {selected.size === page.results.length ? "Desmarcar todas" : `Selecionar todas (${page.results.length})`}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setSelecting(true)}
                className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-line px-3 text-sm font-medium hover:bg-surface-2"
              >
                <Icon name="edit" className="size-4" />
                Selecionar várias
              </button>
            ))}
          </div>
          {toast && (
            <p role="status" className="rounded-lg border border-pos/30 bg-pos/10 px-3 py-2 text-sm text-pos">
              {toast}
            </p>
          )}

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
                      <TransactionRow
                        key={t.id}
                        t={t}
                        today={today}
                        onOpen={setEditing}
                        selected={selecting ? selected.has(t.id) : undefined}
                        onToggle={toggle}
                      />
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

      {selecting && <div className="h-36" aria-hidden="true" />}
      {selecting && (
        <BulkBar
          selected={[...selected.values()]}
          onCancel={stopSelecting}
          onDone={(msg) => {
            setToast(msg);
            setSelected(new Map());
            ctx.refresh();
          }}
        />
      )}
      {editing && <TxEditor tx={editing} onClose={() => setEditing(null)} onSaved={ctx.refresh} />}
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
