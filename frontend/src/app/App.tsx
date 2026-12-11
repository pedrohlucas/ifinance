import { useEffect, useMemo, useState } from "react";
import { Icon, type IconName } from "./components/Icon";
import { api, type Status } from "./lib/api";
import { localToday, monthTitle } from "./lib/format";
import { PATHS, useRoute, useTheme, type Route } from "./lib/hooks";
import { Connections } from "./pages/Connections";
import { Duplicates } from "./pages/Duplicates";
import { Investments } from "./pages/Investments";
import { Overview } from "./pages/Overview";
import { Simulate } from "./pages/Simulate";
import { Transactions } from "./pages/Transactions";
import { Year } from "./pages/Year";

const NAV: { route: Route; label: string; icon: IconName }[] = [
  { route: "overview", label: "Visão geral", icon: "overview" },
  { route: "year", label: "Ano", icon: "year" },
  { route: "transactions", label: "Transações", icon: "transactions" },
  { route: "simulate", label: "Simular", icon: "simulate" },
  { route: "investments", label: "Investimentos", icon: "investments" },
];

const TITLES: Record<Route, string> = {
  overview: "Visão geral",
  year: "Seu ano",
  transactions: "Transações",
  simulate: "Simular compra",
  investments: "Investimentos",
  connections: "Conexões",
  duplicates: "Possíveis duplicadas",
};

export interface AppContext {
  month: string;
  setMonth: (month: string) => void;
  year: number;
  today: string;
  status: Status;
  reloadKey: number;
  refresh: () => void;
}

function freshness(status: Status | null): string | null {
  const dates = (status?.items ?? []).filter((i) => !i.id.startsWith("demo-") && i.last_updated).map((i) => i.last_updated!);
  if (!dates.length) return null;
  const oldest = new Date(dates.sort()[0]!);
  return `Dados do banco até ${oldest.toLocaleDateString("pt-BR")} às ${oldest.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`;
}

export function App() {
  const today = useMemo(localToday, []);
  const { route, params } = useRoute();
  const { theme, toggle } = useTheme();
  const [month, setMonth] = useState(params.get("mes") ?? today.slice(0, 7));
  const [year, setYear] = useState(Number(today.slice(0, 4)));
  const [status, setStatus] = useState<Status | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);

  useEffect(() => {
    api.status().then(setStatus).catch((e: unknown) => setNotice({ text: String(e), error: true }));
  }, [reloadKey]);

  // links com ?mes=AAAA-MM (ex.: clique numa célula do Ano) trocam o mês exibido
  const linkMonth = params.get("mes");
  useEffect(() => {
    if (linkMonth && /^\d{4}-\d{2}$/.test(linkMonth)) {
      setMonth(linkMonth);
      setYear(Number(linkMonth.slice(0, 4)));
    }
  }, [linkMonth]);

  const years = useMemo(() => {
    const cur = Number(today.slice(0, 4));
    return [...new Set([cur, ...(status?.months ?? []).map((m) => Number(m.slice(0, 4)))])].filter((y) => y <= cur).sort((a, b) => b - a);
  }, [status, today]);

  const months = useMemo(() => {
    const current = today.slice(0, 7);
    return [...new Set([current, ...(status?.months ?? []).filter((m) => m <= current)])].sort().reverse();
  }, [status, today]);

  async function sync() {
    setSyncing(true);
    setNotice(null);
    try {
      const { results } = await api.sync();
      const failed = results.find((r) => r.error);
      setNotice(
        failed
          ? { text: `Falha ao sincronizar ${failed.connector ?? "uma conexão"}: ${failed.error}`, error: true }
          : { text: `Sincronizado: ${results.reduce((n, r) => n + (r.transactions ?? 0), 0)} transações.`, error: false },
      );
      setReloadKey((k) => k + 1);
    } catch (e) {
      setNotice({ text: e instanceof Error ? e.message : String(e), error: true });
    } finally {
      setSyncing(false);
    }
  }

  const ctx: AppContext | null = status
    ? {
        month,
        setMonth: (m: string) => {
          setMonth(m);
          setYear(Number(m.slice(0, 4)));
        },
        year,
        today,
        status,
        reloadKey,
        refresh: () => setReloadKey((k) => k + 1),
      }
    : null;
  const showMonth = route === "overview" || route === "transactions";
  const fresh = freshness(status);

  return (
    <div className="min-h-dvh md:grid md:grid-cols-[232px_minmax(0,1fr)]">
      {/* menu lateral (desktop) */}
      <aside className="sticky top-0 hidden h-dvh flex-col border-r border-line bg-surface px-3 py-5 md:flex">
        <a href={PATHS.overview} className="mb-6 flex items-center gap-2 px-3 text-lg font-bold tracking-tight">
          <span className="grid size-7 place-items-center rounded-lg bg-accent text-sm text-white">i</span>
          iFinance
        </a>
        <nav aria-label="Principal" className="flex flex-col gap-1">
          {NAV.map((n) => (
            <NavLink key={n.route} {...n} active={route === n.route} />
          ))}
        </nav>
        <div className="mt-auto flex flex-col gap-1">
          <NavLink route="connections" label="Conexões" icon="connections" active={route === "connections"} />
          <button
            type="button"
            onClick={toggle}
            className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-muted hover:bg-surface-2 hover:text-fg"
          >
            <Icon name={theme === "dark" ? "sun" : "moon"} />
            {theme === "dark" ? "Tema claro" : "Tema escuro"}
          </button>
        </div>
      </aside>

      <div className="min-w-0 pb-24 md:pb-10">
        <header className="sticky top-0 z-10 border-b border-line bg-bg/90 backdrop-blur">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-4 py-3 sm:px-6">
            <h1 className="mr-auto text-xl font-bold tracking-tight">{TITLES[route]}</h1>
            {showMonth && (
              <Stepper
                label="Mês"
                value={month}
                options={months.map((m) => ({ value: m, label: monthTitle(m) }))}
                onChange={(m) => ctx?.setMonth(m)}
                prevLabel="Mês anterior"
                nextLabel="Próximo mês"
              />
            )}
            {route === "year" && (
              <Stepper
                label="Ano"
                value={String(year)}
                options={years.map((y) => ({ value: String(y), label: String(y) }))}
                onChange={(y) => setYear(Number(y))}
                prevLabel="Ano anterior"
                nextLabel="Próximo ano"
              />
            )}
            <button
              type="button"
              onClick={sync}
              disabled={syncing}
              className="inline-flex min-h-9 items-center gap-2 rounded-lg bg-accent px-3.5 text-sm font-semibold text-white hover:brightness-110 disabled:opacity-60"
            >
              <Icon name="sync" className={`size-4 ${syncing ? "animate-spin" : ""}`} />
              {syncing ? "Sincronizando…" : "Sincronizar"}
            </button>
            <button
              type="button"
              onClick={toggle}
              aria-label={theme === "dark" ? "Usar tema claro" : "Usar tema escuro"}
              className="grid size-9 place-items-center rounded-lg border border-line text-muted hover:text-fg md:hidden"
            >
              <Icon name={theme === "dark" ? "sun" : "moon"} className="size-4" />
            </button>
          </div>
          {(notice || fresh) && (
            <div className="mx-auto max-w-6xl px-4 pb-2 text-xs sm:px-6" role="status">
              {notice ? (
                <span className={notice.error ? "text-neg" : "text-pos"}>{notice.text}</span>
              ) : (
                <span className="text-faint">
                  {fresh} · Pix e compras mais novos aparecem quando o MeuPluggy atualizar.
                </span>
              )}
            </div>
          )}
        </header>

        <main className="mx-auto max-w-6xl px-4 pt-5 sm:px-6">
          {!ctx ? (
            <p className="py-16 text-center text-muted">Carregando…</p>
          ) : ctx.status.items.length === 0 && route !== "connections" ? (
            <EmptyState />
          ) : route === "overview" ? (
            <Overview ctx={ctx} />
          ) : route === "year" ? (
            <Year ctx={ctx} />
          ) : route === "transactions" ? (
            <Transactions ctx={ctx} params={params} />
          ) : route === "simulate" ? (
            <Simulate ctx={ctx} />
          ) : route === "investments" ? (
            <Investments ctx={ctx} />
          ) : route === "duplicates" ? (
            <Duplicates ctx={ctx} />
          ) : (
            <Connections ctx={ctx} />
          )}
        </main>
      </div>

      {/* barra inferior (celular) */}
      <nav
        aria-label="Principal"
        className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-6 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        {[...NAV, { route: "connections" as Route, label: "Conexões", icon: "connections" as IconName }].map((n) => (
          <a
            key={n.route}
            href={PATHS[n.route]}
            aria-current={route === n.route ? "page" : undefined}
            className={`flex min-w-0 flex-col items-center gap-1 py-2 text-[10px] font-medium ${route === n.route ? "text-accent" : "text-muted"}`}
            title={n.label}
          >
            <Icon name={n.icon} />
            {n.label}
          </a>
        ))}
      </nav>
    </div>
  );
}

