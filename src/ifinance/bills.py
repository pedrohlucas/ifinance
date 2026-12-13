"""Análise da fatura do cartão: uma fatura por vez, agrupada por `bill_date` (billForecastDate).

A fatura de um mês é a que vence naquele mês: em dezembro, a aberta é a de janeiro (compras de
fim de novembro até o fechamento em dezembro). Todos os cartões somados.

- Total da fatura = compras − estornos. Fica de fora o pagamento da fatura anterior
  (bill_payment) e o que o usuário marcou como duplicada — o resto você paga, mesmo o que não é seu.
- Sua parte = o que conta como gasto seu (expense/refund × my_share).
- De outras pessoas = "não é minha" + a parte dos outros nas divisões.
"""
from __future__ import annotations

import calendar
import sqlite3
from datetime import date, timedelta
from typing import Any

from . import reports
from .classify import ensure as _ensure

CARD = "t.account_id IN (SELECT id FROM accounts WHERE type='CREDIT')"
IN_BILL = f"{CARD} AND t.bill_date IS NOT NULL AND t.kind NOT IN ('bill_payment','duplicate')"
SIGNED = "(CASE WHEN t.type='DEBIT' THEN ABS(t.amount) ELSE -ABS(t.amount) END)"
FEE_CATEGORIES = ("Tax on financial operations", "Interests charged", "Late payment and overdraft costs",
                  "Bank fees")
HISTORY = 6  # faturas fechadas para a média


def _due_day(conn: sqlite3.Connection) -> int | None:
    row = conn.execute(
        "SELECT json_extract(raw,'$.creditData.balanceDueDate') FROM accounts "
        "WHERE type='CREDIT' AND json_extract(raw,'$.creditData.balanceDueDate') IS NOT NULL LIMIT 1"
    ).fetchone()
    try:
        return int(row[0][8:10]) if row and row[0] else None
    except ValueError:
        return None


def _on_day(month: str, day: int) -> str:
    y, m = int(month[:4]), int(month[5:7])
    return f"{month}-{min(day, calendar.monthrange(y, m)[1]):02d}"


def _open_bill(conn: sqlite3.Connection, bills: list[str], today: date) -> str | None:
    """A fatura aberta: a mesma regra do card do cartão (card_summary), e se não houver lançamento
    pendente, a fatura da compra mais recente até hoje."""
    m = reports.card_summary(conn, today)["open_bill_month"]
    if m:
        return m
    row = conn.execute(
        f"SELECT t.bill_date FROM transactions t WHERE {CARD} AND t.bill_date IS NOT NULL "
        "AND t.type='DEBIT' AND t.day <= ? ORDER BY t.day DESC LIMIT 1", (today.isoformat(),)
    ).fetchone()
    return row[0] if row else (bills[-1] if bills else None)


def _closing(conn: sqlite3.Connection, bill: str) -> str | None:
    """Fechamento: véspera da primeira compra nova (não parcela antiga) da fatura seguinte, quando ela
    vem depois da última compra nova desta. Parcelas futuras chegam com datas fora de ordem."""
    new = "COALESCE(t.installment,1) = 1"
    last = conn.execute(f"SELECT MAX(t.day) FROM tx t WHERE {IN_BILL} AND {new} AND t.bill_date = ?",
                        (bill,)).fetchone()[0]
    nxt = conn.execute(f"SELECT MIN(t.day) FROM tx t WHERE {IN_BILL} AND {new} AND t.bill_date > ?",
                       (bill,)).fetchone()[0]
    if nxt and last and nxt > last:
        return (date.fromisoformat(nxt) - timedelta(days=1)).isoformat()
    return None


