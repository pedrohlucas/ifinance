const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const compact = new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1 });
const percent = new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 0 });

/** Valor absoluto em reais ("R$ 1.234,56"). O sinal é decidido por quem chama. */
export const brl = (v: number | null | undefined) => currency.format(Math.abs(v ?? 0)).replace(/\u00a0/g, " ");
/** Com sinal de menos tipográfico quando negativo. */
export const signed = (v: number) => `${v < 0 ? "−" : ""}${brl(v)}`;
export const brlCompact = (v: number) => `R$ ${compact.format(v)}`;
export const pct = (v: number) => percent.format(v);

export function parseDay(iso: string): Date {
  const [y = 0, m = 1, d = 1] = iso.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function shiftMonth(ym: string, delta: number): string {
  const [y = 0, m = 1] = ym.split("-").map(Number);
  const idx = y * 12 + (m - 1) + delta;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, "0")}`;
}

const longMonth = new Intl.DateTimeFormat("pt-BR", { month: "long" });
const shortMonth = new Intl.DateTimeFormat("pt-BR", { month: "short" });

export const monthName = (ym: string) => longMonth.format(parseDay(`${ym}-01`));
export const monthTitle = (ym: string) => {
  const n = monthName(ym);
  return `${n.charAt(0).toUpperCase()}${n.slice(1)} ${ym.slice(0, 4)}`;
};
export const monthShort = (ym: string) => `${shortMonth.format(parseDay(`${ym}-01`)).replace(".", "")}/${ym.slice(2, 4)}`;

/** "2026-12-09" -> "9 dez" */
export const dayMonth = (iso: string) => {
  const d = parseDay(iso);
  return `${d.getDate()} ${shortMonth.format(d).replace(".", "")}`;
};

/** "2026-12-09" -> "terça, 9 de dezembro" */
export const longDay = (iso: string) =>
  parseDay(iso).toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });

export const shortDate = (iso: string) => parseDay(iso).toLocaleDateString("pt-BR");

/** Valor digitado ("1.234,56", "1234.56", "R$ 200") → número; vazio ou inválido → 0. */
export function parseMoney(s: string): number {
  const t = s.replace(/[^\d,.-]/g, "");
  const n = Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Número → texto para um campo de valor: 1234.5 → "1234,50". */
export const moneyInput = (v: number) => (Math.round(v * 100) / 100).toFixed(2).replace(".", ",");
