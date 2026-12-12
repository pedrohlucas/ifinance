import { useState } from "react";
import type { AppContext } from "../App";
import { Badge, Button, Card, CardTitle, ErrorBox, Kpi, Loading } from "../components/ui";
import { api, type BudgetItem, type ReserveGoal } from "../lib/api";
import { brl, monthName, monthShort, monthTitle, moneyInput, parseMoney, pct, shiftMonth, shortDate, signed } from "../lib/format";
import { go, useLoad } from "../lib/hooks";
import { describe } from "../lib/text";
import { Simulate } from "./Simulate";

const TABS = [
  { id: "orcamento", label: "Orçamento" },
  { id: "reserva", label: "Reserva" },
  { id: "assinaturas", label: "Assinaturas" },
  { id: "compra", label: "Simular compra" },
] as const;
type Tab = (typeof TABS)[number]["id"];

export function Plan({ ctx, params }: { ctx: AppContext; params: URLSearchParams }) {
  const raw = params.get("aba");
  const tab: Tab = TABS.some((t) => t.id === raw) ? (raw as Tab) : "orcamento";
  return (
    <div className="flex flex-col gap-5">
      <div role="tablist" aria-label="Planejar" className="flex gap-1 overflow-x-auto rounded-xl border border-line bg-surface p-1">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            type="button"
            aria-selected={tab === t.id}
            onClick={() => go("plan", { aba: t.id })}
            className={`min-h-9 flex-1 rounded-lg px-3 text-sm font-medium whitespace-nowrap ${
              tab === t.id ? "bg-accent-soft font-semibold text-accent" : "text-muted hover:text-fg"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === "orcamento" ? (
        <BudgetTab ctx={ctx} />
      ) : tab === "reserva" ? (
        <ReserveTab ctx={ctx} />
      ) : tab === "assinaturas" ? (
        <SubscriptionsTab ctx={ctx} />
      ) : (
        <Simulate ctx={ctx} />
      )}
    </div>
  );
}

// --- orçamento ---------------------------------------------------------------

function BudgetTab({ ctx }: { ctx: AppContext }) {
  const month = ctx.today.slice(0, 7);
  const state = useLoad(() => api.budgets(month), [month, ctx.reloadKey]);
  const [showAll, setShowAll] = useState(false);
  if (state.kind === "loading") return <Loading />;
  if (state.kind === "error") return <ErrorBox message={state.message} />;
  const b = state.data;
  const day = Number(ctx.today.slice(8, 10));
  const daysInMonth = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate();
  const pace = day / daysInMonth;
  const withBudget = b.items.filter((i) => i.amount);
  const without = b.items.filter((i) => !i.amount);
  const over = withBudget.filter((i) => i.spent > (i.amount ?? 0));

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-3">
        <Kpi label={`Gasto em ${monthName(month)}`} value={brl(b.total_spent)}>
          {withBudget.length ? `de ${brl(b.total_budget)} orçados (${pct(b.total_budget ? b.total_spent / b.total_budget : 0)})` : "Defina tetos abaixo"}
        </Kpi>
        <Kpi label="Mês andado" value={pct(pace)}>
          Dia {day} de {daysInMonth}. Gastar no ritmo do mês é ficar perto desse número.
        </Kpi>
        <Kpi label="Categorias estouradas" value={String(over.length)} tone={over.length ? "neg" : "pos"}>
          {over.length ? over.map((i) => i.category_label).join(", ") : withBudget.length ? "Nenhuma até agora" : "—"}
        </Kpi>
      </div>

      <Card>
        <CardTitle aside="parcelas do cartão do mês entram">Com teto</CardTitle>
        {withBudget.length ? (
          <ul className="flex flex-col gap-4">
            {withBudget.map((i) => (
              <BudgetRow key={i.category} item={i} pace={pace} onSaved={ctx.refresh} />
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">
            Nenhum teto ainda. Comece pelas categorias que mais pesam: em cada uma abaixo aparece a sua média dos últimos 3 meses
            como sugestão.
          </p>
        )}
      </Card>

      <Card>
        <CardTitle aside="média dos 3 meses anteriores">Sem teto</CardTitle>
        <ul className="divide-y divide-line">
          {(showAll ? without : without.slice(0, 8)).map((i) => (
            <BudgetRow key={i.category} item={i} pace={pace} onSaved={ctx.refresh} />
          ))}
        </ul>
        {without.length > 8 && (
          <button type="button" onClick={() => setShowAll((v) => !v)} className="mt-2 text-sm font-medium text-accent hover:underline">
            {showAll ? "Mostrar menos" : `Ver todas as ${without.length}`}
          </button>
        )}
      </Card>
    </>
  );
}

function BudgetRow({ item, pace, onSaved }: { item: BudgetItem; pace: number; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(() => moneyInput(item.amount ?? Math.max(10, Math.ceil(item.avg / 10) * 10)));
  const [busy, setBusy] = useState(false);

  async function save(amount: number | null) {
    setBusy(true);
    try {
      await api.setBudget(item.category, amount);
      setEditing(false);
      onSaved();
    } finally {
      setBusy(false);
    }
  }

  const editor = (
    <form
      className="flex items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        void save(parseMoney(value) || null);
      }}
    >
      <div className="flex items-center rounded-lg border border-line bg-surface-2 focus-within:border-accent">
        <span className="pl-2 text-sm text-muted">R$</span>
        <input
          autoFocus
          inputMode="decimal"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-label={`Teto mensal de ${item.category_label}`}
          className="num min-h-9 w-24 bg-transparent px-2 text-sm outline-none"
        />
      </div>
      <Button type="submit" variant="primary" disabled={busy}>
        Salvar
      </Button>
      {item.amount ? (
        <Button variant="danger" disabled={busy} onClick={() => save(null)}>
          Tirar
        </Button>
      ) : (
        <Button onClick={() => setEditing(false)}>Cancelar</Button>
      )}
    </form>
  );

  if (!item.amount)
    return (
      <li className="flex flex-wrap items-center gap-3 py-2.5">
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{item.category_label}</p>
          <p className="num text-xs text-muted">
            média {brl(item.avg)}/mês · este mês {brl(item.spent)}
          </p>
        </div>
        {editing ? editor : <Button onClick={() => setEditing(true)}>Definir teto</Button>}
      </li>
    );

  const ratio = item.spent / item.amount;
  const status = ratio > 1 ? "over" : ratio >= 0.8 ? "near" : ratio > pace + 0.15 ? "fast" : "ok";
  const color = status === "over" ? "var(--neg)" : status === "near" ? "var(--warn)" : "var(--series-1)";
  return (
    <li>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="flex items-center gap-2 font-medium">
          {item.category_label}
          {status === "over" && <Badge tone="warn">Estourou {brl(item.spent - item.amount)}</Badge>}
          {status === "near" && <Badge tone="warn">{pct(ratio)} usado</Badge>}
          {status === "fast" && <Badge>Acima do ritmo</Badge>}
        </p>
        {editing ? (
          editor
        ) : (
          <button type="button" onClick={() => setEditing(true)} className="num text-sm hover:underline" title="Mudar o teto">
            <strong className="font-semibold">{brl(item.spent)}</strong> <span className="text-muted">de {brl(item.amount)}</span>
          </button>
        )}
      </div>
      <div className="relative mt-2 h-2.5 rounded-full bg-surface-2">
        <span
          className="absolute inset-y-0 left-0 rounded-full"
          style={{ width: `${Math.min(100, ratio * 100)}%`, background: color }}
        />
        {/* onde deveria estar no ritmo do mês */}
        <span
          className="absolute -top-1 -bottom-1 w-0.5 rounded bg-fg/60"
          style={{ left: `${pace * 100}%` }}
          title={`Ritmo do mês: ${pct(pace)}`}
          aria-hidden="true"
        />
      </div>
      <p className="num mt-1 text-xs text-muted">
        {item.spent <= item.amount ? `Sobram ${brl(item.amount - item.spent)}` : `Passou ${brl(item.spent - item.amount)}`} · média{" "}
        {brl(item.avg)}/mês
      </p>
    </li>
  );
}

// --- reserva de emergência ---------------------------------------------------

function ReserveTab({ ctx }: { ctx: AppContext }) {
  const state = useLoad(() => api.reserve(), [ctx.reloadKey]);
  if (state.kind === "loading") return <Loading />;
  if (state.kind === "error") return <ErrorBox message={state.message} />;
  return <Reserve goal={state.data} today={ctx.today} onSaved={ctx.refresh} />;
}

function Reserve({ goal, today, onSaved }: { goal: ReserveGoal; today: string; onSaved: () => void }) {
  const [months, setMonths] = useState(goal.target_months);
  const [deadline, setDeadline] = useState(goal.deadline);
  const [busy, setBusy] = useState(false);
  const dirty = months !== goal.target_months || deadline !== goal.deadline;
  const progress = goal.target ? Math.min(1, goal.saved / goal.target) : 0;
  const current = today.slice(0, 7);
  const deadlines = Array.from({ length: 36 }, (_, i) => shiftMonth(current, i + 1));
  const gap = goal.per_month - goal.monthly_left; // quanto falta abrir no orçamento por mês

  async function save() {
    setBusy(true);
    try {
      await api.setReserve(months, deadline);
      onSaved();
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Card>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-sm text-muted">Reserva de emergência</p>
            <p className="num text-[28px] leading-tight font-bold">
              {brl(goal.saved)} <span className="text-base font-medium text-muted">de {brl(goal.target)}</span>
            </p>
            <p className="text-sm text-muted">
              Cobre {(goal.covered_months ?? 0).toLocaleString("pt-BR")} de {goal.target_months.toLocaleString("pt-BR")} meses de gastos
            </p>
          </div>
          <div className="text-right">
            <p className="text-sm text-muted">Para chegar até {monthTitle(goal.deadline)}</p>
            <p className="num text-[28px] leading-tight font-bold text-accent">{brl(goal.per_month)}/mês</p>
            <p className="text-sm text-muted">
              faltam {brl(goal.missing)} em {goal.months_left} {goal.months_left === 1 ? "mês" : "meses"}
            </p>
          </div>
        </div>
        <div className="mt-4 h-3 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100}>
          <span className="block h-full rounded-full bg-pos" style={{ width: `${progress * 100}%` }} />
        </div>
      </Card>

      {goal.missing > 0 &&
        (gap > 0 ? (
          <div className="rounded-2xl border border-warn/40 bg-warn/10 px-4 py-3 text-sm" role="status">
            <p className="font-semibold text-warn">Hoje essa meta não cabe no mês</p>
            <p className="mt-1 text-muted">
              Na média de {goal.base_months.map(monthShort).join(", ")} sobraram <strong className="text-fg">{signed(goal.monthly_left)}</strong> por
              mês. Para guardar {brl(goal.per_month)}, falta abrir <strong className="text-fg">{brl(gap)}</strong> por mês: cortar gastos (use a
              aba Orçamento), aumentar a renda ou alongar o prazo.
            </p>
          </div>
        ) : (
          <div className="rounded-2xl border border-pos/40 bg-pos/10 px-4 py-3 text-sm" role="status">
            <p className="font-semibold text-pos">Cabe no seu mês</p>
            <p className="mt-1 text-muted">
              Na média sobram {brl(goal.monthly_left)} por mês; guardando {brl(goal.per_month)} ainda ficam {brl(goal.monthly_left - goal.per_month)}.
            </p>
          </div>
        ))}

      <Card>
        <CardTitle>Sua meta</CardTitle>
        <div className="grid gap-4 sm:grid-cols-2">
          <fieldset>
            <legend className="mb-1.5 text-sm text-muted">Quantos meses de gastos guardar</legend>
            <div className="flex flex-wrap gap-1.5">
              {[3, 6, 12].map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-pressed={months === n}
                  onClick={() => setMonths(n)}
                  className={`min-h-10 rounded-lg border px-4 text-sm font-semibold ${
                    months === n ? "border-accent bg-accent-soft text-accent" : "border-line text-muted hover:text-fg"
                  }`}
                >
                  {n} meses
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-xs text-faint">O comum é 3 a 6 meses. Quem tem renda variável costuma ir para 6 ou mais.</p>
          </fieldset>
          <label className="flex flex-col gap-1.5">
            <span className="text-sm text-muted">Até quando</span>
            <select value={deadline} onChange={(e) => setDeadline(e.target.value)} className="min-h-10 rounded-lg border border-line bg-surface-2 px-3 text-sm">
              {!deadlines.includes(deadline) && <option value={deadline}>{monthTitle(deadline)}</option>}
              {deadlines.map((m) => (
                <option key={m} value={m}>
                  {monthTitle(m)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="mt-4 flex items-center gap-3">
          <Button variant="primary" onClick={save} disabled={!dirty || busy}>
            Salvar meta
          </Button>
          <p className="text-xs text-faint">
            Gasto mensal considerado: {brl(goal.monthly_expenses)} (média de {goal.base_months.map(monthShort).join(", ")}). Guardado =
            seus investimentos hoje.
          </p>
        </div>
      </Card>
    </>
  );
}

// --- assinaturas ---------------------------------------------------------------

function SubscriptionsTab({ ctx }: { ctx: AppContext }) {
  const state = useLoad(() => api.subscriptions(), [ctx.reloadKey]);
  if (state.kind === "loading") return <Loading />;
  if (state.kind === "error") return <ErrorBox message={state.message} />;
  const s = state.data;
  const active = s.items.filter((i) => i.active);
  const stopped = s.items.filter((i) => !i.active);

  const row = (i: (typeof s.items)[number]) => (
    <li key={i.payee} className="flex items-center gap-3 py-2.5">
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{describe(i.name).title}</p>
        <p className="text-xs text-muted">
          {i.category_label} · em {i.months} dos últimos 6 meses · última {shortDate(i.last_date)}
        </p>
      </div>
      <div className="text-right">
        <p className="num font-semibold">{brl(i.monthly)}/mês</p>
        <p className="num text-xs text-faint">{brl(i.yearly)}/ano</p>
      </div>
    </li>
  );

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <Kpi label="Assinaturas e contas fixas" value={`${brl(s.monthly_total)}/mês`}>
          {active.length} cobranças ativas · {brl(s.yearly_total)} por ano
        </Kpi>
        <Card className="text-sm text-muted">
          <p>
            Cobranças que se repetem todo mês com valor parecido (streaming, apps, academia, faculdade…). Pix e transferências ficam
            de fora, porque costumam ser pessoas.
          </p>
          <p className="mt-2">Vale perguntar de cada uma: eu ainda uso? Cancelar uma de R$ 30 economiza R$ 360 por ano.</p>
        </Card>
      </div>
      <Card>
        <CardTitle aside={`${active.length}`}>Cobrando agora</CardTitle>
        {active.length ? <ul className="divide-y divide-line">{active.map(row)}</ul> : <p className="text-sm text-muted">Nenhuma cobrança recorrente encontrada.</p>}
      </Card>
      {stopped.length > 0 && (
        <Card>
          <CardTitle aside="sem cobrança há mais de 40 dias">Pararam de cobrar?</CardTitle>
          <ul className="divide-y divide-line opacity-80">{stopped.map(row)}</ul>
        </Card>
      )}
    </>
  );
}