def card_bill(conn: sqlite3.Connection, bill: str | None = None, today: date | None = None) -> dict[str, Any]:
    _ensure(conn)
    today = today or date.today()
    series = [dict(r) for r in conn.execute(
        f"""SELECT t.bill_date AS bill, ROUND(SUM({SIGNED}),2) AS total,
                   ROUND(SUM(CASE WHEN t.kind IN ('expense','refund') THEN {reports.EXPENSE_VALUE} ELSE 0 END),2) AS mine
            FROM tx t WHERE {IN_BILL} GROUP BY 1 ORDER BY 1"""
    )]
    names = [b["bill"] for b in series]
    open_bill = _open_bill(conn, names, today)
    for b in series:
        b["status"] = ("open" if b["bill"] == open_bill else
                       "closed" if open_bill and b["bill"] < open_bill else "future")
    bill = bill or open_bill
    empty = {"bill": bill, "open_bill": open_bill, "bills": series, "has_card": bool(names)}
    if not bill:
        return {**empty, "status": "future", "transactions": []}

    status = next((b["status"] for b in series if b["bill"] == bill),
                  "closed" if open_bill and bill < open_bill else "future")
    w = f"{IN_BILL} AND t.bill_date = ?"
    agg = conn.execute(
        f"""SELECT COALESCE(SUM({SIGNED}),0) AS total,
                   COALESCE(SUM(CASE WHEN t.type='DEBIT' THEN ABS(t.amount) END),0) AS charges,
                   COALESCE(SUM(CASE WHEN t.type='CREDIT' THEN ABS(t.amount) END),0) AS credits,
                   COALESCE(SUM(CASE WHEN t.kind IN ('expense','refund') THEN {reports.EXPENSE_VALUE} END),0) AS mine,
                   COALESCE(SUM(CASE WHEN t.kind='not_mine' THEN {SIGNED} END),0) AS not_mine,
                   COALESCE(SUM(CASE WHEN t.kind IN ('expense','refund') THEN {SIGNED} * (1 - {reports.MY_SHARE}) END),0) AS split_others,
                   COALESCE(SUM(CASE WHEN t.type='DEBIT' AND COALESCE(t.installments,1) > 1 AND t.installment = 1 THEN ABS(t.amount) END),0) AS new_installments,
                   COALESCE(SUM(CASE WHEN t.type='DEBIT' AND COALESCE(t.installments,1) > 1 AND t.installment > 1 THEN ABS(t.amount) END),0) AS old_installments,
                   COALESCE(SUM(CASE WHEN t.type='DEBIT' AND COALESCE(t.installments,1) <= 1 THEN ABS(t.amount) END),0) AS one_time,
                   COALESCE(SUM(CASE WHEN t.type='DEBIT' AND t.category IN ({','.join('?' * len(FEE_CATEGORIES))}) THEN ABS(t.amount) END),0) AS fees,
                   COUNT(*) AS count, MIN(t.day) AS first_day, MAX(t.day) AS last_day
            FROM tx t WHERE {w}""",
        [*FEE_CATEGORIES, bill],
    ).fetchone()
    totals = {k: (round(agg[k], 2) if isinstance(agg[k], float) else agg[k]) for k in agg.keys()}

    by_category = [dict(r) for r in conn.execute(
        f"""SELECT COALESCE(t.category,'Sem categoria') AS category, ROUND(SUM({reports.EXPENSE_VALUE}),2) AS total
            FROM tx t WHERE {w} AND t.kind IN ('expense','refund')
            GROUP BY 1 HAVING total > 0 ORDER BY total DESC""", [bill],
    )]
    people = [dict(r) for r in conn.execute(
        f"""SELECT s.person, ROUND(SUM(ABS(t.amount) * s.share),2) AS amount
            FROM tx_splits s JOIN tx t ON t.id = s.transaction_id
            WHERE {w} AND t.kind IN ('expense','refund') GROUP BY s.person COLLATE NOCASE
            ORDER BY amount DESC""", [bill],
    )]

    closed = [b for b in series if b["status"] == "closed" and b["bill"] < bill][-HISTORY:]
    previous = next((b for b in reversed(series) if b["bill"] < bill), None)
    average = round(sum(b["total"] for b in closed) / len(closed), 2) if closed else None

    due_day = _due_day(conn)
    due = _on_day(bill, due_day) if due_day else None
    closes, closes_estimated = _closing(conn, bill), False
    if not closes and due:
        # Ainda sem compra na fatura seguinte: usa a distância fechamento→vencimento da última fechada.
        last = next((b["bill"] for b in reversed(series) if b["bill"] < bill and b["status"] == "closed"), None)
        lc = _closing(conn, last) if last else None
        if lc and due_day:
            gap = date.fromisoformat(_on_day(last, due_day)) - date.fromisoformat(lc)
            closes, closes_estimated = (date.fromisoformat(due) - gap).isoformat(), True

    txs = reports.search_transactions_where(conn, f"{CARD} AND t.bill_date = ? AND t.kind <> 'bill_payment'", [bill])
    return {
        **empty, "bill": bill, "status": status, "due_date": due, "closes_on": closes,
        "closes_estimated": closes_estimated,
        "totals": totals, "others": round(totals["not_mine"] + totals["split_others"], 2),
        "previous": previous, "average": average, "average_of": len(closed),
        "by_category": by_category, "people": people, "transactions": txs,
    }
