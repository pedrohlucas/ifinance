import type { AppContext } from "../App";
import { CategoryHeatmap } from "../components/CategoryHeatmap";
import { MonthBars, MonthBarsLegend } from "../components/MonthBars";
import { PeopleTotals } from "../components/PeopleTotals";
import { TagTotals } from "../components/TagTotals";
import { Card, CardTitle, ErrorBox, Kpi, Loading } from "../components/ui";
import { api, type MonthPoint, type YearReport } from "../lib/api";
import { brl, monthName, pct, signed } from "../lib/format";
import { go, PATHS, useLoad } from "../lib/hooks";
import { describe } from "../lib/text";

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function totals(months: MonthPoint[]) {
  return months.reduce(
    (a, m) => ({ income: a.income + m.income, expenses: a.expenses + m.expenses }),
    { income: 0, expenses: 0 },
  );
}

export function Year({ ctx }: { ctx: AppContext }) {
  const { year, today, reloadKey } = ctx;
  const state = useLoad(
    () => Promise.all([api.year(year), api.year(year - 1), api.tags(String(year)), api.people(String(year))]),
    [year, reloadKey],
  );
  if (state.kind === "loading") return <Loading />;
  if (state.kind === "error") return <ErrorBox message={state.message} />;
  const [rep, prevRep, tags, people] = state.data;
  const owedPeople = people.filter((p) => p.owed > 0.005 || p.received > 0.005);

  const currentMonth = today.slice(0, 7);
  // meses que já começaram (o mês atual entra, parcial); meses futuros só têm parcelas agendadas
  const started = rep.months.filter((m) => m.month <= currentMonth && (m.income > 0 || m.expenses > 0));
  const closed = started.filter((m) => m.month < currentMonth);
  const t = totals(started);
  const notMineOut = started.reduce((s, m) => s + (m.not_mine_out ?? 0), 0);
  const net = t.income - t.expenses;
  const avg = closed.length ? totals(closed).expenses / closed.length : null;
  const savings = t.income > 0 ? net / t.income : null;
  const isCurrentYear = String(year) === today.slice(0, 4);

  // comparação com o ano anterior só quando ele tem dados suficientes, no mesmo trecho do ano
  const prevSame = prevRep.months.filter((m) => m.month.slice(5) <= (isCurrentYear ? currentMonth.slice(5) : "12"));
  const prevHas = prevSame.filter((m) => m.income > 0 || m.expenses > 0).length >= Math.max(3, started.length - 1);
  const prevT = totals(prevSame);

  if (!started.length)
    return (
      <Card>
        <p className="font-semibold">Sem movimentações em {year}.</p>
        <p className="mt-1 text-sm text-muted">Escolha outro ano no topo da página.</p>
      </Card>
    );

  const openMonth = (m: string) => {
    ctx.setMonth(m);
    go("overview");
  };

  return (
    <div className="flex flex-col gap-4">
      <Headline rep={rep} started={started} net={net} isCurrentYear={isCurrentYear} />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label={`Receita em ${year}`} value={brl(t.income)} tone="pos">
          {prevHas ? <Delta now={t.income} before={prevT.income} year={year - 1} goodWhenUp /> : `${started.length} meses com dados`}
        </Kpi>
        <Kpi label={`Gasto em ${year}`} value={brl(t.expenses)}>
          {prevHas ? <Delta now={t.expenses} before={prevT.expenses} year={year - 1} /> : "Cartão + conta, sem transferências entre suas contas"}
          {notMineOut > 0 && (
            <a href="#/transacoes?tipo=not_mine&todos=1" className="block text-warn hover:underline">
              Fora {brl(notMineOut)} de outras pessoas
            </a>
          )}
        </Kpi>
        <Kpi label="Resultado do ano" value={signed(net)} tone={net < 0 ? "neg" : "pos"}>
          {savings !== null &&
            (savings >= 0
              ? `Você guardou ${pct(savings)} do que entrou.`
              : `Saiu ${pct(-savings)} a mais do que entrou.`)}
        </Kpi>
        <Kpi label="Gasto médio por mês" value={avg !== null ? brl(avg) : "—"}>
          {avg !== null
            ? `Média de ${closed.length} ${closed.length === 1 ? "mês fechado" : "meses fechados"}${isCurrentYear ? " (sem o mês atual)" : ""}.`
            : "Ainda não há mês fechado."}
        </Kpi>
      </div>

      <Card>
        <CardTitle aside={<MonthBarsLegend />}>Mês a mês</CardTitle>
        <p className="-mt-2 mb-3 text-sm text-muted">
          Barras de cima: quanto entrou e saiu. Embaixo: o que sobrou (verde) ou faltou (vermelho) em cada mês. Clique num mês
          para ver os detalhes.
        </p>
        <MonthBars months={rep.months} currentMonth={currentMonth} onSelect={openMonth} />
      </Card>

      <Card>
        <CardTitle aside={`${rep.categories.length} categorias`}>Onde o dinheiro foi, mês a mês</CardTitle>
        <p className="-mt-2 mb-4 text-sm text-muted">
          Cada quadrado é o gasto de uma categoria num mês — quanto mais forte o azul, mais dinheiro. Clique para ver as
          transações.
        </p>
        <CategoryHeatmap year={year} categories={rep.categories} currentMonth={currentMonth} />
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardTitle aside="somando o ano">Para quem mais foi dinheiro</CardTitle>
          <Payees rep={rep} />
        </Card>
        <Card>
          <CardTitle aside={String(year)}>Gastos por tag</CardTitle>
          <TagTotals tags={tags} />
        </Card>
        {owedPeople.length > 0 && (
          <Card>
            <CardTitle aside={<a href={PATHS.people} className="text-accent hover:underline">Acerto de contas</a>}>
              Divisões em {year}
            </CardTitle>
            <PeopleTotals people={owedPeople} />
          </Card>
        )}
      </div>
    </div>
  );
}

