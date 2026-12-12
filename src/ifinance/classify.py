"""Classificação de cada transação, calculada uma vez e gravada em `transactions.kind`.

Antes cada consulta recalculava isso em SQL, com um EXISTS correlacionado (cada débito procurava
o pagamento de fatura correspondente varrendo a tabela inteira: O(n²)). Aqui é uma passada em
Python com dicionários, rodada quando os dados mudam (sync, edição manual) — e as consultas só
filtram por `kind`, com índice.

kind:
  not_mine / duplicate  usuário tirou dos cálculos (tx_excluded) — vale mais que qualquer regra
  own_transfer          transferência entre contas próprias
  bill_payment          pagamento de fatura (no cartão, ou o débito na conta que paga a fatura)
  investment            aplicação/resgate
  card_funded           Pix no crédito: o débito na conta que gasta o dinheiro que o cartão
                        acabou de colocar lá. O gasto real é a compra no cartão; contar o Pix
                        também dobraria o valor.
  refund                estorno (abate o gasto)
  expense / income      gasto / receita
  other                 resto (ex.: crédito no cartão que não é estorno nem pagamento)

`dup_of`: possível duplicata — mesma conta, tipo, valor e descrição em até 1 dia. NÃO sai dos
totais sozinha (os casos reais vistos eram compras repetidas de verdade, com IDs diferentes no
banco); fica listada em /api/duplicates para o usuário decidir.
"""
from __future__ import annotations

import re
import sqlite3
import threading
import unicodedata
from bisect import bisect_left
from collections import defaultdict
from datetime import date
from typing import Any

OWN_TRANSFER_CATEGORIES = frozenset({"Same person transfer", "Transfer - Same ownership", "Transfer - Internal"})
BILL_CATEGORY = "Credit card payment"
INVESTMENT_CATEGORY = "Investments"
COUNTED_KINDS = ("expense", "refund", "income")

BILL_MATCH_DAYS = 3   # débito na conta × "Credit card payment" no cartão
CARD_FUND_DAYS = 2    # recarga do Pix no crédito × Pix enviado
DUP_DAYS = 1          # possível duplicata

_lock = threading.Lock()


def _norm(text: str | None) -> str:
    text = unicodedata.normalize("NFKD", text or "").encode("ascii", "ignore").decode()
    return re.sub(r"\s+", " ", text.lower()).strip()


def _cents(amount: float) -> int:
    return round(abs(amount) * 100)


def _ordinal(day: str) -> int:
    return date.fromisoformat(day).toordinal()


def _is_card_topup(r: dict[str, Any]) -> bool:
    """'Valor adicionado na conta por cartão de crédito | Valor adicionado para PIX no Crédito'."""
    d = _norm(r["description"])
    return (
        r["acc_type"] == "BANK" and r["type"] == "CREDIT"
        and "adicionado" in d and "cartao de credito" in d
    )


class _NearestPool:
    """Candidatos por chave, cada um usado no máximo uma vez, escolhendo o mais próximo em dias."""

    def __init__(self) -> None:
        self._by_key: dict[Any, list[tuple[int, str]]] = defaultdict(list)

    def add(self, key: Any, day: int, tx_id: str) -> None:
        self._by_key[key].append((day, tx_id))

    def take(self, key: Any, day: int, window: int, consume: bool = True) -> str | None:
        cands = self._by_key.get(key)
        if not cands:
            return None
        cands.sort()
        i = bisect_left(cands, (day - window, ""))
        best = None
        while i < len(cands) and cands[i][0] <= day + window:
            if best is None or abs(cands[i][0] - day) < abs(cands[best][0] - day):
                best = i
            i += 1
        if best is None:
            return None
        return (cands.pop(best) if consume else cands[best])[1]


def _table_exists(conn: sqlite3.Connection, name: str) -> bool:
    return conn.execute("SELECT 1 FROM sqlite_master WHERE name=?", (name,)).fetchone() is not None


def compute(rows: list[dict[str, Any]]) -> dict[str, tuple[str, str | None, str | None]]:
    """id -> (kind, linked_id, dup_of). Função pura (testável sem banco)."""
    rows = sorted(rows, key=lambda r: (r["day"], r["id"]))
    card_payments = _NearestPool()   # cents -> pagamentos de fatura no cartão
    topups = _NearestPool()          # (conta, cents) -> recargas do Pix no crédito
    for r in rows:
        if r["acc_type"] == "CREDIT" and r["type"] == "CREDIT" and r["category"] == BILL_CATEGORY:
            card_payments.add(_cents(r["amount"]), _ordinal(r["day"]), r["id"])
        elif _is_card_topup(r):
            topups.add((r["account_id"], _cents(r["amount"])), _ordinal(r["day"]), r["id"])

    out: dict[str, tuple[str, str | None, str | None]] = {}
    for r in rows:
        cat, op, typ, bank = r["category"] or "", r["op_type"] or "", r["type"], r["acc_type"] == "BANK"
        linked = None
        if r.get("excluded"):
            kind = "duplicate" if r["excluded"] == "duplicate" else "not_mine"
        elif cat in OWN_TRANSFER_CATEGORIES:
            kind = "own_transfer"
        elif cat == BILL_CATEGORY:
            kind = "bill_payment"
        elif bank and typ == "DEBIT" and (
            _norm(r["description"]).startswith("pagamento de fatura") or op == "PAGAMENTO_FATURA"
            or (linked := card_payments.take(_cents(r["amount"]), _ordinal(r["day"]), BILL_MATCH_DAYS))
        ):
            kind = "bill_payment"
        elif cat == INVESTMENT_CATEGORY:
            kind = "investment"
        elif typ == "CREDIT" and (not bank or op == "ESTORNO"):
            kind = "refund"
        elif typ == "DEBIT":
            kind = "expense"
            if bank and (linked := topups.take((r["account_id"], _cents(r["amount"])), _ordinal(r["day"]), CARD_FUND_DAYS)):
                kind = "card_funded"
        elif typ == "CREDIT" and bank:
            kind = "income"
        else:
            kind = "other"
        out[r["id"]] = (kind, linked, None)

    # Possíveis duplicatas entre o que conta nos totais.
    groups: dict[tuple, list[dict[str, Any]]] = defaultdict(list)
    for r in rows:
        if out[r["id"]][0] in COUNTED_KINDS and not r.get("not_duplicate"):
            groups[(r["account_id"], r["type"], _cents(r["amount"]), _norm(r["description"]))].append(r)
    for group in groups.values():
        for prev, cur in zip(group, group[1:]):
            if _ordinal(cur["day"]) - _ordinal(prev["day"]) <= DUP_DAYS:
                kind, linked, _ = out[cur["id"]]
                out[cur["id"]] = (kind, linked, prev["id"])
    return out


