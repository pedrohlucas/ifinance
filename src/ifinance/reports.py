from __future__ import annotations

import re
import sqlite3
from datetime import date
from typing import Any

# Regras de classificação: ver classify.py. Cada transação tem `kind` calculado uma vez (no sync ou
# numa edição manual) e gravado com índice; aqui as consultas só filtram por ele.
#  - Gasto   = expense − refund (estorno abate o gasto da sua categoria).
#  - Receita = income.
#  - Não contam: own_transfer, bill_payment, investment, card_funded (Pix no crédito, que já conta
#    pela compra no cartão), not_mine e duplicate (marcados pelo usuário), other.
#  Valores: na conta o débito vem negativo; no cartão vem positivo — por isso usamos ABS().
#  As consultas leem a view `tx` (categoria manual já aplicada).
from . import db  # noqa: E402
from .classify import OWN_TRANSFER_CATEGORIES, ensure as _ensure  # noqa: E402

EXPENSE_WHERE = "t.kind IN ('expense','refund')"
INCOME_WHERE = "t.kind = 'income'"
NOT_MINE_WHERE = "t.kind = 'not_mine'"
# Valor dividido com outras pessoas (tx_splits): só a sua parte conta; a dos outros vai para
# "de outras pessoas", junto com o que foi marcado como não sendo seu.
MY_SHARE = "COALESCE(t.my_share, 1)"
EXPENSE_VALUE = f"(CASE WHEN t.type='DEBIT' THEN ABS(t.amount) ELSE -ABS(t.amount) END) * {MY_SHARE}"
INCOME_VALUE = f"ABS(t.amount) * {MY_SHARE}"
OTHERS_OUT = (f"CASE WHEN {NOT_MINE_WHERE} AND t.type='DEBIT' THEN ABS(t.amount) "
              f"WHEN t.kind = 'expense' AND t.type='DEBIT' THEN ABS(t.amount) * (1 - {MY_SHARE}) END")
OTHERS_IN = (f"CASE WHEN {NOT_MINE_WHERE} AND t.type='CREDIT' THEN ABS(t.amount) "
             f"WHEN {INCOME_WHERE} THEN ABS(t.amount) * (1 - {MY_SHARE}) END")
OWN_TRANSFER_WHERE = "t.kind = 'own_transfer'"
KIND_SQL = "t.kind"
KINDS = ("expense", "income", "refund", "own_transfer", "bill_payment", "investment",
         "card_funded", "not_mine", "duplicate", "other")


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


def card_summary(conn: sqlite3.Connection, today: date | None = None) -> dict[str, Any]:
    """Separa o que é fatura atual do que são parcelas futuras.

    O `balance` do cartão na Pluggy é o limite usado inteiro (todas as parcelas futuras somadas),
    não a fatura do mês. Usamos `creditCardMetadata.billForecastDate` para agrupar por fatura:
    a fatura aberta é a mais antiga, a partir do mês atual, que ainda tem lançamentos pendentes; as
    seguintes são parcelas futuras. (Pendentes perdidos em faturas antigas já pagas são ignorados.)
    Sem esse metadado (outros conectores), cai no `balance`.
    """
    current = (today or date.today()).strftime("%Y-%m")
    cards = _rows(conn.execute(
        """SELECT a.id, a.name, a.balance,
                  json_extract(a.raw,'$.creditData.creditLimit') AS credit_limit,
                  json_extract(a.raw,'$.creditData.availableCreditLimit') AS available_credit,
                  json_extract(a.raw,'$.creditData.balanceDueDate') AS due_date
           FROM accounts a WHERE a.type='CREDIT'"""
    ))
    open_bill = future = limit = available = 0.0
    open_month: str | None = None
    for card in cards:
        bills = conn.execute(
            """SELECT t.bill_date AS bill,
                      SUM(CASE WHEN t.type='DEBIT' THEN ABS(t.amount) ELSE -ABS(t.amount) END) AS total,
                      SUM(t.status='PENDING') AS pending
               FROM transactions t
               WHERE t.account_id=? AND COALESCE(t.category,'') <> 'Credit card payment'
                 AND t.bill_date IS NOT NULL
               GROUP BY 1 ORDER BY 1""",
            (card["id"],),
        ).fetchall()
        pending = [b for b in bills if b["pending"] and b["bill"] >= current]
        if pending:
            open_bill += pending[0]["total"] or 0.0
            future += sum(b["total"] or 0.0 for b in pending[1:])
            m = pending[0]["bill"]
            open_month = m if open_month is None or m < open_month else open_month
        else:
            open_bill += card["balance"] or 0.0
        limit += card["credit_limit"] or 0.0
        available += card["available_credit"] or 0.0
    return {
        "open_bill": round(open_bill, 2),
        "open_bill_month": open_month,
        "future_installments": round(future, 2),
        "credit_limit": limit,
        "available_credit": available,
        "used_limit": round(sum(c["balance"] or 0.0 for c in cards), 2),
        "has_card": bool(cards),
    }


