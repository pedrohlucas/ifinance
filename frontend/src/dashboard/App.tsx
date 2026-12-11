import { useMemo, useState } from "react";
import { api } from "../api";
import { BalanceCards } from "./components/BalanceCards";
import { CashflowChart } from "./components/CashflowChart";
import { RecentTransactions } from "./components/RecentTransactions";
import { splitMonth, type MonthSplit } from "./period";
import { brl, monthName, monthTitle, signedBrl } from "./text";
import { useDashboard } from "./useDashboard";

function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function App() {
  const today = useMemo(localToday, []);
  const [month, setMonthState] = useState(() => {
    const fromUrl = new URLSearchParams(location.search).get("month");
    return fromUrl && /^\d{4}-\d{2}$/.test(fromUrl) ? fromUrl : today.slice(0, 7);
  });
  function setMonth(m: string) {
    setMonthState(m);
    const url = new URL(location.href);
    if (m === today.slice(0, 7)) url.searchParams.delete("month");
    else url.searchParams.set("month", m);
    history.replaceState(null, "", url);
  }
  const { state, reload } = useDashboard(month, today);
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState<{ text: string; error: boolean } | null>(null);

  async function sync() {
    setSyncing(true);
    setSyncMsg(null);
    try {
      const { results } = await api.sync();
      const failed = results.find((r) => r.error);
      setSyncMsg(
        failed
          ? {
              text: `Não foi possível sincronizar ${failed.connector ?? "uma conexão"}. Reconecte o banco em Conexões e tente de novo. (${failed.error})`,
              error: true,
            }
          : { text: "Sincronizado agora.", error: false },
      );
      reload();
    } catch (e) {
      setSyncMsg({ text: e instanceof Error ? e.message : String(e), error: true });
    } finally {
      setSyncing(false);
    }
  }

  const split = state.kind === "ready" ? splitMonth(month, state.data.cashflow.days, today) : null;

  const months =
    state.kind === "ready"
      ? [...new Set([today.slice(0, 7), ...state.data.status.months.filter((m) => m <= today.slice(0, 7))])].sort().reverse()
      : [month];

  return (
    <div className="mx-auto max-w-6xl px-4 pt-6 pb-16 sm:px-8">
      <a
        href="#conteudo"
        className="sr-only rounded-md bg-ink px-4 py-2 font-semibold text-paper focus:not-sr-only focus:absolute focus:top-2 focus:left-2"
      >
        Pular para o conteúdo
      </a>
      <header className="flex flex-wrap items-center gap-x-6 gap-y-3 border-b-[1.5px] border-ink pb-4">
        <h1 className="mr-auto">
          <a href="/dashboard" translate="no" className="stretch-wide text-2xl font-extrabold tracking-tight hover:text-cobalt">
            iFinance
          </a>
        </h1>
        <label className="flex items-center gap-2 text-sm">
          <span className="text-graphite">Mês</span>
          <select
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="rounded-md border-[1.5px] border-ink bg-paper px-3 py-2 font-medium text-ink hover:bg-ink/5"
          >
            {months.map((m) => (
              <option key={m} value={m}>
                {monthTitle(m)}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          onClick={sync}
          disabled={syncing}
          className="rounded-md border-[1.5px] border-ink bg-ink px-4 py-2 text-sm font-semibold text-paper hover:bg-paper hover:text-ink disabled:cursor-progress disabled:opacity-60"
        >
          {syncing ? "Sincronizando…" : "Sincronizar"}
        </button>
      </header>

      <main id="conteudo" tabIndex={-1} className="grid min-w-0 grid-cols-[minmax(0,1fr)] outline-none">
      <p role="status" className={`min-h-6 pt-2 text-sm ${syncMsg?.error ? "text-alert" : "text-graphite"}`}>
        {syncMsg?.text}
      </p>

      {state.kind === "loading" && <p className="mt-10 text-graphite">Carregando suas contas…</p>}

      {state.kind === "error" && (
        <div className="mt-10 max-w-xl">
          <p className="font-semibold">Não foi possível carregar o painel.</p>
          <p className="mt-1 text-graphite">{state.message}</p>
          <button type="button" onClick={reload} className="mt-4 rounded-md border-[1.5px] border-ink px-4 py-2 font-semibold hover:bg-ink hover:text-paper">
            Tentar de novo
          </button>
        </div>
      )}

      {state.kind === "ready" && state.data.status.items.length === 0 && (
        <div className="mt-10 max-w-xl">
          <p className="text-xl font-bold">Nenhuma conta conectada</p>
          <p className="mt-2 text-graphite">Conecte um banco para ver seu saldo, o que entrou e o que saiu em cada dia do mês.</p>
          <a href="/#connections" className="mt-5 inline-block rounded-md border-[1.5px] border-ink bg-ink px-4 py-2 font-semibold text-paper hover:bg-paper hover:text-ink">
            Conectar banco
          </a>
        </div>
      )}

      {state.kind === "ready" && split && state.data.status.items.length > 0 && (
        <div className="mt-2 grid min-w-0 grid-cols-[minmax(0,1fr)] gap-12">
          <BalanceCards overview={state.data.overview} split={split} />

          <section aria-labelledby="flow-title">
            <h2 id="flow-title" className="text-xl font-bold text-balance">
              Fluxo de caixa de {monthName(month)}
            </h2>
            <FlowSentence split={split} month={month} />
            <div className="mt-6">
              <CashflowChart month={month} days={state.data.cashflow.days} today={today} split={split} />
            </div>
          </section>

          <RecentTransactions transactions={state.data.recent} month={month} />
        </div>
      )}
      </main>
    </div>
  );
}

function Money({ value }: { value: number }) {
  return <span className={`font-semibold ${value < 0 ? "text-alert" : "text-ink"}`}>{signedBrl(value)}</span>;
}

function FlowSentence({ split, month }: { split: MonthSplit; month: string }) {
  const { soFar, scheduled, isCurrentMonth, monthNet } = split;
  const net = soFar.net;
  const when = isCurrentMonth ? "Até hoje" : `Em ${monthName(month)}`;
  const flow =
    Math.abs(net) < 0.005 ? (
      <>entrou exatamente o que saiu</>
    ) : net < 0 ? (
      <>
        saiu <span className="font-semibold text-alert">{brl(net)}</span> a mais do que entrou
      </>
    ) : (
      <>
        entrou <span className="font-semibold text-cobalt">{brl(net)}</span> a mais do que saiu
      </>
    );
  const hasScheduled = scheduled.income > 0 || scheduled.expenses > 0;
  return (
    <p className="mt-1 max-w-[70ch] text-pretty text-graphite">
      {when}, {flow}.
      {hasScheduled && (
        <>
          {" "}Com as parcelas já agendadas, o mês fecha em <Money value={monthNet} />.
        </>
      )}
    </p>
  );
}
