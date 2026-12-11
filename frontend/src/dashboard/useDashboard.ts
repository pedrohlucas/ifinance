import { useCallback, useEffect, useState } from "react";
import { api, type Cashflow, type Overview, type Status, type Transaction } from "../api";

export interface DashboardData {
  status: Status;
  overview: Overview;
  cashflow: Cashflow;
  recent: Transaction[];
}

type LoadState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; data: DashboardData };

const RECENT_ROWS = 10;

export function useDashboard(month: string, today: string) {
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState((s) => (s.kind === "ready" ? s : { kind: "loading" }));
    Promise.all([
      api.status(),
      api.overview(month),
      api.cashflow(month),
      // busca um pouco mais e corta as parcelas com data futura
      api.transactions({ month, limit: 40, offset: 0 }),
    ])
      .then(([status, overview, cashflow, page]) => {
        if (cancelled) return;
        const recent = page.results.filter((t) => t.date <= today).slice(0, RECENT_ROWS);
        setState({ kind: "ready", data: { status, overview, cashflow, recent } });
      })
      .catch((e: unknown) => {
        if (!cancelled) setState({ kind: "error", message: e instanceof Error ? e.message : String(e) });
      });
    return () => {
      cancelled = true;
    };
  }, [month, today, reloadKey]);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);
  return { state, reload };
}
