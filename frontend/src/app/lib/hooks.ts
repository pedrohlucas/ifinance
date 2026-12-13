import { useCallback, useEffect, useState } from "react";

export type Route =
  | "overview"
  | "year"
  | "transactions"
  | "bill"
  | "review"
  | "plan"
  | "people"
  | "investments"
  | "connections"
  | "duplicates";
const ROUTES: Record<string, Route> = {
  "": "overview",
  "/": "overview",
  "/ano": "year",
  "/transacoes": "transactions",
  "/fatura": "bill",
  "/revisar": "review",
  "/planejar": "plan",
  "/simular": "plan", // link antigo: abre o Planejar na aba da compra
  "/pessoas": "people",
  "/investimentos": "investments",
  "/conexoes": "connections",
  "/duplicadas": "duplicates",
};
export const PATHS: Record<Route, string> = {
  overview: "#/",
  year: "#/ano",
  transactions: "#/transacoes",
  bill: "#/fatura",
  review: "#/revisar",
  plan: "#/planejar",
  people: "#/pessoas",
  investments: "#/investimentos",
  connections: "#/conexoes",
  duplicates: "#/duplicadas",
};

function parseHash(): { route: Route; params: URLSearchParams } {
  const raw = location.hash.replace(/^#/, "");
  const [path = "", query = ""] = raw.split("?");
  const params = new URLSearchParams(query);
  if (path === "/simular" && !params.has("aba")) params.set("aba", "compra");
  return { route: ROUTES[path] ?? "overview", params };
}

/** Roteamento por hash: #/transacoes?categoria=Groceries */
export function useRoute() {
  const [state, setState] = useState(parseHash);
  useEffect(() => {
    const on = () => {
      setState(parseHash());
      window.scrollTo({ top: 0 });
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return state;
}

export function go(route: Route, params?: Record<string, string>) {
  const q = params ? new URLSearchParams(params).toString() : "";
  location.hash = `${PATHS[route].slice(1)}${q ? `?${q}` : ""}`;
}

export type Theme = "dark" | "light";

export function useTheme() {
  const [theme, setTheme] = useState<Theme>(() =>
    document.documentElement.dataset.theme === "light" ? "light" : "dark",
  );
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("theme", theme);
    } catch {
      /* storage indisponível: o tema vale só nesta aba */
    }
  }, [theme]);
  const toggle = useCallback(() => setTheme((t) => (t === "dark" ? "light" : "dark")), []);
  return { theme, toggle };
}

type Load<T> = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; data: T };

/** Carrega dados assíncronos; recarrega quando `deps` ou `reloadKey` mudam. Mantém o dado antigo na tela durante recargas. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]): Load<T> {
  const [state, setState] = useState<Load<T>>({ kind: "loading" });
  useEffect(() => {
    let cancelled = false;
    fn()
      .then((data) => !cancelled && setState({ kind: "ready", data }))
      .catch((e: unknown) => !cancelled && setState({ kind: "error", message: e instanceof Error ? e.message : String(e) }));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return state;
}

/** Valor atrasado: para buscar enquanto a pessoa digita sem uma requisição por tecla. */
export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}
