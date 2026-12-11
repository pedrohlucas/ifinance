import { BarController, BarElement, CategoryScale, Chart, Legend, LinearScale, Tooltip } from "chart.js";
import { api, type Account, type MonthPoint, type Overview } from "../api";
import { $, cssVar } from "../dom";
import { brl, esc, INVESTMENT_TYPES, monthLabel, SUBTYPES } from "../format";
import { state } from "../state";

Chart.register(BarController, BarElement, CategoryScale, LinearScale, Tooltip, Legend);

let chart: Chart<"bar"> | null = null;
let onMonthPick: (month: string) => void = () => {};

export function setMonthPickHandler(fn: (month: string) => void): void {
  onMonthPick = fn;
}

export async function renderOverview(): Promise<void> {
  const d = await api.overview(state.month);
  renderKpis(d);
  renderCategories(d);
  renderAccounts(d.accounts);
  renderInvestments(d);
  renderSeries(d.series);
}

function renderKpis({ summary: s, net_worth: nw }: Overview): void {
  $("#kpiNetWorth").textContent = brl(nw.total);
  $("#kpiNetWorthSub").textContent =
    `Contas ${brl(nw.cash)} · Invest. ${brl(nw.investments)} · Cartões −${brl(nw.credit_card_debt)}`;
  $("#kpiIncome").textContent = brl(s.income);
  $("#kpiExpenses").textContent = brl(s.expenses);
  const net = $("#kpiNet");
  net.textContent = brl(s.net);
  net.className = `value ${s.net >= 0 ? "pos" : "neg"}`;
  $("#kpiSavings").textContent =
    s.income > 0 ? `Taxa de poupança ${Math.round((s.net / s.income) * 100)}%` : "";
}

function renderCategories({ by_category }: Overview): void {
  $("#catMonth").textContent = monthLabel(state.month, true);
  const max = Math.max(...by_category.map((c) => c.total), 1);
  $("#categoryBars").innerHTML = by_category.length
    ? by_category
        .slice(0, 10)
        .map(
          (c) => `
        <li data-category="${esc(c.category)}" title="Ver transações">
          <span class="name">${esc(c.category_label)}</span>
          <span class="amt">${brl(c.total)}</span>
          <span class="track"><span class="fill" style="width:${(c.total / max) * 100}%"></span></span>
        </li>`,
        )
        .join("")
    : `<li class="muted">Sem gastos neste mês.</li>`;
}

function renderAccounts(accounts: Account[]): void {
  $("#accountsList").innerHTML = accounts.length
    ? accounts
        .map((a) => {
          const isCard = a.type === "CREDIT";
          const balance = a.balance ?? 0;
          const used = isCard && a.credit_limit ? Math.min(100, (balance / a.credit_limit) * 100) : null;
          const subtype = (a.subtype && SUBTYPES[a.subtype]) || a.subtype || a.type || "";
          return `<li>
        <div class="meta">
          <div class="title" title="${esc(a.full_name)}">${esc(a.name)}<span class="badge">${esc(subtype)}</span></div>
          <div class="muted">${esc(a.connector)}${a.number ? ` · ${esc(a.number)}` : ""}${
            isCard && a.credit_limit ? ` · limite ${brl(a.credit_limit)}` : ""
          }</div>
          ${used !== null ? `<div class="meter" title="${Math.round(used)}% do limite usado"><div style="width:${used}%"></div></div>` : ""}
        </div>
        <span class="amt ${isCard ? "neg" : ""}">${isCard ? "−" : ""}${brl(balance)}</span>
      </li>`;
        })
        .join("")
    : `<li class="muted">Nenhuma conta.</li>`;
}

function renderInvestments({ investments, net_worth }: Overview): void {
  $("#invTotal").textContent = investments.length ? brl(net_worth.investments) : "";
  $("#investmentsList").innerHTML = investments.length
    ? investments
        .map(
          (v) => `
      <li><div class="meta"><div class="title">${esc(v.name)}</div>
        <div class="muted">${esc((v.type && INVESTMENT_TYPES[v.type]) || v.type)}${
          v.count > 1 ? ` · ${v.count} aplicações` : ""
        } · ${esc(v.connector)}</div></div>
        <span class="amt">${brl(v.balance)}</span></li>`,
        )
        .join("")
    : `<li class="muted">Nenhum investimento encontrado.</li>`;
}

function renderSeries(series: MonthPoint[]): void {
  chart?.destroy();
  const grid = cssVar("--border");
  const muted = cssVar("--muted");
  chart = new Chart($<HTMLCanvasElement>("#seriesChart"), {
    type: "bar",
    data: {
      labels: series.map((p) => monthLabel(p.month)),
      datasets: [
        { label: "Receitas", data: series.map((p) => p.income), backgroundColor: cssVar("--pos-bar"), borderRadius: 4, maxBarThickness: 18 },
        { label: "Gastos", data: series.map((p) => p.expenses), backgroundColor: cssVar("--neg-bar"), borderRadius: 4, maxBarThickness: 18 },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { position: "bottom", labels: { color: muted, boxWidth: 10, boxHeight: 10, usePointStyle: true } },
        tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${brl(c.parsed.y)}` } },
      },
      scales: {
        x: { grid: { display: false }, ticks: { color: muted, maxRotation: 0, autoSkip: true, autoSkipPadding: 8 } },
        y: {
          grid: { color: grid },
          border: { display: false },
          ticks: { color: muted, callback: (v) => `R$ ${(Number(v) / 1000).toLocaleString("pt-BR")}k` },
        },
      },
      onClick: (_event, elements) => {
        const point = elements[0] && series[elements[0].index];
        if (point) onMonthPick(point.month);
      },
    },
  });
}
