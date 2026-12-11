import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { api, type CategoryOption, type Transaction } from "../lib/api";
import { brl, longDay, pct } from "../lib/format";
import { describe } from "../lib/text";
import { Icon } from "./Icon";
import { Button, TagChip } from "./ui";

// carregados uma vez por sessão; mudam pouco
let optionsCache: Promise<CategoryOption[]> | null = null;

/**
 * Painel para corrigir a categoria e pôr tags numa transação.
 * Desktop: painel à direita. Celular: folha que sobe de baixo. Esc ou clique fora fecha.
 */
export function TxEditor({ tx, onClose, onSaved }: { tx: Transaction; onClose: () => void; onSaved: () => void }) {
  const { title, detail } = describe(tx.description);
  const [options, setOptions] = useState<CategoryOption[]>([]);
  const [known, setKnown] = useState<string[]>([]);
  const [category, setCategory] = useState(tx.category);
  const [tags, setTags] = useState<string[]>(tx.tags ?? []);
  const [draft, setDraft] = useState("");
  const [sameDesc, setSameDesc] = useState(false);
  const wasNotMine = tx.kind === "not_mine";
  const hadSplits = (tx.splits ?? []).length > 0;
  const [owner, setOwner] = useState<Owner>(wasNotMine ? "other" : hadSplits ? "split" : "mine");
  const notMine = owner === "other";
  const [parts, setParts] = useState<Part[]>(() => (tx.splits ?? []).map((p) => ({ person: p.person, value: money(p.amount) })));
  const [people, setPeople] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const tagInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    optionsCache ??= api.categoryOptions();
    optionsCache.then(setOptions).catch(() => (optionsCache = null));
    api.tags().then((t) => setKnown(t.map((x) => x.name))).catch(() => {});
    api.people().then((p) => setPeople(p.map((x) => x.person))).catch(() => {});
  }, []);

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const onKey = (e: globalThis.KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
      prev?.focus();
    };
  }, [onClose]);

  const bankCategory = tx.bank_category ?? tx.category;
  const categoryChanged = category !== tx.category;
  const ownerChanged = notMine !== wasNotMine;
  // divisão: a parte dos outros em reais; a sua é o resto
  const total = Math.abs(tx.amount);
  const filled = parts.filter((p) => p.person.trim() && parseMoney(p.value) > 0);
  const others = filled.reduce((s, p) => s + parseMoney(p.value), 0);
  const mine = total - others;
  const splitError =
    owner !== "split"
      ? null
      : others > total + 0.005
        ? `A parte dos outros passa do valor em ${brl(others - total)}.`
        : parts.some((p) => !p.person.trim() && parseMoney(p.value) > 0)
          ? "Falta o nome de alguém."
          : null;
  const wantedSplit = owner === "split" ? filled.map((p) => ({ person: p.person.trim(), amount: round2(parseMoney(p.value)) })) : [];
  const splitChanged = splitKey(wantedSplit) !== splitKey(tx.splits ?? []);
  const dirty = categoryChanged || ownerChanged || splitChanged || tags.join("|") !== (tx.tags ?? []).join("|");
  // a categoria atual pode não estar na lista (rótulos repetidos); garante que aparece
  const opts = useMemo(
    () => (options.some((o) => o.value === category) ? options : [{ value: category, label: tx.category_label }, ...options]),
    [options, category, tx.category_label],
  );
  const suggestions = known.filter((k) => !tags.some((t) => t.toLowerCase() === k.toLowerCase()));
  const filtered = draft ? suggestions.filter((s) => s.toLowerCase().includes(draft.toLowerCase())) : suggestions;

  function addTag(raw: string) {
    const name = raw.trim().replace(/^#/, "").slice(0, 40);
    if (name && !tags.some((t) => t.toLowerCase() === name.toLowerCase())) setTags([...tags, name]);
    setDraft("");
    tagInput.current?.focus();
  }

  function onTagKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      if (draft.trim()) addTag(draft);
    } else if (e.key === "Backspace" && !draft && tags.length) {
      setTags(tags.slice(0, -1));
    }
  }

  /** Ações de um clique (duplicata): salvam na hora e fecham o painel. */
  async function quick(edit: { duplicate?: boolean; not_duplicate?: boolean }) {
    setSaving(true);
    setError(null);
    try {
      await api.editTransaction(tx.id, { reset_category: false, same_description: false, ...edit });
      onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSaving(false);
    }
  }

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const pending = draft.trim() ? [...tags, draft.trim().replace(/^#/, "")] : tags;
      const reset = categoryChanged && category === bankCategory;
      await api.editTransaction(tx.id, {
        category: categoryChanged && !reset ? category : null,
        reset_category: reset,
        same_description: (categoryChanged || ownerChanged || splitChanged) && sameDesc,
        not_mine: ownerChanged ? notMine : null,
        split: splitChanged ? wantedSplit : null,
        tags: pending,
      });
      onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-40 flex items-end md:items-stretch md:justify-end">
      <div className="absolute inset-0 bg-black/50 backdrop-blur-[2px]" onClick={onClose} aria-hidden="true" />
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tx-editor-title"
        className="relative flex max-h-[90dvh] w-full flex-col rounded-t-2xl border border-line bg-surface shadow-2xl outline-none md:max-h-none md:w-[420px] md:rounded-none md:rounded-l-2xl"
      >
        <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-line md:hidden" aria-hidden="true" />
        <header className="flex items-start gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0 flex-1">
            <p className="text-xs text-muted first-letter:uppercase">{longDay(tx.date)}</p>
            <h2 id="tx-editor-title" className="mt-0.5 text-lg leading-snug font-bold break-words">
              {title}
            </h2>
            <p className="mt-0.5 text-xs text-muted">{[detail, tx.account].filter(Boolean).join(" · ")}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Fechar" className="-mr-2 rounded-lg p-2 text-muted hover:bg-surface-2 hover:text-fg">
            <Icon name="close" className="size-5" />
          </button>
        </header>

        <div className="flex flex-col gap-6 overflow-y-auto px-5 py-5">
          <p className={`num text-3xl font-bold tracking-tight ${notMine ? "text-faint line-through decoration-2" : tx.type === "CREDIT" ? "text-pos" : ""}`}>
            {tx.type === "CREDIT" ? "+" : "−"}
            {brl(tx.amount)}
          </p>

          {(tx.duplicate_of || tx.kind === "duplicate") && (
            <section className="flex flex-col gap-2 rounded-xl border border-warn/40 bg-warn/10 p-3">
              <p className="text-sm font-semibold text-warn">
                {tx.kind === "duplicate" ? "Marcada como duplicada" : "Parece duplicada"}
              </p>
              <p className="text-xs text-muted">
                {tx.kind === "duplicate"
                  ? "Não conta nos totais. Se foi engano, volte a contar."
                  : "Tem o mesmo valor e descrição de outra transação próxima, e por enquanto as duas contam. Parcelas e débitos mensais às vezes parecem repetidos sem ser."}
              </p>
              <div className="flex flex-wrap gap-2">
                {tx.kind === "duplicate" ? (
                  <Button disabled={saving} onClick={() => quick({ duplicate: false })}>
                    Voltar a contar
                  </Button>
                ) : (
                  <>
                    <Button disabled={saving} onClick={() => quick({ duplicate: true })}>
                      É duplicada, tirar dos totais
                    </Button>
                    <Button disabled={saving} onClick={() => quick({ not_duplicate: true })}>
                      Não é duplicada
                    </Button>
                  </>
                )}
              </div>
            </section>
          )}

          <section className="flex flex-col gap-2">
            <span id="tx-owner" className="text-sm font-semibold">
              De quem é?
            </span>
            <div className="grid grid-cols-3 gap-1 rounded-lg bg-surface-2 p-1" role="radiogroup" aria-labelledby="tx-owner">
              {OWNERS.map((o) => (
                <button
                  key={o.value}
                  type="button"
                  role="radio"
                  aria-checked={owner === o.value}
                  onClick={() => {
                    setOwner(o.value);
                    if (o.value === "split" && parts.length === 0) setParts([{ person: "", value: "" }]);
                  }}
                  className={`rounded-md px-2 py-2 text-sm font-medium ${
                    owner === o.value
                      ? o.value === "other"
                        ? "bg-warn/15 text-warn ring-1 ring-warn/40"
                        : o.value === "split"
                          ? "bg-accent-soft text-accent ring-1 ring-accent/40"
                          : "bg-surface text-fg shadow-sm"
                      : "text-muted hover:text-fg"
                  }`}
                >
                  {o.label}
                </button>
              ))}
            </div>

            {owner === "split" ? (
              <div className="flex flex-col gap-2">
                <p className="text-xs text-muted">Quanto é de cada pessoa? O resto fica com você e só ele entra nos seus gastos.</p>
                <datalist id="tx-people">
                  {people.map((p) => (
                    <option key={p} value={p} />
                  ))}
                </datalist>
                {parts.map((p, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <input
                      list="tx-people"
                      value={p.person}
                      onChange={(e) => setParts(parts.map((x, j) => (j === i ? { ...x, person: e.target.value } : x)))}
                      placeholder="Nome (ex.: Mãe)"
                      aria-label={`Pessoa ${i + 1}`}
                      autoFocus={i === parts.length - 1 && !p.person}
                      className="min-h-10 min-w-0 flex-1 rounded-lg border border-line bg-surface-2 px-3 text-sm placeholder:text-faint"
                    />
                    <span className="relative w-32 shrink-0">
                      <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-xs text-faint">R$</span>
                      <input
                        inputMode="decimal"
                        value={p.value}
                        onChange={(e) => setParts(parts.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))}
                        placeholder="0,00"
                        aria-label={`Valor de ${p.person || `pessoa ${i + 1}`}`}
                        className="num min-h-10 w-full rounded-lg border border-line bg-surface-2 pr-3 pl-8 text-right text-sm placeholder:text-faint"
                      />
                    </span>
                    <button
                      type="button"
                      onClick={() => setParts(parts.filter((_, j) => j !== i))}
                      aria-label={`Remover ${p.person || `pessoa ${i + 1}`}`}
                      className="rounded-lg p-2 text-muted hover:bg-surface-2 hover:text-fg"
                    >
                      <Icon name="close" className="size-4" />
                    </button>
                  </div>
                ))}
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                  <button type="button" onClick={() => setParts([...parts, { person: "", value: "" }])} className="font-semibold text-accent hover:underline">
                    + Adicionar pessoa
                  </button>
                  {parts.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const each = round2(total / (parts.length + 1));
                        setParts(parts.map((x) => ({ ...x, value: money(each) })));
                      }}
                      className="font-semibold text-accent hover:underline"
                    >
                      Dividir igualmente ({parts.length + 1} pessoas)
                    </button>
                  )}
                </div>
                <div className="flex items-center justify-between rounded-lg bg-surface-2 px-3 py-2 text-sm">
                  <span className="text-muted">Sua parte</span>
                  <span className={`num font-semibold ${mine < -0.005 ? "text-neg" : ""}`}>
                    {mine < -0.005 ? "−" : ""}
                    {brl(mine)} <span className="font-normal text-muted">({pct(Math.max(0, mine) / (total || 1))})</span>
                  </span>
                </div>
                {splitError && <p className="text-xs text-neg">{splitError}</p>}
              </div>
            ) : (
              <p className="text-xs text-muted">
                {notMine
                  ? `Não entra nos seus ${tx.type === "CREDIT" ? "recebimentos" : "gastos"}, no resultado do mês nem nos gráficos. Dica: ponha uma tag com o nome da pessoa (ex.: #mãe) para ver quanto foi dela.`
                  : "Compra feita para alguém no seu cartão ou Pix que só passou pela sua conta? Marque como de outra pessoa. Se foi só uma parte, use Dividir."}
              </p>
            )}
          </section>

          <section className="flex flex-col gap-2">
            <label htmlFor="tx-cat" className="text-sm font-semibold">
              Categoria
            </label>
            <select
              id="tx-cat"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="min-h-10 rounded-lg border border-line bg-surface-2 px-3 text-sm"
            >
              {opts.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            <p className="text-xs text-muted">
              {category !== bankCategory ? (
                <>
                  O banco classificou como <strong className="font-semibold text-fg">{labelOf(options, bankCategory)}</strong>.{" "}
                  <button type="button" onClick={() => setCategory(bankCategory)} className="font-semibold text-accent hover:underline">
                    Voltar para a do banco
                  </button>
                </>
              ) : (
                "Categoria que veio do banco. Troque se estiver errada — os totais passam a usar a sua."
              )}
            </p>
          </section>

          <section className="flex flex-col gap-2">
            <label htmlFor="tx-tag" className="text-sm font-semibold">
              Tags
            </label>
            <div
              className="flex min-h-10 flex-wrap items-center gap-1.5 rounded-lg border border-line bg-surface-2 px-2 py-1.5 focus-within:border-accent"
              onClick={() => tagInput.current?.focus()}
            >
              {tags.map((t) => (
                <TagChip key={t} name={t} onRemove={() => setTags(tags.filter((x) => x !== t))} />
              ))}
              <input
                id="tx-tag"
                ref={tagInput}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={onTagKey}
                placeholder={tags.length ? "" : "viagem, casa, presente…"}
                className="min-w-24 flex-1 bg-transparent px-1 text-sm outline-none placeholder:text-faint"
                autoComplete="off"
              />
            </div>
            <p className="text-xs text-muted">Enter para adicionar. Use tags para juntar gastos de categorias diferentes, como uma viagem.</p>
            {filtered.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {draft && (
                  <span className="text-xs text-faint" aria-hidden="true">
                    Existentes:
                  </span>
                )}
                {filtered.slice(0, 10).map((s) => (
                  <TagChip key={s} name={s} onClick={() => addTag(s)} />
                ))}
              </div>
            )}
          </section>
          {(categoryChanged || ownerChanged || splitChanged) && (
            <label className="flex items-start gap-2 rounded-lg border border-line bg-surface-2 p-3 text-sm">
              <input type="checkbox" checked={sameDesc} onChange={(e) => setSameDesc(e.target.checked)} className="mt-0.5" />
              <span>
                Aplicar a todas com esta descrição
                <span className="block text-xs text-muted">
                  {[categoryChanged && "categoria", ownerChanged && "de quem é", splitChanged && "divisão (na mesma proporção)"]
                    .filter(Boolean)
                    .join(", ")
                    .replace(/^./, (c) => c.toUpperCase())}{" "}
                  valem para o mesmo Pix, parcela ou assinatura em todos os meses.
                </span>
              </span>
            </label>
          )}
          {error && <p className="text-sm text-neg">{error}</p>}
        </div>

        <footer className="mt-auto flex justify-end gap-2 border-t border-line px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" onClick={save} disabled={saving || Boolean(splitError) || (!dirty && !draft.trim())}>
            {saving ? "Salvando…" : "Salvar"}
          </Button>
        </footer>
      </div>
    </div>
  );
}

const labelOf = (options: CategoryOption[], value: string) => options.find((o) => o.value === value)?.label ?? value;

type Owner = "mine" | "split" | "other";
const OWNERS: { value: Owner; label: string }[] = [
  { value: "mine", label: "Minha" },
  { value: "split", label: "Dividir" },
  { value: "other", label: "De outra pessoa" },
];
interface Part {
  person: string;
  value: string; // como digitado: "200", "200,50", "1.200,50"
}

const round2 = (v: number) => Math.round(v * 100) / 100;
/** 200.5 -> "200,50" (para preencher o campo) */
const money = (v: number) => v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false });
/** "1.200,50" | "1200.50" | "200" -> número; vazio ou inválido -> 0 */
function parseMoney(s: string): number {
  let t = s.replace(/[^\d,.-]/g, "");
  if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
  const n = Number(t);
  return Number.isFinite(n) && n > 0 ? n : 0;
}
const splitKey = (parts: { person: string; amount: number }[]) =>
  parts
    .map((p) => `${p.person.trim().toLowerCase()}=${round2(p.amount).toFixed(2)}`)
    .sort()
    .join("|");
