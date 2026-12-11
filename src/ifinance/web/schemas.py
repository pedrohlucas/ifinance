"""Modelos de resposta da API. Viram o OpenAPI de onde saem os tipos do frontend
(`npm run gen:api` em frontend/)."""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel


class Item(BaseModel):
    id: str
    connector: str | None
    status: str | None
    last_updated: str | None
    accounts: int


class Status(BaseModel):
    has_credentials: bool
    items: list[Item]
    months: list[str]
    today: str


class Summary(BaseModel):
    income: float
    expenses: float
    net: float


class CategoryTotal(BaseModel):
    category: str
    category_label: str
    total: float


class MonthPoint(BaseModel):
    month: str
    income: float
    expenses: float
    net: float


class NetWorth(BaseModel):
    cash: float
    investments: float
    credit_card_debt: float  # fatura atual (aberta) do cartão
    future_installments: float  # parcelas de faturas seguintes — não entram no patrimônio
    total: float


class CardSummary(BaseModel):
    open_bill: float
    open_bill_month: str | None  # "AAAA-MM" da fatura aberta
    future_installments: float
    credit_limit: float
    available_credit: float
    used_limit: float
    has_card: bool


class Account(BaseModel):
    id: str
    item_id: str
    connector: str | None
    name: str | None
    full_name: str | None
    number: str | None
    type: Literal["BANK", "CREDIT"] | str | None
    subtype: str | None
    balance: float | None
    currency: str | None
    credit_limit: float | None
    available_credit: float | None


class Investment(BaseModel):
    id: str
    connector: str | None
    name: str | None
    type: str | None
    subtype: str | None
    count: int
    balance: float | None
    currency: str | None


class Overview(BaseModel):
    month: str
    summary: Summary
    by_category: list[CategoryTotal]
    series: list[MonthPoint]
    net_worth: NetWorth
    card: CardSummary
    accounts: list[Account]
    investments: list[Investment]


class Transaction(BaseModel):
    id: str
    date: str
    description: str | None
    amount: float
    type: Literal["DEBIT", "CREDIT"] | None
    category: str
    category_label: str
    status: str | None
    account: str | None
    account_type: str | None
    connector: str | None
    # expense | income | refund | own_transfer | bill_payment | investment | other
    kind: Literal["expense", "income", "refund", "own_transfer", "bill_payment", "investment", "other"]
    installment: int | None = None
    installments: int | None = None


class CategoryOption(BaseModel):
    value: str
    label: str


class TransactionPage(BaseModel):
    total: int
    results: list[Transaction]
    categories: list[CategoryOption]


class SyncResult(BaseModel):
    item_id: str
    connector: str | None = None
    accounts: int = 0
    transactions: int = 0
    investments: int = 0
    error: str | None = None


class SyncResponse(BaseModel):
    results: list[SyncResult]


class ConnectToken(BaseModel):
    accessToken: str


class ItemIn(BaseModel):
    itemId: str


class Message(BaseModel):
    ok: str


class CashflowDay(BaseModel):
    date: str
    income: float
    expenses: float
    income_count: int
    expense_count: int
    cumulative: float


class Cashflow(BaseModel):
    month: str
    days: list[CashflowDay]


class Position(BaseModel):
    id: str
    name: str
    type: str | None
    type_label: str
    subtype: str | None
    issuer: str
    invested: float | None
    gross: float | None
    net: float
    profit: float | None
    taxes: float | None
    rate_label: str | None
    rate: float | None
    rate_type: str | None
    start_date: str | None
    due_date: str | None
    days_held: int | None
    ir_rate: float | None


class Slice(BaseModel):
    label: str
    value: float


class Suggestion(BaseModel):
    level: Literal["attention", "info", "good"]
    title: str
    body: str


class Portfolio(BaseModel):
    total: float
    invested: float
    profit: float
    taxes: float
    count: int
    avg_monthly_expenses: float
    months_covered: float | None
    by_type: list[Slice]
    by_issuer: list[Slice]
    next_maturity: str | None
    positions: list[Position]
    suggestions: list[Suggestion]
