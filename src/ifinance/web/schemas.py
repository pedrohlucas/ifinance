"""Modelos de resposta da API. Viram o OpenAPI de onde saem os tipos do frontend
(`npm run gen:api` em frontend/)."""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field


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
    not_mine_out: float = 0  # saídas marcadas como de outra pessoa (fora do gasto)
    not_mine_in: float = 0  # entradas marcadas como de outra pessoa (fora da receita)


class CategoryTotal(BaseModel):
    category: str
    category_label: str
    total: float


class MonthPoint(BaseModel):
    month: str
    income: float
    expenses: float
    net: float
    not_mine_out: float = 0
    not_mine_in: float = 0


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
    # Como a transação entra nos totais (ver classify.py). Só expense/refund/income contam.
    kind: Literal["expense", "income", "refund", "own_transfer", "bill_payment", "investment",
                  "card_funded", "not_mine", "duplicate", "other"]
    linked_id: str | None = None  # fatura paga por este débito / recarga do Pix no crédito
    duplicate_of: str | None = None  # possível duplicata desta transação (ainda conta: revisar)
    installment: int | None = None
    installments: int | None = None
    bank_category: str | None = None  # categoria original da Pluggy
    category_overridden: bool = False  # True quando o usuário trocou a categoria
    tags: list[str] = []
    my_share: float = 1  # fração sua quando o valor é dividido com outras pessoas
    splits: list["SplitPart"] = []  # parte de cada outra pessoa, em reais
    rule_id: int | None = None  # regra automática que decidiu categoria/de quem é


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
    removed: int = 0  # transações que sumiram da Pluggy (pendente que mudou de ID ao compensar)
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


class YearCategory(BaseModel):
    category: str
    category_label: str
    total: float
    months: list[float]  # 12 valores, janeiro..dezembro


class YearPayee(BaseModel):
    """Para onde foi o dinheiro no ano, agrupado pela descrição (loja, pessoa, parcela)."""
    description: str
    count: int
    total: float
    largest: float
    last_date: str
    category: str
    category_label: str


class YearReport(BaseModel):
    year: int
    months: list[MonthPoint]
    categories: list[YearCategory]
    biggest: list[YearPayee]


class TagTotal(BaseModel):
    name: str
    count: int  # transações com a tag no período
    expenses: float
    income: float
    not_mine_out: float = 0  # marcado "de outra pessoa" (ex.: #mãe = quanto foi dela)
    not_mine_in: float = 0


class SplitPart(BaseModel):
    person: str
    amount: float  # em reais, positivo


class PersonTotal(BaseModel):
    person: str
    count: int  # transações divididas com essa pessoa no período
    owed: float  # parte dela nos seus gastos (o que ela te deve)
    received: float  # parte dela em entradas (dinheiro que era dela)


class TransactionEdit(BaseModel):
    category: str | None = None  # nova categoria (chave da Pluggy, ex.: "Groceries")
    reset_category: bool = False  # volta para a categoria do banco
    tags: list[str] | None = None  # substitui as tags desta transação
    same_description: bool = False  # aplica categoria/"não é minha" às outras com a mesma descrição
    not_mine: bool | None = None  # True: é de outra pessoa (sai dos totais); False: volta a contar
    duplicate: bool | None = None  # True: confirma duplicada (sai dos totais); False: desfaz
    not_duplicate: bool | None = None  # True: dispensa o aviso de possível duplicata
    split: list[SplitPart] | None = None  # divide com outras pessoas; [] desfaz; sua parte é o resto


class BulkEdit(BaseModel):
    ids: list[str]
    category: str | None = None
    reset_category: bool = False
    add_tags: list[str] | None = None  # acrescenta, sem tirar as tags que já existem
    not_mine: bool | None = None
    same_description: bool = False
    duplicate: bool | None = None
    not_duplicate: bool | None = None
    split_shares: list["SplitShare"] | None = None  # divide todas na mesma proporção; [] desfaz


class SplitShare(BaseModel):
    person: str
    share: float = Field(gt=0, le=1)  # fração da pessoa (0,5 = 50%)


class DuplicatePair(BaseModel):
    transaction: Transaction  # a mais recente — é ela que sai dos totais se confirmar
    original: Transaction


class EditResult(BaseModel):
    updated: int



# --- regras, revisão, acerto de contas, orçamento, reserva, assinaturas ---

class Rule(BaseModel):
    id: int
    label: str  # como você escreveu
    pattern: str  # versão normalizada usada para casar com o nome
    category: str | None
    category_label: str | None = None
    owner: Literal["mine", "not_mine"] | None
    created: str
    matches: int  # transações que ela decide hoje


class RuleIn(BaseModel):
    label: str = Field(min_length=3, max_length=80)
    category: str | None = None
    owner: Literal["mine", "not_mine"] | None = None


class RuleName(BaseModel):
    name: str
    count: int