/** Resumo em uma frase + destaques do ano: o que alguém quer saber antes de olhar gráfico. */
function Headline({ rep, started, net, isCurrentYear }: { rep: YearReport; started: MonthPoint[]; net: number; isCurrentYear: boolean }) {
  const red = started.filter((m) => m.net < 0).length;
  const priciest = [...started].sort((a, b) => b.expenses - a.expenses)[0];
  const full = started.filter((m) => !isCurrentYear || m.month < started[started.length - 1]!.month);
  const cheapest = [...(full.length ? full : started)].sort((a, b) => a.expenses - b.expenses)[0];
  const topCat = rep.categories[0];
  const grand = rep.categories.reduce((s, c) => s + c.total, 0);

  return (
    <Card className="bg-gradient-to-br from-accent-soft/70 to-surface">
      <p className="text-lg leading-snug font-semibold text-balance sm:text-xl">
        {net >= 0 ? (
          <>
            Em {rep.year} {isCurrentYear ? "até agora " : ""}sobraram <span className="num text-pos">{brl(net)}</span>.
          </>
        ) : (
          <>
            Em {rep.year} {isCurrentYear ? "até agora " : ""}você gastou <span className="num text-neg">{brl(net)}</span> a mais
            do que entrou.
          </>
        )}{" "}
        <span className="text-muted">
          {red === 0
            ? "Nenhum mês fechou no vermelho."
            : `${red} de ${started.length} meses fecharam no vermelho.`}
        </span>
      </p>
      <dl className="mt-4 grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
        {priciest && (
          <Highlight label="Mês que mais gastou" value={cap(monthName(priciest.month))} sub={brl(priciest.expenses)} />
        )}
        {cheapest && cheapest !== priciest && (
          <Highlight label="Mês que menos gastou" value={cap(monthName(cheapest.month))} sub={brl(cheapest.expenses)} />
        )}
        {topCat && grand > 0 && (
          <Highlight label="Categoria que mais pesou" value={topCat.category_label} sub={`${brl(topCat.total)} · ${pct(topCat.total / grand)} do gasto`} />
        )}
      </dl>
    </Card>
  );
}

function Highlight({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="rounded-xl border border-line bg-surface/70 px-4 py-3">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-0.5 truncate font-semibold">{value}</dd>
      <dd className="num text-xs text-muted">{sub}</dd>
    </div>
  );
}

function Delta({ now, before, year, goodWhenUp = false }: { now: number; before: number; year: number; goodWhenUp?: boolean }) {
  if (!before) return null;
  const d = (now - before) / before;
  const up = d > 0;
  const good = up === goodWhenUp;
  return (
    <span className={good ? "text-pos" : "text-neg"}>
      {up ? "▲" : "▼"} {pct(Math.abs(d))} {up ? "a mais" : "a menos"} que no mesmo período de {year}
    </span>
  );
}

function Payees({ rep }: { rep: YearReport }) {
  if (!rep.biggest.length) return <p className="text-sm text-muted">Sem gastos neste ano.</p>;
  const max = rep.biggest[0]!.total;
  return (
    <ol className="flex flex-col gap-1">
      {rep.biggest.map((p, i) => {
        const { title, detail } = describe(p.description);
        return (
          <li key={p.description} className="flex items-center gap-3 py-1.5">
            <span className="num w-5 shrink-0 text-right text-xs text-faint">{i + 1}</span>
            <div className="min-w-0 flex-1">
              <p className="flex items-baseline justify-between gap-3 text-sm">
                <span className="truncate font-medium" title={p.description}>
                  {title}
                </span>
                <span className="num shrink-0 font-semibold">{brl(p.total)}</span>
              </p>
              <p className="mt-0.5 truncate text-xs text-muted">
                {[p.count > 1 ? `${p.count}× no ano` : "1 vez", detail?.replace(/, Parcela.*$/, "").replace(/^Parcela.*$/, ""), p.category_label]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              <span className="mt-1 block h-1 overflow-hidden rounded-full bg-surface-2">
                <span className="block h-full rounded-full bg-series-1" style={{ width: `${(p.total / max) * 100}%` }} />
              </span>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
