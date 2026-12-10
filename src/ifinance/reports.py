from __future__ import annotations

import sqlite3


def balances(conn: sqlite3.Connection) -> list[sqlite3.Row]:
    return conn.execute(
        """
        SELECT i.connector, a.name, a.type, a.subtype, a.balance, a.currency
        FROM accounts a JOIN items i ON i.id = a.item_id
        ORDER BY i.connector, a.type, a.name
        """
    ).fetchall()


def recent_transactions(conn: sqlite3.Connection, limit: int = 30) -> list[sqlite3.Row]:
    return conn.execute(
        """
        SELECT t.date, a.name AS account, t.description, t.amount, t.type, t.category
        FROM transactions t JOIN accounts a ON a.id = t.account_id
        ORDER BY t.date DESC LIMIT ?
        """,
        (limit,),
    ).fetchall()


def monthly_summary(conn: sqlite3.Connection, month: str) -> dict[str, object]:
    """Resumo de um mês (YYYY-MM).

    Gastos = transações DEBIT (conta + cartão). Receitas = CREDIT em contas BANK
    (créditos no cartão costumam ser estornos/pagamento de fatura, então ficam de fora).
    """
    like = f"{month}%"
    expenses = conn.execute(
        "SELECT COALESCE(SUM(ABS(amount)),0) FROM transactions WHERE type='DEBIT' AND date LIKE ?",
        (like,),
    ).fetchone()[0]
    income = conn.execute(
        """
        SELECT COALESCE(SUM(ABS(t.amount)),0) FROM transactions t
        JOIN accounts a ON a.id = t.account_id
        WHERE t.type='CREDIT' AND a.type='BANK' AND t.date LIKE ?
        """,
        (like,),
    ).fetchone()[0]
    by_category = conn.execute(
        """
        SELECT COALESCE(category,'Sem categoria') AS category, SUM(ABS(amount)) AS total
        FROM transactions WHERE type='DEBIT' AND date LIKE ?
        GROUP BY 1 ORDER BY total DESC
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
