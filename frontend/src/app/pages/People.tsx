import { useState } from "react";
import type { AppContext } from "../App";
import { Icon } from "../components/Icon";
import { Button, Card, ErrorBox, Loading } from "../components/ui";
import { api, type PersonBalance, type Transaction } from "../lib/api";
import { brl, moneyInput, parseMoney, shortDate } from "../lib/format";
import { PATHS, useLoad } from "../lib/hooks";
import { describe } from "../lib/text";

/**
 * Acerto de contas com quem divide gastos com você (ex.: parcela da reforma com mãe e irmão).
 * Saldo = parte da pessoa nos seus gastos − o que ela já pagou. Um Pix recebido ligado a um
 * pagamento deixa de contar como receita sua (era a pessoa devolvendo a parte dela).
 */
export function People({ ctx }: { ctx: AppContext }) {
  const state = useLoad(() => api.settle(), [ctx.reloadKey]);
  if (state.kind === "loading") return <Loading />;
  if (state.kind === "error") return <ErrorBox message={state.message} />;
  const { people, incoming } = state.data;

  if (!people.length)
    return (
      <Card className="py-10 text-center">
        <p className="text-lg font-semibold">Você ainda não dividiu nenhum gasto</p>
        <p className="mx-auto mt-1 max-w-md text-sm text-muted">
          Abra uma transação, escolha <strong className="text-fg">Dividir</strong> e diga quanto é de cada pessoa. O saldo com
          cada uma aparece aqui.
        </p>
        <a href={PATHS.transactions} className="mt-4 inline-block text-sm font-semibold text-accent hover:underline">
          Ir para Transações →
        </a>
      </Card>
    );

  const owedToYou = people.reduce((s, p) => s + Math.max(0, p.balance), 0);
  return (
    <div className="flex flex-col gap-5">
      <Card className="flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <p className="text-sm text-muted">No total, te devem</p>
          <p className="num text-[28px] leading-tight font-bold">{brl(owedToYou)}</p>
        </div>
        <p className="max-w-lg text-sm text-muted">
          Conta tudo o que você dividiu desde o começo dos dados, menos o que já foi pago. Quando alguém te pagar, registre
          aqui (de preferência ligando ao Pix recebido).
        </p>
      </Card>
      <div className="grid gap-5 lg:grid-cols-2">
        {people.map((p) => (
          <PersonCard key={p.person} p={p} incoming={incoming} onChange={ctx.refresh} today={ctx.today} />
        ))}
      </div>
    </div>
  );
}

