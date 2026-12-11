"use strict";

const $ = (sel, root = document) => root.querySelector(sel);
const fmt = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const brl = (v) => fmt.format(v ?? 0);
const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const monthLabel = (ym, long = false) => {
  const [y, m] = ym.split("-").map(Number);
  const name = long
    ? new Date(y, m - 1, 1).toLocaleDateString("pt-BR", { month: "long" })
    : MONTHS[m - 1];
  return long ? `${name[0].toUpperCase()}${name.slice(1)} ${y}` : `${name}/${String(y).slice(2)}`;
};
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const SUBTYPES = { CHECKING_ACCOUNT: "Conta corrente", SAVINGS_ACCOUNT: "Poupança", CREDIT_CARD: "Cartão de crédito" };
const INV_TYPES = { FIXED_INCOME: "Renda fixa", EQUITY: "Ações", MUTUAL_FUND: "Fundos", SECURITY: "Previdência", ETF: "ETF", COE: "COE" };

const state = { status: null, month: null, tx: { offset: 0, limit: 50, total: 0 }, chart: null };

async function api(path, opts = {}) {
  const res = await fetch(path, { headers: { "Content-Type": "application/json" }, ...opts });
  const data = res.headers.get("content-type")?.includes("json") ? await res.json() : null;
  if (!res.ok) throw new Error(data?.detail || `Erro ${res.status}`);
  return data;
}

let toastTimer;
function toast(msg, isError = false) {
  const el = $("#toast");
  el.textContent = msg;
  el.className = `toast${isError ? " error" : ""}`;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), isError ? 6000 : 3500);
}

async function busy(btn, fn) {
  if (btn) btn.disabled = true;
  try { return await fn(); }
  catch (e) { toast(e.message, true); }
  finally { if (btn) btn.disabled = false; }
}

/* ---------- status / month picker ---------- */
async function loadStatus() {
  state.status = await api("/api/status");
  const sel = $("#month");
  const current = state.status.today.slice(0, 7);
  const months = [...new Set([current, ...state.status.months])].sort().reverse();
  const prev = state.month;
  sel.innerHTML = months.map((m) => `<option value="${m}">${monthLabel(m, true)}</option>`).join("");
  state.month = months.includes(prev) ? prev : current;
  sel.value = state.month;
  $("#credsWarning").hidden = state.status.has_credentials;
  $("#emptyState").hidden = state.status.items.length > 0;
}

/* ---------- overview ---------- */
async function loadOverview() {
  const d = await api(`/api/overview?month=${state.month}`);
  const { summary: s, net_worth: nw } = d;

  $("#kpiNetWorth").textContent = brl(nw.total);
  $("#kpiNetWorthSub").textContent = `Contas ${brl(nw.cash)} · Invest. ${brl(nw.investments)} · Cartões −${brl(nw.credit_card_debt)}`;
  $("#kpiIncome").textContent = brl(s.income);
  $("#kpiExpenses").textContent = brl(s.expenses);
  const net = $("#kpiNet");
  net.textContent = brl(s.net);
  net.className = `value ${s.net >= 0 ? "pos" : "neg"}`;
  $("#kpiSavings").textContent = s.income > 0 ? `Taxa de poupança ${Math.round((s.net / s.income) * 100)}%` : "";

  // categorias
  $("#catMonth").textContent = monthLabel(state.month, true);
  const max = Math.max(...d.by_category.map((c) => c.total), 1);
  $("#categoryBars").innerHTML = d.by_category.length
    ? d.by_category.slice(0, 10).map((c) => `
        <li data-category="${esc(c.category)}" title="Ver transações">
          <span class="name">${esc(c.category_label)}</span>
          <span class="amt">${brl(c.total)}</span>
          <span class="track"><span class="fill" style="width:${(c.total / max) * 100}%"></span></span>
        </li>`).join("")
    : `<li class="muted">Sem gastos neste mês.</li>`;

  // contas
  $("#accountsList").innerHTML = d.accounts.length ? d.accounts.map((a) => {
    const isCard = a.type === "CREDIT";
    const used = isCard && a.credit_limit ? Math.min(100, (a.balance / a.credit_limit) * 100) : null;
    return `<li>
      <div class="meta">
        <div class="title">${esc(a.name)}<span class="badge">${esc(SUBTYPES[a.subtype] || a.subtype || a.type)}</span></div>
        <div class="muted">${esc(a.connector)}${a.number ? ` · ${esc(a.number)}` : ""}${isCard && a.credit_limit ? ` · limite ${brl(a.credit_limit)}` : ""}</div>
        ${used !== null ? `<div class="meter" title="${Math.round(used)}% do limite usado"><div style="width:${used}%"></div></div>` : ""}
      </div>
      <span class="amt ${isCard ? "neg" : ""}">${isCard ? "−" : ""}${brl(a.balance)}</span>
    </li>`;
  }).join("") : `<li class="muted">Nenhuma conta.</li>`;

  // investimentos
  $("#invTotal").textContent = d.investments.length ? brl(nw.investments) : "";
  $("#investmentsList").innerHTML = d.investments.length ? d.investments.map((v) => `
    <li><div class="meta"><div class="title">${esc(v.name)}</div>
      <div class="muted">${esc(INV_TYPES[v.type] || v.type)} · ${esc(v.connector)}</div></div>
      <span class="amt">${brl(v.balance)}</span></li>`).join("")
    : `<li class="muted">Nenhum investimento encontrado.</li>`;

  drawSeries(d.series);
}

