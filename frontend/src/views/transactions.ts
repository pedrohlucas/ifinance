import { api, type TransactionQuery } from "../api";
import { $ } from "../dom";
import { brl, esc, shortDate } from "../format";
import { state } from "../state";

const form = () => $<HTMLFormElement>("#txFilters");
const field = <T extends HTMLInputElement | HTMLSelectElement>(name: string) => $<T>(`[name="${name}"]`, form());

function readQuery(): TransactionQuery {
  const kind = field<HTMLSelectElement>("kind").value;
  return {
    month: field<HTMLInputElement>("allMonths").checked ? undefined : state.month,
    q: field<HTMLInputElement>("q").value.trim() || undefined,
    account: field<HTMLSelectElement>("account").value || undefined,
    category: field<HTMLSelectElement>("category").value || undefined,
    kind: kind === "expense" || kind === "income" ? kind : undefined,
    limit: state.tx.limit,
    offset: state.tx.offset,
  };
}

function fillSelect(select: HTMLSelectElement, allLabel: string, options: { value: string; label: string }[]): void {
  const current = select.value;
  select.innerHTML =
    `<option value="">${esc(allLabel)}</option>` +
    options.map((o) => `<option value="${esc(o.value)}">${esc(o.label)}</option>`).join("");
  select.value = options.some((o) => o.value === current) ? current : "";
}

export async function loadAccountFilter(): Promise<void> {
  const d = await api.overview(state.month);
  fillSelect(
    field<HTMLSelectElement>("account"),
    "Todas as contas",
    d.accounts.map((a) => ({ value: a.id, label: `${a.name ?? "Conta"} (${a.connector ?? ""})` })),
  );
}

export async function renderTransactions(): Promise<void> {
  const d = await api.transactions(readQuery());
  state.tx.total = d.total;
  fillSelect(field<HTMLSelectElement>("category"), "Todas as categorias", d.categories);

  $("#txBody").innerHTML = d.results.length
    ? d.results
        .map((t) => {
          const isCredit = t.type === "CREDIT";
          return `<tr>
        <td class="date">${shortDate(t.date)}</td>
        <td>${esc(t.description)}</td>
        <td><span class="badge">${esc(t.category_label)}</span></td>
        <td class="acct">${esc(t.account)}</td>
        <td class="num ${isCredit ? "pos" : ""}">${isCredit ? "+" : "−"}${brl(Math.abs(t.amount))}</td>
      </tr>`;
        })
        .join("")
    : `<tr><td colspan="5" class="muted">Nenhuma transação encontrada.</td></tr>`;

  const end = Math.min(state.tx.offset + state.tx.limit, d.total);
  $("#txCount").textContent = d.total ? `${state.tx.offset + 1}–${end} de ${d.total}` : "";
  $<HTMLButtonElement>("#txPrev").disabled = state.tx.offset === 0;
  $<HTMLButtonElement>("#txNext").disabled = end >= d.total;
}

/** Abre a aba de transações já filtrada por uma categoria de gasto. */
export function filterByCategory(category: string): void {
  const select = field<HTMLSelectElement>("category");
  if (![...select.options].some((o) => o.value === category)) select.add(new Option(category, category));
  select.value = category;
  field<HTMLSelectElement>("kind").value = "expense";
  state.tx.offset = 0;
}

export function wireTransactions(): void {
  let debounce: number | undefined;
  form().addEventListener("input", () => {
    window.clearTimeout(debounce);
    debounce = window.setTimeout(() => {
      state.tx.offset = 0;
      void renderTransactions();
    }, 250);
  });
  form().addEventListener("submit", (e) => e.preventDefault());
  $("#txPrev").addEventListener("click", () => {
    state.tx.offset = Math.max(0, state.tx.offset - state.tx.limit);
    void renderTransactions();
  });
  $("#txNext").addEventListener("click", () => {
    state.tx.offset += state.tx.limit;
    void renderTransactions();
  });
}
