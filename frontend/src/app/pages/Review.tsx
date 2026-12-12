import { useEffect, useState, type ReactNode } from "react";
import type { AppContext } from "../App";
import { Icon } from "../components/Icon";
import { TransactionRow } from "../components/TransactionRow";
import { TxEditor } from "../components/TxEditor";
import { Badge, Card, CardTitle, ErrorBox, Loading } from "../components/ui";
import { api, type Rule, type RulePreview, type Transaction } from "../lib/api";
import { brl, longDay, monthName, shortDate } from "../lib/format";
import { useCategoryOptions } from "../lib/options";
import { useDebounced, useLoad } from "../lib/hooks";
import { describe } from "../lib/text";

/**
 * Caixa de revisão: uma transação por vez, com três decisões rápidas (é minha, não é minha, dividir).
 * "Sempre que for…" transforma a decisão numa regra para esse nome (vale para o passado e para o que
 * chegar nas próximas sincronizações). Atalhos: M, N, D e → (pular).
 */
export function Review({ ctx }: { ctx: AppContext }) {
  const { reloadKey, today } = ctx;
  const state = useLoad(() => Promise.all([api.review(30), api.rules()]), [reloadKey]);
  const [done, setDone] = useState<Set<string>>(new Set()); // já decididas (some antes da recarga)
  const [skipped, setSkipped] = useState<string[]>([]);
  const [editing, setEditing] = useState<Transaction | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => setDone(new Set()), [reloadKey]);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(id);
  }, [toast]);

  if (state.kind === "loading") return <Loading />;
  if (state.kind === "error") return <ErrorBox message={state.message} />;
  const [queue, rules] = state.data;

  const open = queue.results.filter((t) => !done.has(t.id));
  // puladas vão para o fim da fila
  const ordered = [...open.filter((t) => !skipped.includes(t.id)), ...open.filter((t) => skipped.includes(t.id))];
  const current = ordered[0];
  const left = Math.max(0, queue.total - done.size);

  const finish = (ids: string[], message: string) => {
    setDone((d) => new Set([...d, ...ids]));
    setToast(message);
    ctx.refresh();
  };

  const thisMonth = `${today.slice(0, 7)}-01`;
  const markOld = async () => {
    const label = monthName(today.slice(0, 7));
    if (!confirm(`Marcar como conferidas todas as transações de antes de ${label}? Elas continuam como estão; só saem desta fila.`))
      return;
    const r = await api.markReviewed({ before: thisMonth });
    finish([], `${r.updated} transações marcadas como conferidas.`);
  };

  return (
    <div className="flex flex-col gap-5">
      <Card className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="mr-auto">
          <p className="text-sm text-muted">Faltam conferir</p>
          <p className="num text-[28px] leading-tight font-bold">{left}</p>
          {queue.oldest && left > 0 && <p className="text-xs text-faint">a mais antiga é de {shortDate(queue.oldest)}</p>}
        </div>
        <p className="max-w-md text-sm text-muted">
          Diga de quem é cada gasto e se a categoria está certa. Use <strong className="text-fg">Sempre que for…</strong> para
          ensinar o app: a decisão vira uma regra e vale também para as próximas.
        </p>
        {queue.oldest && queue.oldest < thisMonth && (
          <button type="button" onClick={markOld} className="text-sm font-medium text-accent hover:underline">
            Já conferi tudo antes de {monthName(today.slice(0, 7))}
          </button>
        )}
      </Card>

      {current ? (
        <ReviewCard
          key={current.id}
          tx={current}
          onDone={finish}
          onSplit={() => setEditing(current)}
          onSkip={() => setSkipped((s) => [...s.filter((x) => x !== current.id), current.id])}
        />
      ) : (
        <Card className="py-10 text-center">
          <span className="mx-auto mb-3 grid size-12 place-items-center rounded-full bg-pos/15 text-pos">
            <Icon name="check" className="size-6" />
          </span>
          <p className="text-lg font-semibold">{left ? "Carregando as próximas…" : "Tudo conferido"}</p>
          {!left && <p className="mt-1 text-sm text-muted">Quando chegarem transações novas, elas aparecem aqui.</p>}
        </Card>
      )}

      {ordered.length > 1 && (
        <Card>
          <CardTitle aside={`${ordered.length - 1} carregadas`}>Na fila</CardTitle>
          <ul className="-mx-2 divide-y divide-line">
            {ordered.slice(1, 8).map((t) => (
              <TransactionRow key={t.id} t={t} today={today} compact onOpen={setEditing} />
            ))}
          </ul>
        </Card>
      )}

      <RulesCard rules={rules} onChange={ctx.refresh} />

      {editing && (
        <TxEditor
          tx={editing}
          onClose={() => setEditing(null)}
          onSaved={() => finish([editing.id], "Salvo.")}
        />
      )}
      {toast && (
        <div role="status" className="fixed inset-x-0 bottom-20 z-30 mx-auto w-fit rounded-full bg-fg px-4 py-2 text-sm font-medium text-bg shadow-lg md:bottom-6">
          {toast}
        </div>
      )}
    </div>
  );
}

