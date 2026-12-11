from __future__ import annotations

import re
import sqlite3
from datetime import date
from typing import Any

# Regras de classificação (conferidas com dados reais da Pluggy/MeuPluggy):
#  - Não entram em gasto nem receita: transferência entre contas próprias, pagamento de fatura
#    (inclusive o débito na conta que paga a fatura) e aplicação/resgate de investimentos.
#  - Estorno = crédito no cartão (exceto pagamento de fatura) ou operationType ESTORNO.
#    Estornos abatem o gasto da sua categoria e não contam como receita.
#  - Gasto   = débitos (conta + cartão) − estornos.
#  - Receita = créditos em conta bancária que não são estorno (salário, Pix recebido, cashback…).
#  Valores: na conta o débito vem negativo; no cartão vem positivo — por isso usamos ABS().
EXCLUDED_CATEGORIES = (
    "Same person transfer",
    "Transfer - Same ownership",
    "Transfer - Internal",
    "Credit card payment",
    "Investments",
)
_EXCLUDED = ",".join(f"'{c}'" for c in EXCLUDED_CATEGORIES)
# Pagamento de fatura feito pela conta: a Pluggy às vezes categoriza como "Transfers".
# Sem isso o gasto conta em dobro (compras no cartão + a fatura que as paga).
_IS_BILL_PAYMENT = (
    "(a.type='BANK' AND t.type='DEBIT' AND ("
    "LOWER(COALESCE(t.description,'')) LIKE 'pagamento de fatura%' "
    "OR COALESCE(json_extract(t.raw,'$.operationType'),'')='PAGAMENTO_FATURA' "
    "OR EXISTS (SELECT 1 FROM transactions c JOIN accounts ca ON ca.id = c.account_id "
    "WHERE ca.type='CREDIT' AND c.type='CREDIT' AND c.category='Credit card payment' "
    "AND ABS(ABS(c.amount) - ABS(t.amount)) < 0.01 "
    "AND ABS(julianday(substr(c.date,1,10)) - julianday(substr(t.date,1,10))) <= 3)))"
)
_COUNTED = f"COALESCE(t.category,'') NOT IN ({_EXCLUDED}) AND NOT {_IS_BILL_PAYMENT}"
_IS_REFUND = "(t.type='CREDIT' AND (a.type='CREDIT' OR COALESCE(json_extract(t.raw,'$.operationType'),'')='ESTORNO'))"

EXPENSE_WHERE = f"{_COUNTED} AND (t.type='DEBIT' OR {_IS_REFUND})"
EXPENSE_VALUE = "CASE WHEN t.type='DEBIT' THEN ABS(t.amount) ELSE -ABS(t.amount) END"
INCOME_WHERE = f"{_COUNTED} AND t.type='CREDIT' AND a.type='BANK' AND NOT {_IS_REFUND}"


def _rows(cur: sqlite3.Cursor) -> list[dict[str, Any]]:
    return [dict(r) for r in cur.fetchall()]


def balances(conn: sqlite3.Connection) -> list[sqlite3.Row]:
    return conn.execute(
        """
        SELECT i.connector, a.name, a.type, a.subtype, a.balance, a.currency
        FROM accounts a JOIN items i ON i.id = a.item_id
        ORDER BY i.connector, a.type, a.name
        """
    ).fetchall()


_LEGAL_SUFFIX = re.compile(r"\s+(S\.?\s?A\.?|S/A|LTDA\.?|ME|EIRELI)$", re.IGNORECASE)


def short_name(name: str | None) -> str | None:
    """'Nu Pagamentos S.A. - Instituição de Pagamento' -> 'Nu Pagamentos'."""
    if not name:
        return name
    head = name.split(" - ")[0].strip()
    return _LEGAL_SUFFIX.sub("", head) or name


