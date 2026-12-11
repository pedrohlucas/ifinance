import { useEffect, useMemo, useState } from "react";
import { api, type CategoryOption, type Transaction } from "../lib/api";
import { brl, pct } from "../lib/format";
import { Icon } from "./Icon";

/**
 * Barra fixa embaixo da tela no modo de seleção: aplica a mesma edição a várias transações.
 * Ações: de outra pessoa / minhas, trocar categoria, acrescentar tag.
 */
export function BulkBar({
  selected,
  onDone,
  onCancel,
}: {
  selected: Transaction[];
  onDone: (message: string) => void;
  onCancel: () => void;
}) {
  const [options, setOptions] = useState<CategoryOption[]>([]);
  const [tag, setTag] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [splitOpen, setSplitOpen] = useState(false);

  useEffect(() => {
    api.categoryOptions().then(setOptions).catch(() => {});
  }, []);

  const n = selected.length;
  const total = selected.reduce((s, t) => s + (t.type === "CREDIT" ? -1 : 1) * Math.abs(t.amount), 0);
  const allNotMine = n > 0 && selected.every((t) => t.kind === "not_mine");

  async function run(edit: Parameters<typeof api.bulkEdit>[0], message: string) {
    setBusy(true);
    setError(null);
    try {
      await api.bulkEdit(edit);
      onDone(message);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  const ids = selected.map((t) => t.id);
  const plural = n === 1 ? "transação" : "transações";
  const btn =
    "inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-line px-3 text-sm font-medium hover:bg-surface-2 disabled:opacity-50";
  const anySplit = selected.some((t) => (t.splits ?? []).length > 0);

  return (
    <div className="fixed inset-x-0 bottom-16 z-30 px-3 md:bottom-4 md:left-[232px]" role="region" aria-label="Ações para as selecionadas">
      <div className="mx-auto flex max-w-4xl flex-col gap-2 rounded-2xl border border-line bg-surface p-3 shadow-2xl">
        <div className="flex items-center gap-3">
          <p className="mr-auto text-sm">
            <span className="font-semibold">
              {n} {n === 1 ? "selecionada" : "selecionadas"}
            </span>
            {n > 0 && <span className="num text-muted"> · {total < 0 ? "+" : ""}{brl(total)}</span>}
          </p>
          <button type="button" onClick={onCancel} className="rounded-lg px-2 py-1 text-sm text-muted hover:bg-surface-2 hover:text-fg">
            Cancelar
          </button>
        </div>
        {splitOpen && n > 0 && (
          <BulkSplit
            selected={selected}
            busy={busy}
            onCancel={() => setSplitOpen(false)}
            onApply={(shares, summary) =>
              void run(
                { ids, split_shares: shares, reset_category: false, same_description: false },
                `${n} ${plural} divididas: ${summary}.`,
              ).then(() => setSplitOpen(false))
            }
          />
        )}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={`${btn} ${splitOpen ? "border-accent bg-accent-soft text-accent" : ""}`}
            disabled={!n || busy}
            aria-expanded={splitOpen}
            onClick={() => setSplitOpen((o) => !o)}
          >
            Dividir…
          </button>
          {anySplit && (
            <button
              type="button"
              className={btn}
              disabled={busy}
              onClick={() => run({ ids, split_shares: [], reset_category: false, same_description: false }, `Divisão desfeita em ${n} ${plural}.`)}
            >
              Desfazer divisão
            </button>
          )}
          {allNotMine ? (
            <button type="button" className={btn} disabled={!n || busy} onClick={() => run({ ids, not_mine: false, reset_category: false, same_description: false }, `${n} ${plural} voltaram a contar como suas.`)}>
              São minhas
            </button>
          ) : (
            <button
              type="button"
              className={`${btn} border-warn/50 text-warn hover:bg-warn/10`}
              disabled={!n || busy}
              onClick={() => run({ ids, not_mine: true, reset_category: false, same_description: false }, `${n} ${plural} marcadas como de outra pessoa.`)}
            >
              Não são minhas
            </button>
          )}
          <select
            aria-label="Trocar categoria das selecionadas"
            value=""
            disabled={!n || busy}
            onChange={(e) => {
              const o = options.find((x) => x.value === e.target.value);
              if (o) void run({ ids, category: o.value, reset_category: false, same_description: false }, `Categoria de ${n} ${plural} trocada para ${o.label}.`);
            }}
            className="min-h-9 rounded-lg border border-line bg-surface px-2 text-sm disabled:opacity-50"
          >
            <option value="">Trocar categoria…</option>
            {options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <form
            className="flex items-center gap-1"
            onSubmit={(e) => {
              e.preventDefault();
              const name = tag.trim().replace(/^#/, "");
              if (name) void run({ ids, add_tags: [name], reset_category: false, same_description: false }, `Tag #${name} adicionada a ${n} ${plural}.`).then(() => setTag(""));
            }}
          >
            <input
              value={tag}
              onChange={(e) => setTag(e.target.value)}
              placeholder="#tag"
              aria-label="Tag para adicionar às selecionadas"
              className="min-h-9 w-28 rounded-lg border border-line bg-surface px-2 text-sm placeholder:text-faint"
            />
            <button type="submit" className={btn} disabled={!n || busy || !tag.trim()}>
              <Icon name="tag" className="size-4" />
              Adicionar
            </button>
          </form>
        </div>
        {error && <p className="text-sm text-neg">{error}</p>}
      </div>
    </div>
  );
}

type Unit = "brl" | "pct";
interface Row {
  person: string;
  value: string;
}

/** "1.200,50" | "1200.50" | "50" -> número; vazio ou inválido -> 0 */
function parseNum(s: string): number {
  let t = s.replace(/[^\d,.-]/g, "");
  if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
  const n = Number(t);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** O valor que mais aparece entre as selecionadas (ex.: a parcela de R$ 793,87). */
function commonAmount(txs: Transaction[]): number {
  const count = new Map<number, number>();
  for (const t of txs) {
    const v = Math.round(Math.abs(t.amount) * 100) / 100;
    count.set(v, (count.get(v) ?? 0) + 1);
  }
  return [...count.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? 0;
}

/**
 * Divide várias transações de uma vez, na mesma proporção.
 * Em R$, as partes valem para o valor mais comum entre as selecionadas; nas de outro valor, vale a proporção.
 */
function BulkSplit({
  selected,
  busy,
  onApply,
  onCancel,
}: {
  selected: Transaction[];
  busy: boolean;
  onApply: (shares: { person: string; share: number }[], summary: string) => void;
  onCancel: () => void;
}) {
  const ref = useMemo(() => commonAmount(selected), [selected]);
  const varied = selected.some((t) => Math.abs(Math.abs(t.amount) - ref) > 0.005);
  const [unit, setUnit] = useState<Unit>(varied ? "pct" : "brl");
  const [rows, setRows] = useState<Row[]>([{ person: "", value: "" }]);

  const fraction = (r: Row) => (unit === "pct" ? parseNum(r.value) / 100 : ref > 0 ? parseNum(r.value) / ref : 0);
  const filled = rows.filter((r) => r.person.trim() && fraction(r) > 0);
  const others = filled.reduce((s, r) => s + fraction(r), 0);
  const mine = 1 - others;
  const total = selected.reduce((s, t) => s + Math.abs(t.amount), 0);
  const error =
    others > 1 + 1e-6
      ? "A parte dos outros passa do valor total."
      : rows.some((r) => !r.person.trim() && parseNum(r.value) > 0)
        ? "Falta o nome de alguém."
        : null;

  const field = "min-h-9 rounded-lg border border-line bg-surface-2 px-2 text-sm placeholder:text-faint";
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-accent/30 bg-accent-soft/40 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold">Dividir as {selected.length} selecionadas</p>
        <div className="flex rounded-lg bg-surface-2 p-0.5 text-xs font-semibold" role="radiogroup" aria-label="Unidade">
          {(["brl", "pct"] as Unit[]).map((u) => (
            <button
              key={u}
              type="button"
              role="radio"
              aria-checked={unit === u}
              onClick={() => {
                // converte o que já foi digitado para a outra unidade
                setRows(rows.map((r) => {
                  const f = fraction(r);
                  if (!f) return r;
                  const v = u === "pct" ? f * 100 : f * ref;
                  return { ...r, value: v.toLocaleString("pt-BR", { maximumFractionDigits: 2, useGrouping: false }) };
                }));
                setUnit(u);
              }}
              className={`rounded-md px-2.5 py-1 ${unit === u ? "bg-surface text-fg shadow-sm" : "text-muted"}`}
            >
              {u === "brl" ? "R$" : "%"}
            </button>
          ))}
        </div>
      </div>
      <p className="text-xs text-muted">
        {unit === "brl"
          ? `Quanto é de cada pessoa em uma transação de ${brl(ref)}${varied ? " (o valor mais comum); nas de outro valor vale a mesma proporção" : ""}.`
          : "Quanto de cada transação é de cada pessoa. O resto é seu."}
      </p>
      {rows.map((r, i) => (
        <div key={i} className="flex items-center gap-2">
          <input
            value={r.person}
            onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, person: e.target.value } : x)))}
            placeholder="Nome (ex.: Mãe)"
            aria-label={`Pessoa ${i + 1}`}
            className={`${field} min-w-0 flex-1`}
          />
          <input
            inputMode="decimal"
            value={r.value}
            onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))}
            placeholder={unit === "brl" ? "R$ 0,00" : "0 %"}
            aria-label={`Parte de ${r.person || `pessoa ${i + 1}`} em ${unit === "brl" ? "reais" : "porcentagem"}`}
            className={`${field} num w-28 text-right`}
          />
          <button
            type="button"
            onClick={() => setRows(rows.length > 1 ? rows.filter((_, j) => j !== i) : [{ person: "", value: "" }])}
            aria-label={`Remover ${r.person || `pessoa ${i + 1}`}`}
            className="rounded-lg p-2 text-muted hover:bg-surface-2 hover:text-fg"
          >
            <Icon name="close" className="size-4" />
          </button>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        <button type="button" onClick={() => setRows([...rows, { person: "", value: "" }])} className="font-semibold text-accent hover:underline">
          + Adicionar pessoa
        </button>
        <button
          type="button"
          onClick={() => {
            const f = 1 / (rows.length + 1);
            const v = unit === "pct" ? f * 100 : f * ref;
            setRows(rows.map((r) => ({ ...r, value: v.toLocaleString("pt-BR", { maximumFractionDigits: 2, useGrouping: false }) })));
          }}
          className="font-semibold text-accent hover:underline"
        >
          Dividir igualmente ({rows.length + 1} pessoas)
        </button>
      </div>
      <p className="num flex flex-wrap justify-between gap-2 rounded-lg bg-surface px-3 py-2 text-sm">
        <span>
          Sua parte: <strong className={mine < -1e-6 ? "text-neg" : ""}>{pct(Math.max(0, mine))}</strong>
          {unit === "brl" && ref > 0 && <span className="text-muted"> ({brl(Math.max(0, mine) * ref)} de {brl(ref)})</span>}
        </span>
        <span className="text-muted">
          Somando as {selected.length}: você {brl(Math.max(0, mine) * total)} · outros {brl(Math.min(1, others) * total)}
        </span>
      </p>
      {error && <p className="text-xs text-neg">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="rounded-lg px-3 py-1.5 text-sm text-muted hover:bg-surface-2 hover:text-fg">
          Fechar
        </button>
        <button
          type="button"
          disabled={busy || Boolean(error) || filled.length === 0}
          onClick={() =>
            onApply(
              filled.map((r) => ({ person: r.person.trim(), share: Math.min(1, fraction(r)) })),
              filled.map((r) => `${r.person.trim()} ${pct(fraction(r))}`).join(", "),
            )
          }
          className="rounded-lg bg-accent px-3.5 py-1.5 text-sm font-semibold text-white hover:brightness-110 disabled:opacity-50"
        >
          Dividir {selected.length}
        </button>
      </div>
    </div>
  );
}