/**
 * Escolha de período com setas: ‹ Dezembro 2026 ›. As setas andam um passo; o select pula direto.
 * `options` vem do mais novo para o mais antigo.
 */
function Stepper({
  label,
  value,
  options,
  onChange,
  prevLabel,
  nextLabel,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
  prevLabel: string;
  nextLabel: string;
}) {
  const i = options.findIndex((o) => o.value === value);
  const older = i >= 0 ? options[i + 1] : undefined;
  const newer = i > 0 ? options[i - 1] : undefined;
  const btn =
    "grid size-9 place-items-center text-muted hover:bg-surface-2 hover:text-fg disabled:pointer-events-none disabled:opacity-30";
  return (
    <div className="flex items-center overflow-hidden rounded-lg border border-line bg-surface">
      <button type="button" className={btn} aria-label={prevLabel} title={prevLabel} disabled={!older} onClick={() => older && onChange(older.value)}>
        <Icon name="left" className="size-4" />
      </button>
      <select
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="min-h-9 appearance-none border-x border-line bg-surface px-3 text-center text-sm font-semibold"
      >
        {i < 0 && <option value={value}>{value}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <button type="button" className={btn} aria-label={nextLabel} title={nextLabel} disabled={!newer} onClick={() => newer && onChange(newer.value)}>
        <Icon name="right" className="size-4" />
      </button>
    </div>
  );
}

function NavLink({ route, label, icon, active }: { route: Route; label: string; icon: IconName; active: boolean }) {
  return (
    <a
      href={PATHS[route]}
      aria-current={active ? "page" : undefined}
      className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium ${
        active ? "bg-accent-soft text-accent" : "text-muted hover:bg-surface-2 hover:text-fg"
      }`}
    >
      <Icon name={icon} />
      {label}
    </a>
  );
}

function EmptyState() {
  return (
    <div className="mx-auto max-w-md py-16 text-center">
      <p className="text-xl font-bold">Nenhuma conta conectada</p>
      <p className="mt-2 text-muted">Conecte um banco para ver patrimônio, gastos e investimentos.</p>
      <a href={PATHS.connections} className="mt-5 inline-block rounded-lg bg-accent px-4 py-2 font-semibold text-white">
        Conectar banco
      </a>
    </div>
  );
}