class RulePreview(BaseModel):
    pattern: str
    count: int
    names: list[RuleName]


class ReviewQueue(BaseModel):
    total: int  # quantas faltam conferir
    oldest: str | None  # data da mais antiga na fila
    results: list[Transaction]


class ReviewIn(BaseModel):
    ids: list[str] = []
    reviewed: bool = True
    before: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")  # todas da fila antes desta data


class Payment(BaseModel):
    id: int
    person: str
    amount: float  # > 0: a pessoa te pagou; < 0: você pagou a ela
    day: str
    transaction_id: str | None
    description: str | None  # da entrada ligada
    note: str | None


class PersonBalance(BaseModel):
    person: str
    count: int
    owed: float  # parte dela nos seus gastos
    received: float  # parte dela no que entrou para você
    paid: float  # o que ela já te pagou
    you_paid: float  # o que você pagou a ela
    balance: float  # > 0: ela te deve; < 0: você deve a ela
    payments: list[Payment]


class Settle(BaseModel):
    people: list[PersonBalance]
    incoming: list[Transaction]  # entradas recentes que podem ser alguém te pagando


class PaymentIn(BaseModel):
    person: str = Field(min_length=1, max_length=60)
    amount: float | None = None
    day: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    transaction_id: str | None = None
    note: str | None = None


class BudgetItem(BaseModel):
    category: str
    category_label: str
    amount: float | None  # teto do mês (None = sem orçamento)
    spent: float  # quanto já foi no mês
    avg: float  # média dos 3 meses anteriores


class Budgets(BaseModel):
    month: str
    items: list[BudgetItem]
    total_budget: float
    total_spent: float  # só das categorias com teto


class BudgetIn(BaseModel):
    category: str
    amount: float | None = Field(default=None, ge=0)


class ReserveGoal(BaseModel):
    target_months: float
    deadline: str
    monthly_expenses: float
    monthly_left: float
    saved: float
    target: float
    missing: float
    months_left: int
    per_month: float
    covered_months: float | None
    base_months: list[str]


class ReserveGoalIn(BaseModel):
    target_months: float = Field(ge=0.5, le=24)
    deadline: str = Field(pattern=r"^\d{4}-(0[1-9]|1[0-2])$")


class Subscription(BaseModel):
    payee: str
    name: str
    category: str
    category_label: str
    monthly: float
    yearly: float
    last_amount: float
    last_date: str
    months: int  # em quantos dos últimos 6 meses apareceu
    active: bool  # cobrou nos últimos 40 dias


class Subscriptions(BaseModel):
    items: list[Subscription]
    monthly_total: float
    yearly_total: float


Transaction.model_rebuild()
BulkEdit.model_rebuild()


class PlanMonth(BaseModel):
    month: str
    installments: float  # parcelas já agendadas no mês (sua parte)
    count: int


class InstallmentPlan(BaseModel):
    description: str
    monthly: float  # valor da parcela
    last_month: str  # mês da última parcela (AAAA-MM)
    remaining: int  # parcelas que faltam
    total_left: float
    of: int | None  # total de parcelas da compra


class Plan(BaseModel):
    current_month: str
    base_months: list[str]  # meses fechados usados nas médias
    avg_income: float
    avg_expenses: float
    avg_installments: float  # parcelas, em média, nesses meses
    avg_daily: float  # gasto médio sem parcelas ("dia a dia")
    months: list[PlanMonth]
    plans: list[InstallmentPlan]
    credit_limit: float
    available_credit: float
    has_card: bool


class BillPoint(BaseModel):
    bill: str  # AAAA-MM: mês em que a fatura vence
    total: float  # compras − estornos (o que você paga ao banco)
    mine: float  # a sua parte disso
    status: Literal["closed", "open", "future"]


class BillTotals(BaseModel):
    total: float
    charges: float
    credits: float  # estornos e créditos
    mine: float
    not_mine: float
    split_others: float  # parte das outras pessoas nas divisões
    new_installments: float  # 1ª parcela de compras parceladas
    old_installments: float  # parcelas de compras de faturas anteriores
    one_time: float  # compras à vista
    fees: float  # IOF, juros, multas, tarifas
    count: int
    first_day: str | None
    last_day: str | None


class PersonAmount(BaseModel):
    person: str
    amount: float


class CardBill(BaseModel):
    """Uma fatura do cartão para analisar. Sem `bill` na consulta, vem a fatura aberta."""
    has_card: bool
    bill: str | None
    open_bill: str | None
    status: Literal["closed", "open", "future"]
    bills: list[BillPoint]
    due_date: str | None = None
    closes_on: str | None = None
    closes_estimated: bool = False
    totals: BillTotals | None = None
    others: float = 0
    previous: BillPoint | None = None
    average: float | None = None  # média das últimas faturas fechadas
    average_of: int = 0
    by_category: list[CategoryTotal] = []
    people: list[PersonAmount] = []
    transactions: list[Transaction] = []