def _load_rules(conn: sqlite3.Connection) -> list[tuple[int, str, str | None, str | None]]:
    """(id, pattern, category, owner), padrão mais longo primeiro (o mais específico vence)."""
    if not _table_exists(conn, "rules"):
        return []
    rules = [tuple(r) for r in conn.execute("SELECT id, pattern, category, owner FROM rules")]
    return sorted(rules, key=lambda r: (-len(r[1]), r[0]))  # type: ignore[return-value]


def match_rule(rules: list[tuple[int, str, str | None, str | None]], payee: str | None) -> tuple | None:
    if payee:
        for rule in rules:
            if rule[1] in payee:
                return rule
    return None


def run(conn: sqlite3.Connection) -> int:
    """Reclassifica tudo e grava só o que mudou. Devolve quantas linhas mudaram. Não faz commit.

    Camadas (a de cima vence): edição manual (tx_overrides / tx_excluded) > regra (rules) > banco.
    As regras são aplicadas aqui, ao montar as linhas; compute() continua pura."""
    excluded = (
        "(SELECT COALESCE(NULLIF(e.reason,''),'not_mine') FROM tx_excluded e WHERE e.transaction_id = t.id)"
        if _table_exists(conn, "tx_excluded") else "NULL"
    )
    not_dup = (
        "(SELECT f.not_duplicate FROM tx_flags f WHERE f.transaction_id = t.id)"
        if _table_exists(conn, "tx_flags") else "0"
    )
    has_rule_col = any(r[1] == "rule_id" for r in conn.execute("PRAGMA table_info(transactions)"))
    payee_col = "t.payee, t.rule_id AS old_rule" if has_rule_col else "NULL AS payee, NULL AS old_rule"
    rows = [dict(r) for r in conn.execute(
        f"""SELECT t.id, t.account_id, a.type AS acc_type, t.day, t.description, t.amount, t.type,
                   o.category AS manual_category, t.category AS bank_category, t.op_type, {payee_col},
                   t.kind AS old_kind, t.linked_id AS old_linked, t.dup_of AS old_dup,
                   {excluded} AS excluded, {not_dup} AS not_duplicate
            FROM transactions t JOIN accounts a ON a.id = t.account_id
            LEFT JOIN tx_overrides o ON o.transaction_id = t.id"""
    )]
    rules = _load_rules(conn)
    for r in rows:
        rule = match_rule(rules, r["payee"])
        r["rule_id"] = rule[0] if rule else None
        r["category"] = r["manual_category"] or (rule and rule[2]) or r["bank_category"]
        if r["excluded"] == "mine":  # o usuário disse "é minha" nesta transação: vence a regra
            r["excluded"] = None
        elif not r["excluded"] and rule and rule[3] == "not_mine":
            r["excluded"] = "not_mine"
    result = compute(rows)
    changed = [
        (*result[r["id"]], r["rule_id"], r["id"]) for r in rows
        if result[r["id"]] != (r["old_kind"], r["old_linked"], r["old_dup"]) or r["rule_id"] != r["old_rule"]
    ]
    if has_rule_col:
        conn.executemany("UPDATE transactions SET kind=?, linked_id=?, dup_of=?, rule_id=? WHERE id=?", changed)
    else:
        conn.executemany("UPDATE transactions SET kind=?, linked_id=?, dup_of=? WHERE id=?",
                         [(k, li, d, i) for k, li, d, _, i in changed])
    return len(changed)


def refresh(conn: sqlite3.Connection) -> int:
    """Reclassifica e faz commit (depois de sync ou edição manual)."""
    with _lock:
        n = run(conn)
        conn.commit()
        return n


def ensure(conn: sqlite3.Connection) -> None:
    """Classifica se há transação nova/alterada (kind NULL). Custo quando já está em dia: 1 consulta."""
    if conn.execute("SELECT 1 FROM transactions WHERE kind IS NULL LIMIT 1").fetchone():
        refresh(conn)
