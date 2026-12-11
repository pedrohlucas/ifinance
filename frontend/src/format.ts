const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const SHORT_MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

export const brl = (v: number | null | undefined): string => currency.format(v ?? 0);

/** "2026-12" -> "dez/26" (curto) ou "Dezembro 2026" (longo) */
export function monthLabel(ym: string, long = false): string {
  const [y = 0, m = 1] = ym.split("-").map(Number);
  if (!long) return `${SHORT_MONTHS[m - 1]}/${String(y).slice(2)}`;
  const name = new Date(y, m - 1, 1).toLocaleDateString("pt-BR", { month: "long" });
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} ${y}`;
}

/** "2026-12-05" -> "05/12/26" */
export function shortDate(iso: string): string {
  const [y = "", m = "", d = ""] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${y.slice(2)}`;
}

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = (s: unknown): string => String(s ?? "").replace(/[&<>"']/g, (c) => ESC[c] ?? c);

export const SUBTYPES: Record<string, string> = {
  CHECKING_ACCOUNT: "Conta corrente",
  SAVINGS_ACCOUNT: "Poupança",
  CREDIT_CARD: "Cartão de crédito",
};

export const INVESTMENT_TYPES: Record<string, string> = {
  FIXED_INCOME: "Renda fixa",
  EQUITY: "Ações",
  MUTUAL_FUND: "Fundos",
  SECURITY: "Previdência",
  ETF: "ETF",
  COE: "COE",
};
