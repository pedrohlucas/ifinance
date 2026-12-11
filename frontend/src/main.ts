import "./style.css";
import { api } from "./api";
import { $, busy, toast } from "./dom";
import { monthLabel } from "./format";
import { state, type Tab } from "./state";
import { openPluggyConnect, renderConnections } from "./views/connections";
import { renderOverview, setMonthPickHandler } from "./views/overview";
import { filterByCategory, loadAccountFilter, renderTransactions, wireTransactions } from "./views/transactions";

const TABS: readonly Tab[] = ["overview", "transactions", "connections"];

function currentTab(): Tab {
  const t = location.hash.slice(1);
  return (TABS as readonly string[]).includes(t) ? (t as Tab) : "overview";
}

async function loadStatus(): Promise<void> {
  const status = await api.status();
  state.status = status;
  const current = status.today.slice(0, 7);
  // meses com transações até o mês atual (parcelas futuras do cartão ficam de fora do seletor)
  const months = [...new Set([current, ...status.months.filter((m) => m <= current)])].sort().reverse();
  if (!months.includes(state.month)) state.month = current;
  const select = $<HTMLSelectElement>("#month");
  select.innerHTML = months.map((m) => `<option value="${m}">${monthLabel(m, true)}</option>`).join("");
  select.value = state.month;
  $("#emptyState").hidden = status.items.length > 0;
}

async function refresh(): Promise<void> {
  await loadStatus();
  const tab = currentTab();
  document.querySelectorAll<HTMLAnchorElement>("#tabs a").forEach((a) => a.classList.toggle("active", a.dataset.tab === tab));
  document.querySelectorAll<HTMLElement>(".view").forEach((v) => (v.hidden = v.id !== `view-${tab}`));
  if (tab === "overview") await renderOverview();
  if (tab === "transactions") {
    await loadAccountFilter();
    await renderTransactions();
  }
  if (tab === "connections" && state.status) renderConnections(state.status.items, state.status.has_credentials);
}

function setMonth(month: string): void {
  state.month = month;
  state.tx.offset = 0;
  void busy(null, refresh);
}

function wire(): void {
  window.addEventListener("hashchange", () => void busy(null, refresh));
  $<HTMLSelectElement>("#month").addEventListener("change", (e) => setMonth((e.target as HTMLSelectElement).value));
  setMonthPickHandler(setMonth);

  const syncBtn = $<HTMLButtonElement>("#syncBtn");
  syncBtn.addEventListener("click", () =>
    busy(syncBtn, async () => {
      const { results } = await api.sync();
      const errors = results.filter((r) => r.error);
      const tx = results.reduce((n, r) => n + (r.transactions ?? 0), 0);
      if (errors.length) toast(`${errors.length} conexão(ões) com erro: ${errors[0]?.error}`, true);
      else toast(`Sincronizado: ${tx} transações.`);
      await refresh();
    }),
  );

  const connectBtn = $<HTMLButtonElement>("#connectBtn");
  connectBtn.addEventListener("click", () => busy(connectBtn, () => openPluggyConnect(refresh)));

  // ações delegadas (botões gerados dinamicamente)
  document.addEventListener("click", (e) => {
    const el = (e.target as Element).closest<HTMLElement>("[data-action], [data-remove], [data-reconnect], [data-category]");
    if (!el) return;
    const button = el instanceof HTMLButtonElement ? el : null;
    const { action, remove, reconnect, category } = el.dataset;

    if (action === "demo")
      void busy(button, async () => {
        await api.loadDemo();
        toast("Dados de demonstração carregados.");
        location.hash = "#overview";
        await refresh();
      });
    if (action === "clear-demo")
      void busy(button, async () => {
        await api.clearDemo();
        toast("Demonstração removida.");
        await refresh();
      });
    if (remove && confirm("Remover esta conexão e todos os dados dela do banco local?"))
      void busy(button, async () => {
        await api.removeItem(remove);
        await refresh();
      });
    if (reconnect) void busy(button, () => openPluggyConnect(refresh, reconnect));
    if (category) {
      filterByCategory(category);
      location.hash = "#transactions";
    }
  });

  const addForm = $<HTMLFormElement>("#addItemForm");
  addForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const input = $<HTMLInputElement>('[name="itemId"]', addForm);
    void busy($<HTMLButtonElement>("button", addForm), async () => {
      const r = await api.addItem(input.value.trim());
      addForm.reset();
      toast(`${r.connector ?? r.item_id}: ${r.accounts} contas, ${r.transactions} transações.`);
      await refresh();
    });
  });

  wireTransactions();
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if (currentTab() === "overview") void busy(null, renderOverview);
  });
}

wire();
void busy(null, refresh);