def net_worth(conn: sqlite3.Connection) -> dict[str, float]:
    """Patrimônio = contas + investimentos − fatura atual do cartão.
    Parcelas futuras ficam à parte (compromisso, não dívida vencida)."""
    cash = conn.execute("SELECT COALESCE(SUM(balance),0) FROM accounts WHERE type='BANK'").fetchone()[0]
    inv = conn.execute("SELECT COALESCE(SUM(balance),0) FROM investments").fetchone()[0]
    card = card_summary(conn)
    return {
        "cash": cash,
        "investments": inv,
        "credit_card_debt": card["open_bill"],
        "future_installments": card["future_installments"],
        "total": round(cash + inv - card["open_bill"], 2),
    }


def recent_transactions(conn: sqlite3.Connection, limit: int = 30) -> list[sqlite3.Row]:
    return conn.execute(
        """
        SELECT t.date, a.name AS account, t.description, t.amount, t.type, t.category
        FROM tx t JOIN accounts a ON a.id = t.account_id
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
    kind: str | None = None,  # um de KINDS ("expense" inclui estornos) ou "possible_duplicate"
    tag: str | None = None,
    limit: int = 50,
    offset: int = 0,
) -> dict[str, Any]:
    _ensure(conn)
    where, params = ["1=1"], []
    if month:
        where.append("t.month = ?"); params.append(month)
    if account_id:
        where.append("t.account_id = ?"); params.append(account_id)
    if category:
        where.append("COALESCE(t.category,'Sem categoria') = ?"); params.append(category)
    if q:
        where.append("t.description LIKE ?"); params.append(f"%{q}%")
    if tag:
        where.append("t.id IN (SELECT tt.transaction_id FROM tx_tags tt JOIN tags g ON g.id = tt.tag_id WHERE g.name = ?)")
        params.append(tag)
    if kind == "expense":
        where.append(EXPENSE_WHERE)
    elif kind == "possible_duplicate":
        where.append("t.dup_of IS NOT NULL")
    elif kind:
        where.append("t.kind = ?"); params.append(kind)
    w = " AND ".join(where)
    base = f"FROM tx t JOIN accounts a ON a.id = t.account_id JOIN items i ON i.id = a.item_id WHERE {w}"
    total = conn.execute(f"SELECT COUNT(*) {base}", params).fetchone()[0]
    rows = _rows(conn.execute(
        f"""
        SELECT t.id, t.day AS date, t.description, t.amount, t.type,
               COALESCE(t.category,'Sem categoria') AS category, t.status,
               t.bank_category, t.category_overridden, t.my_share,
               a.name AS account, a.type AS account_type, i.connector,
               t.kind, t.installment, t.installments, t.linked_id, t.dup_of AS duplicate_of, t.rule_id
        {base} ORDER BY t.date DESC, t.id LIMIT ? OFFSET ?
        """,
        [*params, limit, offset],
    ))
    tags = tags_for(conn, [r["id"] for r in rows])
    splits = splits_for(conn, rows)
    for row in rows:
        row["account"] = short_name(row["account"])
        row["category_overridden"] = bool(row["category_overridden"])
        row["tags"] = tags.get(row["id"], [])
        row["splits"] = splits.get(row["id"], [])
    return {"total": total, "results": rows}


def duplicates(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    """Possíveis duplicatas (mesma conta, tipo, valor e descrição em até 1 dia), da mais recente
    para a mais antiga, cada uma com a transação que ela parece repetir. Ainda contam nos totais:
    o usuário confirma (duplicate=True, sai dos cálculos) ou dispensa (not_duplicate=True)."""
    _ensure(conn)
    pairs = [(r[0], r[1]) for r in conn.execute(
        "SELECT id, dup_of FROM transactions WHERE dup_of IS NOT NULL ORDER BY day DESC, id")]
    by_id = {r["id"]: r for r in _by_ids(conn, list({x for p in pairs for x in p}))}
    return [{"transaction": by_id[a], "original": by_id[b]} for a, b in pairs if a in by_id and b in by_id]


def _by_ids(conn: sqlite3.Connection, ids: list[str]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for i in range(0, len(ids), 500):
        chunk = ids[i:i + 500]
        q = ",".join("?" * len(chunk))
        out += search_transactions_where(conn, f"t.id IN ({q})", chunk)
    return out


def search_transactions_where(conn: sqlite3.Connection, where: str, params: list[Any]) -> list[dict[str, Any]]:
    rows = _rows(conn.execute(
        f"""SELECT t.id, t.day AS date, t.description, t.amount, t.type,
                   COALESCE(t.category,'Sem categoria') AS category, t.status,
                   t.bank_category, t.category_overridden, t.my_share,
                   a.name AS account, a.type AS account_type, i.connector,
                   t.kind, t.installment, t.installments, t.linked_id, t.dup_of AS duplicate_of, t.rule_id
            FROM tx t JOIN accounts a ON a.id = t.account_id JOIN items i ON i.id = a.item_id
            WHERE {where} ORDER BY t.date DESC, t.id""",
        params,
    ))
    tags = tags_for(conn, [r["id"] for r in rows])
    splits = splits_for(conn, rows)
    for row in rows:
        row["account"] = short_name(row["account"])
        row["category_overridden"] = bool(row["category_overridden"])
        row["tags"] = tags.get(row["id"], [])
        row["splits"] = splits.get(row["id"], [])
    return rows


# --- edições manuais: categoria e tags --------------------------------------

def splits_for(conn: sqlite3.Connection, rows: list[dict[str, Any]]) -> dict[str, list[dict[str, Any]]]:
    """Divisão de cada transação em reais: [{person, amount}], maior parte primeiro."""
    amount = {r["id"]: abs(r["amount"]) for r in rows}
    out: dict[str, list[dict[str, Any]]] = {}
    ids = list(amount)
    for i in range(0, len(ids), 500):
        chunk = ids[i:i + 500]
        q = ",".join("?" * len(chunk))
        for r in conn.execute(
            f"SELECT transaction_id, person, share FROM tx_splits WHERE transaction_id IN ({q}) "
            "ORDER BY share DESC, person COLLATE NOCASE", chunk,
        ):
            out.setdefault(r[0], []).append({"person": r[1], "amount": round(amount[r[0]] * r[2], 2)})
    return out


def _merge_parts(parts: list[tuple[str, float]]) -> list[tuple[str, float]]:
    """Junta nomes repetidos (sem diferenciar maiúsculas) e descarta partes vazias."""
    merged: dict[str, tuple[str, float]] = {}
    for person, value in parts:
        name = person.strip().lstrip("#").strip()[:40]
        if not name or value <= 0:
            continue
        key = name.lower()
        prev = merged.get(key, (name, 0.0))
        merged[key] = (prev[0], prev[1] + value)
    return list(merged.values())


def _write_shares(conn: sqlite3.Connection, scope: list[str], shares: list[tuple[str, float]]) -> None:
    """Substitui a divisão de cada transação de `scope` pelas frações dadas ([] desfaz)."""
    conn.executemany("DELETE FROM tx_splits WHERE transaction_id=?", [(i,) for i in scope])
    conn.executemany(
        "INSERT INTO tx_splits(transaction_id, person, share) VALUES (?,?,?)",
        [(i, name, min(1.0, share)) for i in scope for name, share in shares],
    )
    db.refresh_shares(conn, scope)


def _set_split(conn: sqlite3.Connection, base_id: str, scope: list[str], parts: list[tuple[str, float]]) -> None:
    """Grava a divisão de `base_id` em reais e aplica as mesmas proporções a `scope`
    (ex.: todas as parcelas do empréstimo). Lista vazia desfaz a divisão."""
    base = abs(conn.execute("SELECT amount FROM transactions WHERE id=?", (base_id,)).fetchone()[0])
    merged = _merge_parts(parts)
    others = sum(v for _, v in merged)
    if base <= 0 or others > base + 0.005:
        raise ValueError(f"A parte dos outros (R$ {others:.2f}) passa do valor da transação (R$ {base:.2f}).")
    _write_shares(conn, scope, [(name, value / base) for name, value in merged])


def _set_split_shares(conn: sqlite3.Connection, scope: list[str], parts: list[tuple[str, float]]) -> None:
    """Divisão por fração (0..1) — a mesma para todas, qualquer que seja o valor de cada uma.
    Usada na seleção em lote (ex.: Mãe 50% de várias compras diferentes). Lista vazia desfaz."""
    merged = _merge_parts(parts)
    if sum(s for _, s in merged) > 1 + 1e-9:
        raise ValueError("A soma das partes dos outros passa de 100%.")
    _write_shares(conn, scope, merged)


def people_totals(conn: sqlite3.Connection, period: str | None = None) -> list[dict[str, Any]]:
    """Quanto de cada pessoa passou pelas suas contas no período, pelas divisões (tx_splits).
    `out` = parte dela em gastos seus (o que ela te deve); `in` = parte dela em entradas."""
    _ensure(conn)
    lo, hi = _period_range(period)
    rows = _rows(conn.execute(
        """SELECT s.person,
                  COUNT(*) AS count,
                  COALESCE(SUM(CASE WHEN t.type='DEBIT' THEN ABS(t.amount) * s.share
                                    ELSE -ABS(t.amount) * s.share END)
                           FILTER (WHERE t.kind IN ('expense','refund')), 0) AS owed,
                  COALESCE(SUM(ABS(t.amount) * s.share) FILTER (WHERE t.kind = 'income'), 0) AS received
           FROM tx_splits s JOIN transactions t ON t.id = s.transaction_id
           WHERE t.month BETWEEN ? AND ? AND t.kind IN ('expense','refund','income')
           GROUP BY s.person COLLATE NOCASE ORDER BY owed DESC""",
        (lo, hi),
    ))
    for r in rows:
        r["owed"] = round(r["owed"], 2)
        r["received"] = round(r["received"], 2)
    return rows


def tags_for(conn: sqlite3.Connection, tx_ids: list[str]) -> dict[str, list[str]]:
    out: dict[str, list[str]] = {}
    for i in range(0, len(tx_ids), 500):
        chunk = tx_ids[i:i + 500]
        q = ",".join("?" * len(chunk))
        for r in conn.execute(
            f"SELECT tt.transaction_id, g.name FROM tx_tags tt JOIN tags g ON g.id = tt.tag_id "
            f"WHERE tt.transaction_id IN ({q}) ORDER BY g.name COLLATE NOCASE", chunk,
        ):
            out.setdefault(r[0], []).append(r[1])
    return out


def _clean_tags(tags: list[str]) -> list[str]:
    seen: dict[str, str] = {}
    for n in tags:
        n = n.strip().lstrip("#").strip()[:40]
        if n:
            seen.setdefault(n.lower(), n)
    return list(seen.values())


def edit_transactions(
    conn: sqlite3.Connection,
    ids: list[str],
    category: str | None = None,
    reset_category: bool = False,
    tags: list[str] | None = None,
    add_tags: list[str] | None = None,
    not_mine: bool | None = None,
    same_description: bool = False,
    duplicate: bool | None = None,
    not_duplicate: bool | None = None,
    split: list[tuple[str, float]] | None = None,
    split_shares: list[tuple[str, float]] | None = None,
) -> int:
    """Edições manuais em uma ou várias transações.
    - split: divide o valor com outras pessoas [(nome, reais)]; a sua parte é o resto. [] desfaz.
    - split_shares: o mesmo, mas em frações (0..1) iguais para todas as transações (lote).
      Os reais valem para a primeira transação; nas demais (same_description) vale a mesma proporção.
    - category / reset_category: troca a categoria ou volta para a do banco;
    - not_mine: True marca como de outra pessoa (sai dos totais), False volta a contar;
    - duplicate: True confirma que é duplicada (sai dos totais), False desfaz;
    - not_duplicate: True dispensa o aviso de possível duplicata, False volta a avisar;
    - tags: substitui as tags; add_tags: acrescenta sem tirar as que já existem;
    - same_description: categoria e "não é minha" valem também para as outras transações com a
      mesma descrição (o mesmo Pix ou assinatura todo mês). Tags valem só para as escolhidas.
    Devolve quantas transações foram alteradas. KeyError se algum id não existe."""
    ids = list(dict.fromkeys(ids))
    if not ids:
        return 0
    q = ",".join("?" * len(ids))
    rows = conn.execute(f"SELECT id, payee FROM transactions WHERE id IN ({q})", ids).fetchall()
    if len(rows) != len(ids):
        raise KeyError(next(iter(set(ids) - {r["id"] for r in rows})))
    scope = ids
    if same_description:  # mesmo nome (normalizado: junta maiúsculas/acentos diferentes)
        payees = list({r["payee"] for r in rows if r["payee"]})
        if payees:
            dq = ",".join("?" * len(payees))
            scope = list(dict.fromkeys(
                ids + [r[0] for r in conn.execute(f"SELECT id FROM transactions WHERE payee IN ({dq})", payees)]
            ))
    touched: set[str] = set()
    if reset_category:
        conn.executemany("DELETE FROM tx_overrides WHERE transaction_id=?", [(i,) for i in scope])
        touched.update(scope)
    elif category:
        conn.executemany(
            "INSERT INTO tx_overrides VALUES (?,?) ON CONFLICT(transaction_id) DO UPDATE SET category=excluded.category",
            [(i, category) for i in scope],
        )
        # categoria igual à do banco não precisa de correção guardada
        conn.execute(
            "DELETE FROM tx_overrides WHERE transaction_id IN (SELECT o.transaction_id FROM tx_overrides o "
            "JOIN transactions t ON t.id = o.transaction_id WHERE o.category = t.category)"
        )
        touched.update(scope)
    if not_mine is True:
        conn.executemany(
            "INSERT INTO tx_excluded(transaction_id, reason) VALUES (?, 'not_mine') "
            "ON CONFLICT(transaction_id) DO UPDATE SET reason='not_mine'",
            [(i,) for i in scope],
        )
        touched.update(scope)
    elif not_mine is False:
        # grava "é minha" explicitamente: assim vence uma regra que diga o contrário
        conn.executemany(
            "INSERT INTO tx_excluded(transaction_id, reason) VALUES (?, 'mine') "
            "ON CONFLICT(transaction_id) DO UPDATE SET reason='mine' WHERE reason <> 'duplicate'",
            [(i,) for i in scope],
        )
        touched.update(scope)
    if duplicate is True:
        conn.executemany(
            "INSERT INTO tx_excluded(transaction_id, reason) VALUES (?, 'duplicate') "
            "ON CONFLICT(transaction_id) DO UPDATE SET reason='duplicate'",
            [(i,) for i in ids],
        )
        touched.update(ids)
    elif duplicate is False:
        conn.executemany("DELETE FROM tx_excluded WHERE transaction_id=? AND reason='duplicate'", [(i,) for i in ids])
        touched.update(ids)
    if not_duplicate is not None:
        conn.executemany(
            "INSERT INTO tx_flags(transaction_id, not_duplicate) VALUES (?, ?) "
            "ON CONFLICT(transaction_id) DO UPDATE SET not_duplicate=excluded.not_duplicate",
            [(i, int(not_duplicate)) for i in ids],
        )
        touched.update(ids)
    if split is not None:
        _set_split(conn, ids[0], scope, split)
        touched.update(scope)
    elif split_shares is not None:
        _set_split_shares(conn, scope, split_shares)
        touched.update(scope)
    if tags is not None or add_tags:
        names = _clean_tags(tags if tags is not None else add_tags or [])
        if tags is not None:
            conn.executemany("DELETE FROM tx_tags WHERE transaction_id=?", [(i,) for i in ids])
        for name in names:
            conn.execute("INSERT INTO tags(name) VALUES (?) ON CONFLICT(name) DO NOTHING", (name,))
            conn.executemany(
                "INSERT OR IGNORE INTO tx_tags SELECT ?, id FROM tags WHERE name = ?", [(i, name) for i in ids]
            )
        conn.execute("DELETE FROM tags WHERE id NOT IN (SELECT tag_id FROM tx_tags)")  # tag sem uso some
        touched.update(ids)
    if touched:  # mexeu, conferiu: sai da caixa de revisão
        conn.executemany("INSERT OR IGNORE INTO tx_reviewed(transaction_id) VALUES (?)", [(i,) for i in touched])
    conn.commit()
    if touched:
        _reclassify(conn)  # categoria e marcações mudam o kind (ex.: virou transferência própria)
    return len(touched)


def _reclassify(conn: sqlite3.Connection) -> None:
    from .classify import refresh
    refresh(conn)


def edit_transaction(conn: sqlite3.Connection, tx_id: str, category: str | None = None,
                     reset_category: bool = False, tags: list[str] | None = None,
                     same_description: bool = False, not_mine: bool | None = None,
                     duplicate: bool | None = None, not_duplicate: bool | None = None,
                     split: list[tuple[str, float]] | None = None) -> int:
    return edit_transactions(conn, [tx_id], category, reset_category, tags, None, not_mine, same_description,
                             duplicate, not_duplicate, split)


def tag_totals(conn: sqlite3.Connection, period: str | None = None) -> list[dict[str, Any]]:
    """Todas as tags, com gasto e receita no período ('AAAA' ou 'AAAA-MM'; None = sempre).
    Usa as mesmas regras do resumo: transferência entre contas, fatura e investimento não contam.
    not_mine_out/in: o que foi marcado "de outra pessoa" (ex.: #mãe = quanto foi dela)."""
    _ensure(conn)
    lo, hi = _period_range(period)
    rows = _rows(conn.execute(
        f"""SELECT g.name,
                   COUNT(t.id) AS count,
                   COALESCE(SUM(CASE WHEN {EXPENSE_WHERE} THEN {EXPENSE_VALUE} END), 0) AS expenses,
                   COALESCE(SUM(CASE WHEN {INCOME_WHERE} THEN {INCOME_VALUE} END), 0) AS income,
                   COALESCE(SUM({OTHERS_OUT}), 0) AS not_mine_out,
                   COALESCE(SUM({OTHERS_IN}), 0) AS not_mine_in
            FROM tags g
            JOIN tx_tags tt ON tt.tag_id = g.id
            LEFT JOIN tx t ON t.id = tt.transaction_id AND t.month BETWEEN ? AND ?
            GROUP BY g.id ORDER BY expenses + not_mine_out DESC, g.name COLLATE NOCASE""",
        (lo, hi),
    ))
    for r in rows:
        for k in ("expenses", "income", "not_mine_out", "not_mine_in"):
            r[k] = round(r[k], 2)
    return rows


def categories(conn: sqlite3.Connection) -> list[str]:
    return [r[0] for r in conn.execute(
        "SELECT DISTINCT COALESCE(category,'Sem categoria') FROM tx ORDER BY 1"
    )]


def _period_range(period: str | None) -> tuple[str, str]:
    """'AAAA' -> ('AAAA-01','AAAA-12'); 'AAAA-MM' -> (mês, mês); None -> tudo."""
    if not period:
        return "0000-00", "9999-99"
    if len(period) == 4:
        return f"{period}-01", f"{period}-12"
    return period, period


def _month_totals(conn: sqlite3.Connection, lo: str, hi: str) -> dict[str, dict[str, float]]:
    """Receita, gasto e "não é minha" por mês entre lo e hi (AAAA-MM), numa consulta só."""
    _ensure(conn)
    out: dict[str, dict[str, float]] = {}
    for r in conn.execute(
        f"""SELECT t.month,
                   COALESCE(SUM(CASE WHEN {EXPENSE_WHERE} THEN {EXPENSE_VALUE} END),0) AS expenses,
                   COALESCE(SUM(CASE WHEN {INCOME_WHERE} THEN {INCOME_VALUE} END),0) AS income,
                   COALESCE(SUM({OTHERS_OUT}),0) AS not_mine_out,
                   COALESCE(SUM({OTHERS_IN}),0) AS not_mine_in
            FROM transactions t WHERE t.month BETWEEN ? AND ? GROUP BY t.month""",
        (lo, hi),
    ):
        out[r["month"]] = {
            "income": r["income"], "expenses": r["expenses"], "net": r["income"] - r["expenses"],
            "not_mine_out": round(r["not_mine_out"], 2),  # saiu da sua conta/cartão, mas era de outra pessoa
            "not_mine_in": round(r["not_mine_in"], 2),    # entrou, mas era de outra pessoa
        }
    return out


_ZERO = {"income": 0.0, "expenses": 0.0, "net": 0.0, "not_mine_out": 0.0, "not_mine_in": 0.0}


def monthly_summary(conn: sqlite3.Connection, month: str) -> dict[str, Any]:
    """Resumo de um mês (YYYY-MM)."""
    totals = _month_totals(conn, month, month).get(month, _ZERO)
    by_category = conn.execute(
        f"""
        SELECT COALESCE(t.category,'Sem categoria') AS category, SUM({EXPENSE_VALUE}) AS total
        FROM tx t WHERE {EXPENSE_WHERE} AND t.month = ?
        GROUP BY 1 HAVING total > 0.005 ORDER BY total DESC
        """,
        (month,),
    ).fetchall()
    return {"month": month, **totals, "by_category": [(r["category"], r["total"]) for r in by_category]}


def _shift_month(month: str, delta: int) -> str:
    y, m = map(int, month.split("-"))
    idx = y * 12 + (m - 1) + delta
    return f"{idx // 12:04d}-{idx % 12 + 1:02d}"


def monthly_series(conn: sqlite3.Connection, end_month: str | None = None, months: int = 12) -> list[dict[str, Any]]:
    end_month = end_month or date.today().strftime("%Y-%m")
    start = _shift_month(end_month, -(months - 1))
    totals = _month_totals(conn, start, end_month)
    keys = [_shift_month(end_month, -i) for i in range(months - 1, -1, -1)]
    return [{"month": m, **totals.get(m, _ZERO)} for m in keys]


def available_months(conn: sqlite3.Connection) -> list[str]:
    return [r[0] for r in conn.execute(
        "SELECT DISTINCT month FROM transactions WHERE month IS NOT NULL ORDER BY 1 DESC"
    )]


def daily_cashflow(conn: sqlite3.Connection, month: str) -> dict[str, Any]:
    """Entradas e saídas de cada dia do mês (mesmas regras do resumo) + resultado acumulado.
    Contagens por dia permitem ao frontend separar "até hoje" de "agendado" (parcelas futuras)."""
    import calendar

    _ensure(conn)
    y, m = map(int, month.split("-"))
    outs: dict[str, tuple[float, int]] = {}
    ins: dict[str, tuple[float, int]] = {}
    for r in conn.execute(
        f"""SELECT t.day,
                   SUM(CASE WHEN {EXPENSE_WHERE} THEN {EXPENSE_VALUE} END),
                   SUM({EXPENSE_WHERE} AND t.type='DEBIT'),
                   SUM(CASE WHEN {INCOME_WHERE} THEN {INCOME_VALUE} END),
                   SUM({INCOME_WHERE})
            FROM transactions t WHERE t.month = ? GROUP BY t.day""",
        (month,),
    ):
        outs[r[0]] = (r[1] or 0.0, r[2] or 0)
        ins[r[0]] = (r[3] or 0.0, r[4] or 0)

    days, running = [], 0.0
    for d in range(1, calendar.monthrange(y, m)[1] + 1):
        key = f"{month}-{d:02d}"
        inc, inc_n = ins.get(key, (0.0, 0))
        exp, exp_n = outs.get(key, (0.0, 0))
        running += inc - exp
        days.append({
            "date": key, "income": inc, "expenses": exp,
            "income_count": inc_n, "expense_count": exp_n,
            "cumulative": round(running, 2),
        })
    return {"month": month, "days": days}


def year_report(conn: sqlite3.Connection, year: int, top: int = 10) -> dict[str, Any]:
    """Visão do ano: receita/gasto por mês, gasto por categoria × mês e maiores gastos.
    Mesmas regras do resumo mensal, para os números baterem com a Visão geral."""
    lo, hi = _period_range(str(year))
    totals = _month_totals(conn, lo, hi)
    series = [{"month": m, **totals.get(m, _ZERO)} for m in (f"{year}-{i:02d}" for i in range(1, 13))]

    cells = conn.execute(
        f"""SELECT COALESCE(t.category,'Sem categoria') AS category, t.month AS m,
                   SUM({EXPENSE_VALUE}) AS total
            FROM tx t WHERE {EXPENSE_WHERE} AND t.month BETWEEN ? AND ? GROUP BY 1, 2""",
        (lo, hi),
    ).fetchall()
    by_cat: dict[str, list[float]] = {}
    for r in cells:
        by_cat.setdefault(r["category"], [0.0] * 12)[int(r["m"][5:7]) - 1] = round(r["total"] or 0.0, 2)
    categories = sorted(
        ({"category": c, "months": v, "total": round(sum(v), 2)} for c, v in by_cat.items()),
        key=lambda c: c["total"], reverse=True,
    )
    categories = [c for c in categories if c["total"] > 0.005]

    biggest = _rows(conn.execute(
        f"""SELECT MAX(t.description) AS description, COUNT(*) AS count, SUM({EXPENSE_VALUE}) AS total,
                   MAX(ABS(t.amount)) AS largest, MAX(t.day) AS last_date,
                   (SELECT COALESCE(t2.category,'Sem categoria') FROM tx t2 WHERE t2.payee = t.payee
                    ORDER BY t2.date DESC LIMIT 1) AS category
            FROM tx t WHERE {EXPENSE_WHERE} AND t.type='DEBIT' AND t.month BETWEEN ? AND ?
              AND COALESCE(t.payee,'') <> ''
            GROUP BY t.payee ORDER BY total DESC LIMIT ?""",
        (lo, hi, top),
    ))
    for row in biggest:
        row["total"] = round(row["total"], 2)
    return {"year": year, "months": series, "categories": categories, "biggest": biggest}


# --- planejamento de compra ---------------------------------------------------

_INSTALLMENT_SUFFIX = re.compile(r"\s+\d{1,2}/\d{1,2}$")


def plan(conn: sqlite3.Connection, ahead: int = 12, base: int = 3, today: date | None = None) -> dict[str, Any]:
    """Base para simular uma compra parcelada nos próximos `ahead` meses.

    - renda e gasto "do dia a dia" = média dos `base` últimos meses fechados; o dia a dia é o gasto
      sem parcelas (que entram à parte, mês a mês, pelo que já está agendado);
    - parcelas já assumidas por mês futuro, pelo mês da fatura (bill_date): no cartão, `month` não
      avança junto com as parcelas, a fatura sim; só a sua parte;
    - parcelamentos em andamento: valor por mês e em que fatura acabam;
    - limite disponível do cartão (uma compra parcelada ocupa o valor total do limite).
    """
    _ensure(conn)
    current = (today or date.today()).strftime("%Y-%m")
    closed = [_shift_month(current, -i) for i in range(base, 0, -1)]
    future = [_shift_month(current, i) for i in range(1, ahead + 1)]
    bill_month = "COALESCE(substr(t.bill_date,1,7), t.month)"
    is_inst = "COALESCE(t.installments,1) > 1"

    # médias dos meses fechados: renda, gasto total, gasto sem parcelas; parcelas pela fatura
    totals = _month_totals(conn, closed[0], closed[-1])
    used = [m for m in closed if m in totals and (totals[m]["income"] or totals[m]["expenses"])]
    n = len(used) or 1
    daily = {r[0]: r[1] or 0.0 for r in conn.execute(
        f"""SELECT t.month, SUM({EXPENSE_VALUE}) FROM transactions t
            WHERE {EXPENSE_WHERE} AND NOT {is_inst} AND t.month BETWEEN ? AND ? GROUP BY t.month""",
        (closed[0], closed[-1]),
    )}
    inst = {r[0]: (r[1] or 0.0, r[2]) for r in conn.execute(
        f"""SELECT {bill_month} AS bm, SUM({EXPENSE_VALUE}), COUNT(*) FROM transactions t
            WHERE {EXPENSE_WHERE} AND {is_inst} AND {bill_month} BETWEEN ? AND ? GROUP BY bm""",
        (closed[0], future[-1]),
    )}
    avg = lambda xs: sum(xs) / n  # noqa: E731

    # parcelamentos em andamento: parcelas de faturas futuras, agrupadas pela descrição sem o "3/5"
    groups: dict[str, dict[str, Any]] = {}
    for r in conn.execute(
        f"""SELECT t.description, {bill_month} AS bm, {EXPENSE_VALUE} AS value, t.installments
            FROM transactions t
            WHERE {EXPENSE_WHERE} AND {is_inst} AND {bill_month} BETWEEN ? AND ? ORDER BY bm""",
        (future[0], future[-1]),
    ):
        name = _INSTALLMENT_SUFFIX.sub("", r["description"] or "").strip() or "Sem descrição"
        # mesma loja pode ter duas compras parceladas: separa por nº de parcelas e valor
        key = f"{name}|{r['installments']}|{round(r['value'])}"  # centavos variam entre parcelas
        g = groups.setdefault(key, {"description": name, "monthly": 0.0, "last_month": r["bm"],
                                    "remaining": 0, "total_left": 0.0, "of": r["installments"]})
        g["remaining"] += 1
        g["total_left"] += r["value"]
        g["last_month"] = max(g["last_month"], r["bm"])
        g["monthly"] = max(g["monthly"], r["value"])
    plans = sorted(groups.values(), key=lambda g: (-g["monthly"], g["last_month"]))
    for g in plans:
        g["monthly"] = round(g["monthly"], 2)
        g["total_left"] = round(g["total_left"], 2)

    card = card_summary(conn)
    return {
        "current_month": current,
        "base_months": used,
        "avg_income": round(avg(totals[m]["income"] for m in used), 2),
        "avg_expenses": round(avg(totals[m]["expenses"] for m in used), 2),
        "avg_installments": round(avg(inst.get(m, (0.0, 0))[0] for m in used), 2),
        "avg_daily": round(avg(daily.get(m, 0.0) for m in used), 2),
        "months": [
            {"month": m, "installments": round(inst.get(m, (0.0, 0))[0], 2), "count": inst.get(m, (0.0, 0))[1]}
            for m in future
        ],
        "plans": plans,
        "credit_limit": card["credit_limit"],
        "available_credit": card["available_credit"],
        "has_card": card["has_card"],
    }
