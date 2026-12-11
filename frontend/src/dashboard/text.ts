const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

export const brl = (v: number) => currency.format(Math.abs(v)).replace(/\u00a0/g, " ");
export const signedBrl = (v: number) => `${v < 0 ? "−" : ""}${brl(v)}`;

const shortMonth = new Intl.DateTimeFormat("pt-BR", { month: "short" });
const longMonth = new Intl.DateTimeFormat("pt-BR", { month: "long" });

/** "2026-12-09" -> Date local (sem deslocamento de fuso) */
function parseDay(iso: string): Date {
  const [y = 0, m = 1, d = 1] = iso.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function monthName(ym: string): string {
  return longMonth.format(parseDay(`${ym}-01`));
}

export function monthTitle(ym: string): string {
  const name = monthName(ym);
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} ${ym.slice(0, 4)}`;
}

/** "2026-12-09" -> "09 dez" */
export function dayLabel(iso: string): string {
  const date = parseDay(iso);
  return `${String(date.getDate()).padStart(2, "0")} ${shortMonth.format(date).replace(".", "")}`;
}

export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const SMALL_WORDS = new Set(["de", "da", "do", "das", "dos", "e"]);

/** Nomes em CAIXA ALTA vindos do banco ficam legíveis: "SILVIA LUCAS DE PAULA" -> "Silvia Lucas de Paula". */
function readableCase(s: string): string {
  if (s !== s.toUpperCase() || !/[A-ZÀ-Ý]{3}/.test(s)) return s;
  return s
    .toLowerCase()
    .split(" ")
    .map((w, i) => (i > 0 && SMALL_WORDS.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
}

const PIX_KINDS: Record<string, string> = {
  "transferência enviada pelo pix": "Pix enviado",
  "transferência recebida pelo pix": "Pix recebido",
  "reembolso recebido pelo pix": "Reembolso por Pix",
  "compra no débito": "Compra no débito",
};

export interface DescribedTransaction {
  title: string;
  detail: string | null;
}

/**
 * Transforma a descrição crua do banco em algo legível:
 *  "Transferência enviada pelo Pix|UBER DO BRASIL TECNOLOGIA LTDA." -> "Uber do Brasil Tecnologia Ltda." + "Pix enviado"
 *  "Magazine Luiza 3/5" -> "Magazine Luiza" + "Parcela 3 de 5"
 */
export function describe(raw: string | null | undefined): DescribedTransaction {
  let text = (raw ?? "").trim();
  const details: string[] = [];

  const pipe = text.indexOf("|");
  if (pipe > 0) {
    const kind = text.slice(0, pipe).trim();
    text = text.slice(pipe + 1).trim().replace(/\s+\d{11,14}$/, ""); // tira CPF/CNPJ do fim
    details.push(PIX_KINDS[kind.toLowerCase()] ?? kind);
  }

  const installment = text.match(/\s(\d{1,2})\/(\d{1,2})$/);
  if (installment) {
    text = text.slice(0, installment.index).trim();
    details.push(`Parcela ${installment[1]} de ${installment[2]}`);
  }

  return { title: readableCase(text) || "Sem descrição", detail: details.join(", ") || null };
}