function cssVar(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }

function drawSeries(series) {
  if (!window.Chart) return;
  const ctx = $("#seriesChart");
  state.chart?.destroy();
  const grid = cssVar("--border"), muted = cssVar("--muted");
  state.chart = new Chart(ctx, {
    type: "bar",
    data: {
      labels: series.map((p) => monthLabel(p.month)),
      datasets: [
        { label: "Receitas", data: series.map((p) => p.income), backgroundColor: cssVar("--pos-bar"), borderRadius: 4, maxBarThickness: 18 },
        { label: "Gastos", data: series.map((p) => p.expenses), backgroundColor: cssVar("--neg-bar"), borderRadius: 4, maxBarThickness: 18 },
      ],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { position: "bottom", labels: { color: muted, boxWidth: 10, boxHeight: 10, usePointStyle: true } },
        tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${brl(c.parsed.y)}` } },
      },
      scales: {
        x: { grid: { display: false }, ticks: { color: muted, maxRotation: 0, autoSkip: true, autoSkipPadding: 8 } },
        y: { grid: { color: grid }, border: { display: false }, ticks: { color: muted, callback: (v) => `R$ ${(v / 1000).toLocaleString("pt-BR")}k` } },
      },
      onClick: (_, els) => {
        if (!els.length) return;
        state.month = series[els[0].index].month;
        $("#month").value = state.month;
        refresh();
      },
    },
  });
}

/* ---------- transactions ---------- */
async function loadTransactions() {
  const f = new FormData($("#txFilters"));
  const p = new URLSearchParams({ limit: state.tx.limit, offset: state.tx.offset });
  if (!f.get("allMonths")) p.set("month", state.month);
  for (const k of ["q", "account", "category", "kind"]) if (f.get(k)) p.set(k, f.get(k));
  const d = await api(`/api/transactions?${p}`);
  state.tx.total = d.total;

  const catSel = $("#txFilters [name=category]");
  const curCat = catSel.value;
  catSel.innerHTML = `<option value="">Todas as categorias</option>` +
    d.categories.map((c) => `<option value="${esc(c.value)}">${esc(c.label)}</option>`).join("");
  catSel.value = curCat;

  $("#txBody").innerHTML = d.results.length ? d.results.map((t) => {
    const isCredit = t.type === "CREDIT";
    const [y, m, day] = t.date.split("-");
    return `<tr>
      <td class="date">${day}/${m}/${y.slice(2)}</td>
      <td>${esc(t.description)}</td>
      <td><span class="badge">${esc(t.category_label)}</span></td>
      <td class="acct">${esc(t.account)}</td>
      <td class="num ${isCredit ? "pos" : ""}">${isCredit ? "+" : "−"}${brl(Math.abs(t.amount))}</td>
    </tr>`;
  }).join("") : `<tr><td colspan="5" class="muted">Nenhuma transação encontrada.</td></tr>`;

  const end = Math.min(state.tx.offset + state.tx.limit, d.total);
  $("#txCount").textContent = d.total ? `${state.tx.offset + 1}–${end} de ${d.total}` : "";
  $("#txPrev").disabled = state.tx.offset === 0;
  $("#txNext").disabled = end >= d.total;
}

async function loadAccountFilter() {
  const d = await api(`/api/overview?month=${state.month}`);
  const sel = $("#txFilters [name=account]");
  const cur = sel.value;
  sel.innerHTML = `<option value="">Todas as contas</option>` +
    d.accounts.map((a) => `<option value="${esc(a.id)}">${esc(a.name)} (${esc(a.connector)})</option>`).join("");
  sel.value = cur;
}

/* ---------- connections ---------- */
function renderItems() {
  const items = state.status.items;
  $("#itemsList").innerHTML = items.length ? items.map((i) => {
    const ok = ["UPDATED", "UPDATING"].includes(i.status);
    const updated = i.last_updated ? new Date(i.last_updated).toLocaleString("pt-BR") : "—";
    return `<li>
      <div class="meta">
        <div class="title">${esc(i.connector || i.id)}<span class="badge ${ok ? "ok" : "err"}">${esc(i.status || "?")}</span></div>
        <div class="muted">${i.accounts} conta(s) · atualizado ${esc(updated)} · <code>${esc(i.id)}</code></div>
      </div>
      <div class="row">
        ${i.id.startsWith("demo-") ? "" : `<button class="btn small" type="button" data-reconnect="${esc(i.id)}">Reconectar</button>`}
        <button class="btn small danger" type="button" data-remove="${esc(i.id)}">Remover</button>
      </div>
    </li>`;
  }).join("") : `<li class="muted">Nenhum banco conectado.</li>`;
}

async function openConnect(itemId) {
  if (!window.PluggyConnect) throw new Error("Widget da Pluggy não carregou (verifique a conexão ou PLUGGY_CONNECT_SCRIPT).");
  const { accessToken } = await api(`/api/connect-token${itemId ? `?item_id=${encodeURIComponent(itemId)}` : ""}`, { method: "POST" });
  const widget = new window.PluggyConnect({
    connectToken: accessToken,
    includeSandbox: true,
    ...(itemId ? { updateItem: itemId } : {}),
    onSuccess: async ({ item }) => {
      toast(`Conectado: ${item.connector?.name ?? item.id}. Sincronizando…`);
      await busy(null, async () => {
        const r = await api("/api/items", { method: "POST", body: JSON.stringify({ itemId: item.id }) });
        toast(`${r.connector}: ${r.accounts} contas, ${r.transactions} transações.`);
        await refresh();
      });
    },
    onError: (err) => toast(err?.message || "Erro ao conectar", true),
  });
  widget.init();
}

/* ---------- routing / refresh ---------- */
function currentTab() {
  const t = location.hash.slice(1);
  return ["overview", "transactions", "connections"].includes(t) ? t : "overview";
}

async function refresh() {
  await loadStatus();
  const tab = currentTab();
  document.querySelectorAll("#tabs a").forEach((a) => a.classList.toggle("active", a.dataset.tab === tab));
  document.querySelectorAll(".view").forEach((v) => (v.hidden = v.id !== `view-${tab}`));
  if (tab === "overview") await loadOverview();
  if (tab === "transactions") { await loadAccountFilter(); await loadTransactions(); }
  if (tab === "connections") renderItems();
}

function wire() {
  window.addEventListener("hashchange", () => busy(null, refresh));
  $("#month").addEventListener("change", (e) => { state.month = e.target.value; state.tx.offset = 0; busy(null, refresh); });

  $("#syncBtn").addEventListener("click", (e) => busy(e.currentTarget, async () => {
    const { results } = await api("/api/sync", { method: "POST" });
    const errs = results.filter((r) => r.error);
    const tx = results.reduce((n, r) => n + r.transactions, 0);
    toast(errs.length ? `${errs.length} conexão(ões) com erro: ${errs[0].error}` : `Sincronizado: ${tx} transações.`, errs.length > 0);
    await refresh();
  }));

  document.addEventListener("click", (e) => {
    const t = e.target.closest("[data-action], [data-remove], [data-reconnect], [data-category]");
    if (!t) return;
    if (t.dataset.action === "demo") busy(t, async () => { await api("/api/demo", { method: "POST" }); toast("Dados de demonstração carregados."); location.hash = "#overview"; await refresh(); });
    if (t.dataset.action === "clear-demo") busy(t, async () => { await api("/api/demo", { method: "DELETE" }); toast("Demonstração removida."); await refresh(); });
    if (t.dataset.remove && confirm("Remover esta conexão e todos os dados dela do banco local?"))
      busy(t, async () => { await api(`/api/items/${encodeURIComponent(t.dataset.remove)}`, { method: "DELETE" }); await refresh(); });
    if (t.dataset.reconnect) busy(t, () => openConnect(t.dataset.reconnect));
    if (t.dataset.category) {
      const f = $("#txFilters");
      f.category.value = t.dataset.category;
      f.kind.value = "expense";
      state.tx.offset = 0;
      // garante a opção mesmo antes de a lista carregar
      if (f.category.value !== t.dataset.category) f.category.add(new Option(t.dataset.category, t.dataset.category, true, true));
      location.hash = "#transactions";
    }
  });

  $("#connectBtn").addEventListener("click", (e) => busy(e.currentTarget, () => openConnect()));

  $("#addItemForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    busy(form.querySelector("button"), async () => {
      const r = await api("/api/items", { method: "POST", body: JSON.stringify({ itemId: form.itemId.value.trim() }) });
      form.reset();
      toast(`${r.connector}: ${r.accounts} contas, ${r.transactions} transações.`);
      await refresh();
    });
  });

  let debounce;
  $("#txFilters").addEventListener("input", () => {
    clearTimeout(debounce);
    debounce = setTimeout(() => { state.tx.offset = 0; busy(null, loadTransactions); }, 250);
  });
  $("#txFilters").addEventListener("submit", (e) => e.preventDefault());
  $("#txPrev").addEventListener("click", () => { state.tx.offset = Math.max(0, state.tx.offset - state.tx.limit); busy(null, loadTransactions); });
  $("#txNext").addEventListener("click", () => { state.tx.offset += state.tx.limit; busy(null, loadTransactions); });

  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => currentTab() === "overview" && busy(null, loadOverview));
}

wire();
busy(null, refresh);
