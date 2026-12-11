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
    credit_card_debt: float
    investments: float
    total: float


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
