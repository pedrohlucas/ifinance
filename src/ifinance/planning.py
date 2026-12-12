"""Organizar e planejar: regras automáticas, caixa de revisão, acerto de contas com pessoas,
orçamento por categoria, meta da reserva de emergência e assinaturas.

Usa as mesmas regras de valor dos relatórios (reports.EXPENSE_VALUE etc.), para os números baterem
com a Visão geral e o Ano.
"""
from __future__ import annotations

import sqlite3
import statistics
from datetime import date, timedelta
from typing import Any

from . import classify, reports
from .names import payee_key
from .reports import EXPENSE_VALUE, EXPENSE_WHERE, MY_SHARE, _ensure, _rows, _shift_month

RULE_MIN_LEN = 3


# --- regras automáticas -----------------------------------------------------

def list_rules(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    _ensure(conn)
    return _rows(conn.execute(
        """SELECT r.id, r.label, r.pattern, r.category, r.owner, r.created,
                  (SELECT COUNT(*) FROM transactions t WHERE t.rule_id = r.id) AS matches
           FROM rules r ORDER BY r.label COLLATE NOCASE"""
    ))


def preview_rule(conn: sqlite3.Connection, text: str, limit: int = 6) -> dict[str, Any]:
    """Quantas transações uma regra com esse texto pegaria, e com quais nomes."""
    pattern = payee_key(text)
    if len(pattern) < RULE_MIN_LEN:
        return {"pattern": pattern, "count": 0, "names": []}
    like = f"%{pattern}%"  # payee_key já tirou % e _
    count = conn.execute("SELECT COUNT(*) FROM transactions WHERE payee LIKE ?", (like,)).fetchone()[0]
    names = _rows(conn.execute(
        """SELECT MAX(description) AS name, COUNT(*) AS count FROM transactions
           WHERE payee LIKE ? GROUP BY payee ORDER BY count DESC LIMIT ?""",
        (like, limit),
    ))
    return {"pattern": pattern, "count": count, "names": names}


def create_rule(conn: sqlite3.Connection, label: str, category: str | None, owner: str | None) -> dict[str, Any]:
    """Cria (ou substitui, se o texto for o mesmo) uma regra e aplica a todas as transações que ela pega,
    inclusive as que você já tinha mexido à mão: a regra é uma decisão nova para todas.
    ValueError se o texto for curto demais ou a regra não fizer nada."""
    pattern = payee_key(label)
    if len(pattern) < RULE_MIN_LEN:
        raise ValueError(f"Escreva pelo menos {RULE_MIN_LEN} letras do nome.")
    if owner not in (None, "mine", "not_mine"):
        raise ValueError("owner deve ser 'mine' ou 'not_mine'.")
    if not category and not owner:
        raise ValueError("Escolha uma categoria ou de quem é.")
    rule_id = conn.execute(
        """INSERT INTO rules(pattern, label, category, owner) VALUES (?,?,?,?)
           ON CONFLICT(pattern) DO UPDATE SET label=excluded.label, category=excluded.category,
                                              owner=excluded.owner
           RETURNING id""",
        (pattern, label.strip()[:80], category or None, owner),
    ).fetchone()[0]
    classify.refresh(conn)  # grava rule_id nas transações que casam
    matched = "SELECT id FROM transactions WHERE rule_id = ?"
    if category:
        conn.execute(f"DELETE FROM tx_overrides WHERE transaction_id IN ({matched})", (rule_id,))
    if owner:  # "de quem é" manual nas que a regra pega dá lugar à regra (duplicada continua duplicada)
        conn.execute(
            f"DELETE FROM tx_excluded WHERE reason IN ('mine','not_mine') AND transaction_id IN ({matched})",
            (rule_id,),
        )
    conn.execute(f"INSERT OR IGNORE INTO tx_reviewed(transaction_id) {matched}", (rule_id,))
    conn.commit()
    classify.refresh(conn)
    return next(r for r in list_rules(conn) if r["id"] == rule_id)


def delete_rule(conn: sqlite3.Connection, rule_id: int) -> bool:
    gone = conn.execute("DELETE FROM rules WHERE id=?", (rule_id,)).rowcount > 0
    conn.commit()
    if gone:
        classify.refresh(conn)
    return gone


# --- caixa de revisão -------------------------------------------------------

_REVIEW_WHERE = ("t.kind IN ('expense','refund','income','not_mine') AND t.rule_id IS NULL "
                 "AND t.id NOT IN (SELECT transaction_id FROM tx_reviewed)")


def review_queue(conn: sqlite3.Connection, limit: int = 20, today: date | None = None) -> dict[str, Any]:
    """Transações que contam (ou que você tirou) e ainda não foram conferidas, mais novas primeiro.
    As que uma regra já decidiu não entram, nem parcelas com data futura (ainda não aconteceram)."""
    _ensure(conn)
    where = f"{_REVIEW_WHERE} AND t.day <= ?"
    day = (today or date.today()).isoformat()
    total = conn.execute(f"SELECT COUNT(*) FROM transactions t WHERE {where}", (day,)).fetchone()[0]
    ids = [r[0] for r in conn.execute(
        f"SELECT t.id FROM transactions t WHERE {where} ORDER BY t.date DESC, t.id LIMIT ?", (day, limit)
    )]
    oldest = conn.execute(f"SELECT MIN(t.day) FROM transactions t WHERE {where}", (day,)).fetchone()[0]
    return {"total": total, "oldest": oldest, "results": reports._by_ids(conn, ids)}


def mark_reviewed(conn: sqlite3.Connection, ids: list[str] | None = None, reviewed: bool = True,
                  before: str | None = None) -> int:
    """Marca (ou desmarca) como conferidas: as `ids`, ou todas da fila com data anterior a `before`."""
    if before:
        _ensure(conn)
        ids = [r[0] for r in conn.execute(
            f"SELECT t.id FROM transactions t WHERE {_REVIEW_WHERE} AND t.day < ?", (before,)
        )]
    ids = list(dict.fromkeys(ids or []))
    if reviewed:
        conn.executemany("INSERT OR IGNORE INTO tx_reviewed(transaction_id) VALUES (?)", [(i,) for i in ids])
    else:
        conn.executemany("DELETE FROM tx_reviewed WHERE transaction_id=?", [(i,) for i in ids])
    conn.commit()
    return len(ids)


# --- acerto de contas -------------------------------------------------------

def settle(conn: sqlite3.Connection, today: date | None = None) -> dict[str, Any]:
    """Saldo com cada pessoa das divisões, desde sempre.
    saldo = parte dela nos seus gastos − parte dela no que entrou para você − o que ela já te pagou
            + o que você pagou a ela. Positivo: ela te deve; negativo: você deve a ela."""
    _ensure(conn)
    today = today or date.today()
    people: dict[str, dict[str, Any]] = {}

    def person(name: str) -> dict[str, Any]:
        return people.setdefault(name.casefold(), {
            "person": name, "owed": 0.0, "received": 0.0, "paid": 0.0, "you_paid": 0.0, "count": 0, "payments": [],
        })

    for r in conn.execute(
        """SELECT MIN(s.person) AS person, COUNT(*) AS count,
                  COALESCE(SUM(CASE WHEN t.type='DEBIT' THEN ABS(t.amount) * s.share
                                    ELSE -ABS(t.amount) * s.share END)
                           FILTER (WHERE t.kind IN ('expense','refund')), 0) AS owed,
                  COALESCE(SUM(ABS(t.amount) * s.share) FILTER (WHERE t.kind = 'income'), 0) AS received
           FROM tx_splits s JOIN transactions t ON t.id = s.transaction_id
           WHERE t.kind IN ('expense','refund','income')
           GROUP BY s.person COLLATE NOCASE"""
    ):
        p = person(r["person"])
        p["owed"], p["received"], p["count"] = r["owed"], r["received"], r["count"]
    for r in _rows(conn.execute(
        """SELECT p.id, p.person, p.amount, p.day, p.transaction_id, p.note, t.description
           FROM person_payments p LEFT JOIN transactions t ON t.id = p.transaction_id
           ORDER BY p.day DESC, p.id DESC"""
    )):
        p = person(r["person"])
        if r["amount"] > 0:
            p["paid"] += r["amount"]
        else:
            p["you_paid"] += -r["amount"]
        p["payments"].append(r)
    out = []
    for p in people.values():
        for k in ("owed", "received", "paid", "you_paid"):
            p[k] = round(p[k], 2)
        p["balance"] = round(p["owed"] - p["received"] - p["paid"] + p["you_paid"], 2)
        out.append(p)
    out.sort(key=lambda p: -abs(p["balance"]))

    # entradas recentes que podem ser alguém te pagando (para ligar ao pagamento)
    linked = "SELECT transaction_id FROM person_payments WHERE transaction_id IS NOT NULL"
    ids = [r[0] for r in conn.execute(
        f"""SELECT t.id FROM transactions t JOIN accounts a ON a.id = t.account_id
            WHERE a.type = 'BANK' AND t.type = 'CREDIT' AND t.kind IN ('income','not_mine')
              AND t.day >= ? AND t.id NOT IN ({linked})
            ORDER BY t.date DESC LIMIT 30""",
        ((today - timedelta(days=120)).isoformat(),),
    )]
    return {"people": out, "incoming": reports._by_ids(conn, ids)}


def add_payment(conn: sqlite3.Connection, person: str, amount: float | None = None, day: str | None = None,
                transaction_id: str | None = None, note: str | None = None) -> int:
    """Registra um pagamento. Ligado a uma entrada (Pix recebido), usa o valor e a data dela e tira
    essa entrada da sua receita: era a pessoa devolvendo a parte dela, não dinheiro novo.
    ValueError se faltar pessoa/valor; KeyError se a transação não existe."""
    person = (person or "").strip()[:60]
    if not person:
        raise ValueError("Diga quem pagou.")
    if transaction_id:
        tx = conn.execute("SELECT amount, day FROM transactions WHERE id=?", (transaction_id,)).fetchone()
        if tx is None:
            raise KeyError(transaction_id)
        amount = amount if amount else abs(tx["amount"])
        day = day or tx["day"]
    if not amount:
        raise ValueError("Informe o valor.")
    day = day or date.today().isoformat()
    try:
        pid = conn.execute(
            "INSERT INTO person_payments(person, amount, day, transaction_id, note) VALUES (?,?,?,?,?) RETURNING id",
            (person, round(amount, 2), day, transaction_id, (note or "").strip()[:120] or None),
        ).fetchone()[0]
    except sqlite3.IntegrityError:
        raise ValueError("Essa entrada já está ligada a um pagamento.") from None
    conn.commit()
    if transaction_id:
        reports.edit_transactions(conn, [transaction_id], not_mine=True)
    return pid


def delete_payment(conn: sqlite3.Connection, payment_id: int) -> bool:
    row = conn.execute("SELECT transaction_id FROM person_payments WHERE id=?", (payment_id,)).fetchone()
    if row is None:
        return False
    conn.execute("DELETE FROM person_payments WHERE id=?", (payment_id,))
    if row[0]:  # a entrada volta a contar como sua
        conn.execute("DELETE FROM tx_excluded WHERE transaction_id=? AND reason='not_mine'", (row[0],))
    conn.commit()
    classify.refresh(conn)
    return True


# --- orçamento por categoria --------------------------------------------------

def budgets(conn: sqlite3.Connection, month: str, base: int = 3) -> dict[str, Any]:
    """Teto de cada categoria no mês, quanto já foi e a média dos `base` meses anteriores (sugestão)."""
    _ensure(conn)
    lo, hi = _shift_month(month, -base), _shift_month(month, -1)
    spent = {r[0]: r[1] or 0.0 for r in conn.execute(
        f"""SELECT COALESCE(t.category,'Sem categoria'), SUM({EXPENSE_VALUE}) FROM tx t
            WHERE {EXPENSE_WHERE} AND t.month = ? GROUP BY 1""", (month,))}
    past = {r[0]: (r[1] or 0.0) / base for r in conn.execute(
        f"""SELECT COALESCE(t.category,'Sem categoria'), SUM({EXPENSE_VALUE}) FROM tx t
            WHERE {EXPENSE_WHERE} AND t.month BETWEEN ? AND ? GROUP BY 1""", (lo, hi))}
    limits = {r[0]: r[1] for r in conn.execute("SELECT category, amount FROM budgets")}
    cats = set(limits) | {c for c, v in spent.items() if v > 0.005} | {c for c, v in past.items() if v > 0.005}
    items = [{"category": c, "amount": limits.get(c), "spent": round(max(0.0, spent.get(c, 0.0)), 2),
              "avg": round(max(0.0, past.get(c, 0.0)), 2)} for c in cats]
    items.sort(key=lambda i: (i["amount"] is None, -(i["spent"] / i["amount"]) if i["amount"] else -i["avg"]))
    with_budget = [i for i in items if i["amount"]]
    return {
        "month": month,
        "items": items,
        "total_budget": round(sum(i["amount"] for i in with_budget), 2),
        "total_spent": round(sum(i["spent"] for i in with_budget), 2),
    }


def set_budget(conn: sqlite3.Connection, category: str, amount: float | None) -> None:
    if not category:
        raise ValueError("Escolha a categoria.")
    if amount is None or amount <= 0:
        conn.execute("DELETE FROM budgets WHERE category=?", (category,))
    else:
        conn.execute(
            "INSERT INTO budgets VALUES (?,?) ON CONFLICT(category) DO UPDATE SET amount=excluded.amount",
            (category, round(amount, 2)),
        )
    conn.commit()


# --- meta da reserva de emergência --------------------------------------------

def _setting(conn: sqlite3.Connection, key: str, default: str) -> str:
    row = conn.execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
    return row[0] if row else default


def reserve_goal(conn: sqlite3.Connection, today: date | None = None, base: int = 3) -> dict[str, Any]:
    """Quanto guardar por mês para a reserva cobrir N meses de gastos até a data escolhida."""
    from .portfolio import positions

    _ensure(conn)
    today = today or date.today()
    current = today.strftime("%Y-%m")
    target_months = float(_setting(conn, "reserve_months", "3"))
    deadline = _setting(conn, "reserve_deadline", _shift_month(current, 12))
    closed = [_shift_month(current, -i) for i in range(base, 0, -1)]
    totals = reports._month_totals(conn, closed[0], closed[-1])
    used = [m for m in closed if m in totals and (totals[m]["income"] or totals[m]["expenses"])]
    n = len(used) or 1
    monthly_expenses = sum(totals[m]["expenses"] for m in used) / n
    monthly_left = sum(totals[m]["income"] - totals[m]["expenses"] for m in used) / n
    saved = sum(p["net"] for p in positions(conn, today))
    target = target_months * monthly_expenses
    missing = max(0.0, target - saved)
    y, m = int(deadline[:4]), int(deadline[5:7])
    months_left = max(1, (y - today.year) * 12 + (m - today.month))
    return {
        "target_months": target_months,
        "deadline": deadline,
        "monthly_expenses": round(monthly_expenses, 2),
        "monthly_left": round(monthly_left, 2),  # sobra média hoje (renda − gasto)
        "saved": round(saved, 2),
        "target": round(target, 2),
        "missing": round(missing, 2),
        "months_left": months_left,
        "per_month": round(missing / months_left, 2),
        "covered_months": round(saved / monthly_expenses, 1) if monthly_expenses else None,
        "base_months": used,
    }


def set_reserve_goal(conn: sqlite3.Connection, target_months: float, deadline: str) -> None:
    if not 0.5 <= target_months <= 24:
        raise ValueError("A meta deve ficar entre 0,5 e 24 meses de gastos.")
    if len(deadline) != 7 or deadline[4] != "-":
        raise ValueError("Prazo no formato AAAA-MM.")
    conn.executemany(
        "INSERT INTO settings VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        [("reserve_months", str(target_months)), ("reserve_deadline", deadline)],
    )
    conn.commit()


# --- assinaturas ----------------------------------------------------------------

# Pix e transferências repetidos são pessoas (cabeleireiro, família), não assinaturas.
_NOT_SUBSCRIPTION_OPS = ("PIX", "TRANSFERENCIA_MESMA_INSTITUICAO", "OPERACAO_CREDITO", "TED")


def subscriptions(conn: sqlite3.Connection, today: date | None = None, months: int = 6) -> dict[str, Any]:
    """Cobranças que se repetem todo mês com valor parecido (streaming, apps, academia…).
    Critério: aparece em 3+ meses dos últimos `months`, no máximo ~1 vez por mês, e 75% das
    cobranças ficam a até 35% do valor típico. Pix/TED ficam de fora (são pessoas)."""
    _ensure(conn)
    today = today or date.today()
    current = today.strftime("%Y-%m")
    lo = _shift_month(current, -months)
    ops = ",".join("?" * len(_NOT_SUBSCRIPTION_OPS))
    groups: dict[str, list[dict[str, Any]]] = {}
    for r in _rows(conn.execute(
        f"""SELECT t.payee, t.description, t.day, t.month, ABS(t.amount) * {MY_SHARE} AS value,
                   COALESCE(t.category,'Sem categoria') AS category
            FROM tx t
            WHERE t.kind = 'expense' AND t.type = 'DEBIT' AND COALESCE(t.installments,1) <= 1
              AND COALESCE(t.op_type,'') NOT IN ({ops}) AND t.month BETWEEN ? AND ?
              AND COALESCE(t.payee,'') <> ''
            ORDER BY t.day""",
        (*_NOT_SUBSCRIPTION_OPS, lo, current),
    )):
        groups.setdefault(r["payee"], []).append(r)

    out = []
    for payee, all_charges in groups.items():
        # a mesma loja pode cobrar valores diferentes (Apple: iCloud R$ 5,90 + compras avulsas);
        # cada valor que se repete é uma assinatura candidata
        for charges in _amount_clusters(all_charges):
            per_month: dict[str, int] = {}
            for c in charges:
                per_month[c["month"]] = per_month.get(c["month"], 0) + 1
            seen_months = sorted(per_month)
            # ~1 cobrança por mês (um mês esquisito não derruba; corrida de app várias vezes/mês sim)
            if len(seen_months) < 3 or statistics.median(per_month.values()) > 1.5:
                continue
            typical = statistics.median(c["value"] for c in charges)
            if typical < 3:
                continue
            last = charges[-1]
            days_since = (today - date.fromisoformat(last["day"])).days
            out.append(_subscription(payee, charges, typical, len(seen_months), days_since))
    out.sort(key=lambda s: (not s["active"], -s["monthly"]))
    active = [s for s in out if s["active"]]
    return {
        "items": out,
        "monthly_total": round(sum(s["monthly"] for s in active), 2),
        "yearly_total": round(sum(s["yearly"] for s in active), 2),
    }


def _amount_clusters(charges: list[dict[str, Any]], tolerance: float = 0.2) -> list[list[dict[str, Any]]]:
    """Agrupa cobranças por valor parecido (até 20% de diferença), mantendo a ordem por data."""
    clusters: list[list[dict[str, Any]]] = []
    for c in sorted(charges, key=lambda c: c["value"]):
        if clusters and c["value"] <= clusters[-1][0]["value"] * (1 + tolerance):
            clusters[-1].append(c)
        else:
            clusters.append([c])
    return [sorted(cl, key=lambda c: c["day"]) for cl in clusters]


def _subscription(payee: str, charges: list[dict[str, Any]], typical: float, months: int, days_since: int) -> dict[str, Any]:
    last = charges[-1]
    return {
        "payee": f"{payee}|{round(typical)}",
        "name": last["description"],
        "category": last["category"],
        "monthly": round(typical, 2),
        "yearly": round(typical * 12, 2),
        "last_amount": round(last["value"], 2),
        "last_date": last["day"],
        "months": months,
        "active": days_since <= 40,
    }