function ReviewCard({
  tx,
  onDone,
  onSplit,
  onSkip,
}: {
  tx: Transaction;
  onDone: (ids: string[], message: string) => void;
  onSplit: () => void;
  onSkip: () => void;
}) {
  const { title, detail } = describe(tx.description);
  const options = useCategoryOptions();
  const [category, setCategory] = useState(tx.category);
  const [always, setAlways] = useState(false);
  const [preview, setPreview] = useState<RulePreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isIn = tx.type === "CREDIT";
  const wasNotMine = tx.kind === "not_mine";

  useEffect(() => {
    api.rulePreview(title).then(setPreview).catch(() => setPreview(null));
  }, [title]);

  async function decide(owner: "mine" | "not_mine") {
    setBusy(true);
    setError(null);
    const changedCat = category !== tx.category ? category : null;
    try {
      if (always) {
        const rule = await api.createRule({ label: title, category: category, owner });
        onDone([tx.id], `Regra criada: ${rule.matches} transações de “${title}” resolvidas.`);
        return;
      }
      if (changedCat || (owner === "not_mine") !== wasNotMine) {
        await api.editTransaction(tx.id, {
          category: changedCat,
          reset_category: false,
          same_description: false,
          not_mine: owner === "not_mine" ? true : wasNotMine ? false : null,
        });
      }
      await api.markReviewed({ ids: [tx.id] });
      onDone([tx.id], owner === "mine" ? "Conferida: é sua." : "Marcada como de outra pessoa.");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  // atalhos de teclado (fora de campos de texto)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (busy || e.ctrlKey || e.metaKey || e.altKey || ["INPUT", "SELECT", "TEXTAREA"].includes(el.tagName)) return;
      const k = e.key.toLowerCase();
      if (k === "m") void decide("mine");
      else if (k === "n") void decide("not_mine");
      else if (k === "d") onSplit();
      else if (k === "arrowright" || k === "s") onSkip();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const opts = options.some((o) => o.value === category) ? options : [{ value: category, label: tx.category_label }, ...options];
  const others = preview ? preview.count - 1 : 0;

  return (
    <Card className="border-accent/40">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs text-faint">
            {longDay(tx.date)} · {tx.account}
          </p>
          <p className="mt-1 truncate text-xl font-bold">{title}</p>
          <p className="mt-0.5 flex flex-wrap items-center gap-2 text-sm text-muted">
            {detail}
            {wasNotMine && <Badge tone="warn">Hoje: de outra pessoa</Badge>}
            {(tx.splits ?? []).length > 0 && <Badge tone="accent">Dividida</Badge>}
          </p>
        </div>
        <p className={`num text-[28px] leading-tight font-bold ${isIn ? "text-pos" : ""}`}>
          {isIn ? "+" : "−"}
          {brl(tx.amount)}
        </p>
      </div>

      <div className="mt-5 grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <label className="flex flex-col gap-1.5">
          <span className="text-sm text-muted">Categoria</span>
          <select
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
        </label>
        <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-line p-3 hover:bg-surface-2 has-[:checked]:border-accent has-[:checked]:bg-accent-soft">
          <input type="checkbox" checked={always} onChange={(e) => setAlways(e.target.checked)} className="mt-0.5 size-4 accent-[var(--accent)]" />
          <span className="text-sm">
            <span className="font-medium">Sempre que for “{title}”</span>
            <span className="block text-xs text-muted">
              {others > 0
                ? `Vira uma regra: vale para esta e mais ${others} ${others === 1 ? "transação" : "transações"}, e para as próximas.`
                : "Vira uma regra: vale também para as próximas com esse nome."}
            </span>
          </span>
        </label>
      </div>

      {error && <p className="mt-3 text-sm text-neg" role="alert">{error}</p>}

      <div className="mt-5 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
        <ActionButton primary disabled={busy} onClick={() => decide("mine")} hint="M">
          <Icon name="check" className="size-4" /> É minha
        </ActionButton>
        <ActionButton disabled={busy} onClick={() => decide("not_mine")} hint="N">
          Não é minha
        </ActionButton>
        <ActionButton disabled={busy || always} onClick={onSplit} hint="D">
          Dividir…
        </ActionButton>
        <ActionButton disabled={busy} onClick={onSkip} hint="→">
          Pular
        </ActionButton>
      </div>
    </Card>
  );
}

function ActionButton({
  children,
  onClick,
  primary,
  disabled,
  hint,
}: {
  children: ReactNode;
  onClick: () => void;
  primary?: boolean;
  disabled?: boolean;
  hint: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border px-4 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${
        primary ? "border-accent bg-accent text-white hover:brightness-110" : "border-line hover:bg-surface-2"
      }`}
    >
      {children}
      <kbd className={`hidden rounded border px-1 font-mono text-[10px] sm:inline ${primary ? "border-white/40 text-white/80" : "border-line text-faint"}`}>
        {hint}
      </kbd>
    </button>
  );
}

/** Lista das regras e formulário para criar uma, com prévia de quantas transações ela pega. */
function RulesCard({ rules, onChange }: { rules: Rule[]; onChange: () => void }) {
  const options = useCategoryOptions();
  const [text, setText] = useState("");
  const [category, setCategory] = useState("");
  const [owner, setOwner] = useState<"" | "mine" | "not_mine">("");
  const [preview, setPreview] = useState<RulePreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const q = useDebounced(text.trim(), 300);

  useEffect(() => {
    if (q.length < 3) return setPreview(null);
    let alive = true;
    api.rulePreview(q).then((p) => alive && setPreview(p)).catch(() => {});
    return () => {
      alive = false;
    };
  }, [q]);

  async function create() {
    setBusy(true);
    setError(null);
    try {
      await api.createRule({ label: text.trim(), category: category || null, owner: owner || null });
      setText("");
      setCategory("");
      setOwner("");
      onChange();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove(r: Rule) {
    if (!confirm(`Apagar a regra “${r.label}”? As ${r.matches} transações voltam para a categoria do banco.`)) return;
    await api.deleteRule(r.id);
    onChange();
  }

  const canCreate = text.trim().length >= 3 && (category || owner) && !busy;

  return (
    <Card>
      <CardTitle aside={`${rules.length} ${rules.length === 1 ? "regra" : "regras"}`}>Regras automáticas</CardTitle>
      {rules.length > 0 && (
        <ul className="mb-5 divide-y divide-line">
          {rules.map((r) => (
            <li key={r.id} className="flex items-center gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">Quando tiver “{r.label}”</p>
                <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                  {r.category_label && <span>categoria {r.category_label}</span>}
                  {r.owner === "mine" && <Badge>é minha</Badge>}
                  {r.owner === "not_mine" && <Badge tone="warn">não é minha</Badge>}
                  <span>· {r.matches} {r.matches === 1 ? "transação" : "transações"}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => remove(r)}
                aria-label={`Apagar regra ${r.label}`}
                className="grid size-9 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-neg"
              >
                <Icon name="trash" className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="grid gap-3 lg:grid-cols-[1.3fr_1fr_auto_auto] lg:items-end">
        <label className="flex flex-col gap-1.5">
          <span className="text-sm text-muted">Quando o nome tiver</span>
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="ex.: Diego, Cruzeiro do Sul, Netflix"
            className="min-h-10 rounded-lg border border-line bg-surface-2 px-3 text-sm"
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-sm text-muted">Categoria</span>
          <select value={category} onChange={(e) => setCategory(e.target.value)} className="min-h-10 rounded-lg border border-line bg-surface-2 px-3 text-sm">
            <option value="">Não mudar</option>
            {options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1.5 text-sm text-muted">De quem é</legend>
          <div className="flex overflow-hidden rounded-lg border border-line text-sm">
            {(
              [
                ["", "Não mudar"],
                ["mine", "Minha"],
                ["not_mine", "De outra pessoa"],
              ] as const
            ).map(([v, label]) => (
              <button
                key={v}
                type="button"
                aria-pressed={owner === v}
                onClick={() => setOwner(v)}
                className={`min-h-10 px-3 whitespace-nowrap ${owner === v ? "bg-accent-soft font-semibold text-accent" : "text-muted hover:bg-surface-2"}`}
              >
                {label}
              </button>
            ))}
          </div>
        </fieldset>
        <button
          type="button"
          onClick={create}
          disabled={!canCreate}
          className="min-h-10 rounded-lg bg-accent px-4 text-sm font-semibold text-white hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Criar regra
        </button>
      </div>
      <p className="mt-2 min-h-5 text-xs text-muted" aria-live="polite">
        {preview && q.length >= 3
          ? preview.count
            ? `Pega ${preview.count} ${preview.count === 1 ? "transação" : "transações"}: ${preview.names
                .slice(0, 3)
                .map((n) => describe(n.name).title)
                .join(", ")}${preview.names.length > 3 ? "…" : ""}. Vale também para as que você já editou.`
            : "Nenhuma transação com esse nome ainda; vale para as próximas."
          : "Escreva parte do nome como aparece no extrato. Maiúsculas e acentos não importam."}
      </p>
      {error && <p className="mt-1 text-sm text-neg" role="alert">{error}</p>}
    </Card>
  );
}
