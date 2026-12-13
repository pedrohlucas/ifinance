import type { components } from "./api-types";

type Schemas = components["schemas"];
export type Status = Schemas["Status"];
export type Item = Schemas["Item"];
export type Overview = Schemas["Overview"];
export type Account = Schemas["Account"];
export type MonthPoint = Schemas["MonthPoint"];
export type TransactionPage = Schemas["TransactionPage"];
export type SyncResult = Schemas["SyncResult"];
export type SyncResponse = Schemas["SyncResponse"];
export type Cashflow = Schemas["Cashflow"];
export type CashflowDay = Schemas["CashflowDay"];
export type Transaction = Schemas["Transaction"];
export type TransactionKind = Transaction["kind"];
export type CardSummary = Schemas["CardSummary"];
export type Portfolio = Schemas["Portfolio"];
export type Position = Schemas["Position"];
export type Suggestion = Schemas["Suggestion"];
export type YearReport = Schemas["YearReport"];
export type YearCategory = Schemas["YearCategory"];
export type TagTotal = Schemas["TagTotal"];
export type PersonTotal = Schemas["PersonTotal"];
export type DuplicatePair = Schemas["DuplicatePair"];
export type CategoryOption = Schemas["CategoryOption"];
export type TransactionEdit = Schemas["TransactionEdit"];
export type BulkEdit = Schemas["BulkEdit"];
export type Plan = Schemas["Plan"];
export type InstallmentPlan = Schemas["InstallmentPlan"];
export type Rule = Schemas["Rule"];
export type RuleIn = Schemas["RuleIn"];
export type RulePreview = Schemas["RulePreview"];
export type ReviewQueue = Schemas["ReviewQueue"];
export type Settle = Schemas["Settle"];
export type PersonBalance = Schemas["PersonBalance"];
export type Payment = Schemas["Payment"];
export type PaymentIn = Schemas["PaymentIn"];
export type Budgets = Schemas["Budgets"];
export type BudgetItem = Schemas["BudgetItem"];
export type ReserveGoal = Schemas["ReserveGoal"];
export type Subscriptions = Schemas["Subscriptions"];
export type Subscription = Schemas["Subscription"];
export type CardBill = Schemas["CardBill"];
export type BillPoint = Schemas["BillPoint"];

export interface TransactionQuery {
  month?: string;
  account?: string;
  category?: string;
  q?: string;
  kind?: "expense" | "income" | "own_transfer" | "not_mine";
  tag?: string;
  limit: number;
  offset: number;
}

export class ApiError extends Error {}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, { headers: { "Content-Type": "application/json" }, ...init });
  const isJson = res.headers.get("content-type")?.includes("json") ?? false;
  const data: unknown = isJson ? await res.json() : null;
  if (!res.ok) {
    const detail = (data as { detail?: unknown } | null)?.detail;
    throw new ApiError(typeof detail === "string" ? detail : `Erro ${res.status}`);
  }
  return data as T;
}

function qs(params: Record<string, string | number | undefined>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
}

export const api = {
  status: () => request<Status>("/api/status"),
  overview: (month: string) => request<Overview>(`/api/overview${qs({ month })}`),
  cashflow: (month: string) => request<Cashflow>(`/api/cashflow${qs({ month })}`),
  transactions: (q: TransactionQuery) => request<TransactionPage>(`/api/transactions${qs({ ...q })}`),
  year: (year: number) => request<YearReport>(`/api/year${qs({ year })}`),
  tags: (period?: string) => request<TagTotal[]>(`/api/tags${qs({ period })}`),
  duplicates: () => request<DuplicatePair[]>("/api/duplicates"),
  people: (period?: string) => request<PersonTotal[]>(`/api/people${qs({ period })}`),
  plan: (ahead = 36) => request<Plan>(`/api/plan${qs({ ahead })}`),
  categoryOptions: () => request<CategoryOption[]>("/api/category-options"),
  editTransaction: (id: string, edit: TransactionEdit) =>
    request<Schemas["EditResult"]>(`/api/transactions/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(edit),
    }),
  bulkEdit: (edit: BulkEdit) =>
    request<Schemas["EditResult"]>("/api/transactions/bulk", { method: "POST", body: JSON.stringify(edit) }),
  rules: () => request<Rule[]>("/api/rules"),
  rulePreview: (q: string) => request<RulePreview>(`/api/rules/preview${qs({ q })}`),
  createRule: (rule: RuleIn) => request<Rule>("/api/rules", { method: "POST", body: JSON.stringify(rule) }),
  deleteRule: (id: number) => request<Schemas["Message"]>(`/api/rules/${id}`, { method: "DELETE" }),
  review: (limit = 20) => request<ReviewQueue>(`/api/review${qs({ limit })}`),
  markReviewed: (body: { ids?: string[]; reviewed?: boolean; before?: string }) =>
    request<Schemas["EditResult"]>("/api/review", { method: "POST", body: JSON.stringify({ ids: [], ...body }) }),
  settle: () => request<Settle>("/api/settle"),
  addPayment: (p: PaymentIn) => request<Schemas["Message"]>("/api/payments", { method: "POST", body: JSON.stringify(p) }),
  deletePayment: (id: number) => request<Schemas["Message"]>(`/api/payments/${id}`, { method: "DELETE" }),
  budgets: (month?: string) => request<Budgets>(`/api/budgets${qs({ month })}`),
  setBudget: (category: string, amount: number | null) =>
    request<Schemas["Message"]>("/api/budgets", { method: "PUT", body: JSON.stringify({ category, amount }) }),
  reserve: () => request<ReserveGoal>("/api/reserve"),
  setReserve: (target_months: number, deadline: string) =>
    request<ReserveGoal>("/api/reserve", { method: "PUT", body: JSON.stringify({ target_months, deadline }) }),
  subscriptions: () => request<Subscriptions>("/api/subscriptions"),
  cardBill: (bill?: string) => request<CardBill>(`/api/card-bill${qs({ bill })}`),
  portfolio: () => request<Portfolio>("/api/portfolio"),
  sync: () => request<SyncResponse>("/api/sync", { method: "POST" }),
  connectToken: (itemId?: string) =>
    request<Schemas["ConnectToken"]>(`/api/connect-token${qs({ item_id: itemId })}`, { method: "POST" }),
  addItem: (itemId: string) =>
    request<SyncResult>("/api/items", { method: "POST", body: JSON.stringify({ itemId }) }),
  removeItem: (itemId: string) =>
    request<Schemas["Message"]>(`/api/items/${encodeURIComponent(itemId)}`, { method: "DELETE" }),
  loadDemo: () => request<Schemas["Message"]>("/api/demo", { method: "POST" }),
  clearDemo: () => request<Schemas["Message"]>("/api/demo", { method: "DELETE" }),
};