function PersonCard({
  p,
  incoming,
  onChange,
  today,
}: {
  p: PersonBalance;
  incoming: Transaction[];
  onChange: () => void;
  today: string;
}) {
  const [open, setOpen] = useState(false);
  const settled = Math.abs(p.balance) < 0.01;
  const theyOwe = p.balance > 0;

  return (
    <Card>
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="grid size-10 place-items-center rounded-full bg-accent-soft text-lg font-bold text-accent" aria-hidden="true">
            {p.person.charAt(0).toUpperCase()}
          </span>
          <div>
            <p className="text-lg font-semibold">{p.person}</p>
            <p className="text-xs text-muted">
              {p.count} {p.count === 1 ? "gasto dividido" : "gastos divididos"}
            </p>
          </div>
        </div>
        <div className="text-right">
          <p className="text-xs text-muted">{settled ? "Tudo certo" : theyOwe ? `${p.person} te deve` : `Você deve a ${p.person}`}</p>
          <p className={`num text-2xl font-bold ${settled ? "text-pos" : theyOwe ? "" : "text-neg"}`}>{brl(p.balance)}</p>
        </div>
      </div>

      <dl className="mt-4 grid gap-1.5 border-t border-line pt-3 text-sm">
        <Row label={`Parte de ${p.person} nos seus gastos`} value={brl(p.owed)} />
        {p.received > 0.005 && <Row label={`Parte de ${p.person} em entradas suas`} value={`− ${brl(p.received)}`} />}
        {p.paid > 0.005 && <Row label={`${p.person} já te pagou`} value={`− ${brl(p.paid)}`} tone="pos" />}
        {p.you_paid > 0.005 && <Row label={`Você pagou a ${p.person}`} value={`+ ${brl(p.you_paid)}`} />}
      </dl>

      {open ? (
        <PaymentForm
          person={p.person}
          suggested={Math.max(0, p.balance)}
          incoming={incoming}
          today={today}
          onCancel={() => setOpen(false)}
          onSaved={() => {
            setOpen(false);
            onChange();
          }}
        />
      ) : (
        <div className="mt-4">
          <Button variant="primary" onClick={() => setOpen(true)}>
            Registrar pagamento
          </Button>
        </div>
      )}

      {p.payments.length > 0 && (
        <div className="mt-5">
          <p className="mb-1 text-xs font-semibold tracking-wide text-faint uppercase">Pagamentos</p>
          <ul className="divide-y divide-line">
            {p.payments.map((pay) => (
              <li key={pay.id} className="flex items-center gap-3 py-2 text-sm">
                <span className="num w-20 shrink-0 text-xs text-muted">{shortDate(pay.day)}</span>
                <span className="min-w-0 flex-1 truncate text-muted">
                  {pay.amount > 0 ? "te pagou" : "você pagou"}
                  {pay.description ? ` · ${describe(pay.description).title}` : ""}
                  {pay.note ? ` · ${pay.note}` : ""}
                </span>
                <span className={`num font-semibold ${pay.amount > 0 ? "text-pos" : ""}`}>{brl(pay.amount)}</span>
                <button
                  type="button"
                  aria-label="Apagar pagamento"
                  className="grid size-8 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-neg"
                  onClick={async () => {
                    if (!confirm("Apagar este pagamento? Se estava ligado a um Pix, ele volta a contar como receita sua.")) return;
                    await api.deletePayment(pay.id);
                    onChange();
                  }}
                >
                  <Icon name="trash" className="size-4" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

function Row({ label, value, tone }: { label: string; value: string; tone?: "pos" }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-muted">{label}</dt>
      <dd className={`num font-medium ${tone === "pos" ? "text-pos" : ""}`}>{value}</dd>
    </div>
  );
}

function PaymentForm({
  person,
  suggested,
  incoming,
  today,
  onCancel,
  onSaved,
}: {
  person: string;
  suggested: number;
  incoming: Transaction[];
  today: string;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [txId, setTxId] = useState("");
  const [value, setValue] = useState(suggested ? moneyInput(suggested) : "");
  const [day, setDay] = useState(today);
  const [direction, setDirection] = useState<"in" | "out">("in");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const linked = incoming.find((t) => t.id === txId);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const amount = parseMoney(value);
      await api.addPayment({
        person,
        transaction_id: txId || null,
        amount: linked ? null : direction === "in" ? amount : -amount,
        day: linked ? null : day,
      });
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  return (
    <div className="mt-4 rounded-xl border border-line bg-surface-2/50 p-4">
      <label className="flex flex-col gap-1.5">
        <span className="text-sm text-muted">Foi um Pix que caiu na sua conta?</span>
        <select value={txId} onChange={(e) => setTxId(e.target.value)} className="min-h-10 rounded-lg border border-line bg-surface px-3 text-sm">
          <option value="">Não, vou digitar o valor</option>
          {incoming.map((t) => (
            <option key={t.id} value={t.id}>
              {shortDate(t.date)} · {describe(t.description).title} · {brl(t.amount)}
            </option>
          ))}
        </select>
      </label>
      {linked ? (
        <p className="mt-2 text-xs text-muted">
          {brl(linked.amount)} de {shortDate(linked.date)}. Esse Pix deixa de contar como receita sua: era {person} devolvendo o
          que te devia.
        </p>
      ) : (
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <div className="flex overflow-hidden rounded-lg border border-line text-sm sm:col-span-3">
            {(
              [
                ["in", `${person} me pagou`],
                ["out", `Eu paguei a ${person}`],
              ] as const
            ).map(([v, label]) => (
              <button
                key={v}
                type="button"
                aria-pressed={direction === v}
                onClick={() => setDirection(v)}
                className={`min-h-10 flex-1 px-3 ${direction === v ? "bg-accent-soft font-semibold text-accent" : "text-muted hover:bg-surface-2"}`}
              >
                {label}
              </button>
            ))}
          </div>
          <label className="flex flex-col gap-1.5 sm:col-span-2">
            <span className="text-sm text-muted">Valor</span>
            <div className="flex items-center rounded-lg border border-line bg-surface focus-within:border-accent">
              <span className="pl-3 text-muted">R$</span>
              <input
                inputMode="decimal"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                className="num min-h-10 w-full bg-transparent px-2 outline-none"
              />
            </div>
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-sm text-muted">Data</span>
            <input type="date" value={day} max={today} onChange={(e) => setDay(e.target.value)} className="min-h-10 rounded-lg border border-line bg-surface px-3 text-sm" />
          </label>
        </div>
      )}
      {error && <p className="mt-2 text-sm text-neg" role="alert">{error}</p>}
      <div className="mt-4 flex gap-2">
        <Button variant="primary" onClick={save} disabled={busy || (!linked && parseMoney(value) <= 0)}>
          Salvar pagamento
        </Button>
        <Button onClick={onCancel}>Cancelar</Button>
      </div>
    </div>
  );
}
