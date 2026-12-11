import { useEffect, useState } from "react";
import { api, type CategoryOption, type Transaction } from "../lib/api";
import { brl } from "../lib/format";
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
        <div className="flex flex-wrap items-center gap-2">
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