def accounts(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    rows = _rows(conn.execute(
        """
        SELECT a.id, a.item_id, i.connector, a.name, a.number, a.type, a.subtype,
               a.balance, a.currency,
               json_extract(a.raw, '$.creditData.creditLimit') AS credit_limit,
               json_extract(a.raw, '$.creditData.availableCreditLimit') AS available_credit
        FROM accounts a JOIN items i ON i.id = a.item_id
        ORDER BY i.connector, a.type, a.name
        """
    ))
    for row in rows:
        row["full_name"] = row["name"]
        row["name"] = short_name(row["name"])
    return rows


def investments(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    """Agrupa aplicações com o mesmo nome (ex.: vários CDBs do mesmo emissor)."""
    rows = _rows(conn.execute(
        """
        SELECT MIN(v.id) AS id, i.connector, v.name, v.type,
               json_extract(MIN(v.raw), '$.subtype') AS subtype,
               SUM(v.balance) AS balance, MIN(v.currency) AS currency, COUNT(*) AS count
        FROM investments v JOIN items i ON i.id = v.item_id
        GROUP BY i.connector, v.name, v.type
        ORDER BY balance DESC
        """
    ))
    for row in rows:
        parts = (row["name"] or "").split(" - ")
        # 'CDB - NU FINANCEIRA S.A. - SOCIEDADE DE ...' -> 'CDB · Nu Financeira'
        if len(parts) >= 2:
            issuer = _LEGAL_SUFFIX.sub("", parts[1].strip()).title()
            row["name"] = f"{parts[0].strip()} · {issuer}"
    return rows


def items(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    return _rows(conn.execute(
        """
        SELECT i.id, i.connector, i.status, i.last_updated,
               (SELECT COUNT(*) FROM accounts a WHERE a.item_id = i.id) AS accounts
        FROM items i ORDER BY i.connector
        """
    ))


def net_worth(conn: sqlite3.Connection) -> dict[str, float]:
    cash = conn.execute("SELECT COALESCE(SUM(balance),0) FROM accounts WHERE type='BANK'").fetchone()[0]
    card = conn.execute("SELECT COALESCE(SUM(balance),0) FROM accounts WHERE type='CREDIT'").fetchone()[0]
    inv = conn.execute("SELECT COALESCE(SUM(balance),0) FROM investments").fetchone()[0]
    return {"cash": cash, "credit_card_debt": card, "investments": inv, "total": cash + inv - card}


def recent_transactions(conn: sqlite3.Connection, limit: int = 30) -> list[sqlite3.Row]:
    return conn.execute(
        """
        SELECT t.date, a.name AS account, t.description, t.amount, t.type, t.category
        FROM transactions t JOIN accounts a ON a.id = t.account_id
        ORDER BY t.date DESC LIMIT ?
        """,
        (limit,),
    ).fetchall()


def search_transactions(
    conn: sqlite3.Connection,
    month: str | None = None,
    account_id: str | None = None,
    category: str | None = None,
    q: str | None = None,
    kind: str | None = None,  # "expense" | "income"
    limit: int = 50,
    offset: int = 0,
) -> dict[str, Any]:
    where, params = ["1=1"], []
    if month:
        where.append("t.date LIKE ?"); params.append(f"{month}%")
    if account_id:
        where.append("t.account_id = ?"); params.append(account_id)
    if category:
        where.append("COALESCE(t.category,'Sem categoria') = ?"); params.append(category)
    if q:
        where.append("t.description LIKE ?"); params.append(f"%{q}%")
    if kind == "expense":
        where.append(EXPENSE_WHERE)
    elif kind == "income":
        where.append(INCOME_WHERE)
    w = " AND ".join(where)
    base = f"FROM transactions t JOIN accounts a ON a.id = t.account_id JOIN items i ON i.id = a.item_id WHERE {w}"
    total = conn.execute(f"SELECT COUNT(*) {base}", params).fetchone()[0]
    rows = _rows(conn.execute(
        f"""
        SELECT t.id, substr(t.date,1,10) AS date, t.description, t.amount, t.type,
               COALESCE(t.category,'Sem categoria') AS category, t.status,
               a.name AS account, a.type AS account_type, i.connector
        {base} ORDER BY t.date DESC, t.id LIMIT ? OFFSET ?
        """,
        [*params, limit, offset],
    ))
    for row in rows:
        row["account"] = short_name(row["account"])
    return {"total": total, "results": rows}


def categories(conn: sqlite3.Connection) -> list[str]:
    return [r[0] for r in conn.execute(
        "SELECT DISTINCT COALESCE(category,'Sem categoria') FROM transactions ORDER BY 1"
    )]


def monthly_summary(conn: sqlite3.Connection, month: str) -> dict[str, Any]:
    """Resumo de um mês (YYYY-MM)."""
    like = f"{month}%"
    join = "FROM transactions t JOIN accounts a ON a.id = t.account_id"
    expenses = conn.execute(
        f"SELECT COALESCE(SUM({EXPENSE_VALUE}),0) {join} WHERE {EXPENSE_WHERE} AND t.date LIKE ?",
        (like,),
    ).fetchone()[0]
    income = conn.execute(
        f"SELECT COALESCE(SUM(ABS(t.amount)),0) {join} WHERE {INCOME_WHERE} AND t.date LIKE ?",
        (like,),
    ).fetchone()[0]
    by_category = conn.execute(
        f"""
        SELECT COALESCE(t.category,'Sem categoria') AS category, SUM({EXPENSE_VALUE}) AS total
        {join} WHERE {EXPENSE_WHERE} AND t.date LIKE ?
        GROUP BY 1 HAVING total > 0.005 ORDER BY total DESC
        """,
        (like,),
    ).fetchall()
    return {
        "month": month,
        "income": income,
        "expenses": expenses,
        "net": income - expenses,
        "by_category": [(r["category"], r["total"]) for r in by_category],
    }


def _shift_month(month: str, delta: int) -> str:
    y, m = map(int, month.split("-"))
    idx = y * 12 + (m - 1) + delta
    return f"{idx // 12:04d}-{idx % 12 + 1:02d}"


def monthly_series(conn: sqlite3.Connection, end_month: str | None = None, months: int = 12) -> list[dict[str, Any]]:
    end_month = end_month or date.today().strftime("%Y-%m")
    out = []
    for i in range(months - 1, -1, -1):
        m = _shift_month(end_month, -i)
        s = monthly_summary(conn, m)
        out.append({"month": m, "income": s["income"], "expenses": s["expenses"], "net": s["net"]})
    return out


def available_months(conn: sqlite3.Connection) -> list[str]:
    return [r[0] for r in conn.execute(
        "SELECT DISTINCT substr(date,1,7) FROM transactions ORDER BY 1 DESC"
    )]


def daily_cashflow(conn: sqlite3.Connection, month: str) -> dict[str, Any]:
    """Entradas e saídas de cada dia do mês (mesmas regras do resumo) + resultado acumulado.
    Contagens por dia permitem ao frontend separar "até hoje" de "agendado" (parcelas futuras)."""
    import calendar

    y, m = map(int, month.split("-"))
    join = "FROM transactions t JOIN accounts a ON a.id = t.account_id"
    like = (f"{month}%",)
    outs = {r[0]: (r[1], r[2]) for r in conn.execute(
        f"SELECT substr(t.date,1,10), SUM({EXPENSE_VALUE}), SUM(t.type='DEBIT') {join} "
        f"WHERE {EXPENSE_WHERE} AND t.date LIKE ? GROUP BY 1", like)}
    ins = {r[0]: (r[1], r[2]) for r in conn.execute(
        f"SELECT substr(t.date,1,10), SUM(ABS(t.amount)), COUNT(*) {join} "
        f"WHERE {INCOME_WHERE} AND t.date LIKE ? GROUP BY 1", like)}

    days, running = [], 0.0
    for d in range(1, calendar.monthrange(y, m)[1] + 1):
        key = f"{month}-{d:02d}"
        inc, inc_n = ins.get(key, (0.0, 0))
        exp, exp_n = outs.get(key, (0.0, 0))
        running += (inc or 0.0) - (exp or 0.0)
        days.append({
            "date": key, "income": inc or 0.0, "expenses": exp or 0.0,
            "income_count": inc_n or 0, "expense_count": exp_n or 0,
            "cumulative": round(running, 2),
        })
    return {"month": month, "days": days}
