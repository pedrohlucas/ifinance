from __future__ import annotations

import sqlite3
from dataclasses import dataclass
from datetime import date, timedelta

from . import classify, db
from .pluggy import PluggyClient, PluggyError


@dataclass
class SyncResult:
    item_id: str
    connector: str | None = None
    accounts: int = 0
    transactions: int = 0
    investments: int = 0
    removed: int = 0   # transações que sumiram da Pluggy (ex.: pendente que virou outra ao compensar)
    error: str | None = None


def sync_item(
    client: PluggyClient, conn: sqlite3.Connection, item_id: str, days: int = 90
) -> SyncResult:
    result = SyncResult(item_id=item_id)
    date_from = date.today() - timedelta(days=days)

    item = client.get_item(item_id)
    result.connector = (item.get("connector") or {}).get("name")
    db.upsert_item(conn, item)

    for acc in client.list_accounts(item_id):
        db.upsert_account(conn, acc)
        result.accounts += 1
        seen: set[str] = set()
        for tx in client.list_transactions(acc["id"], date_from=date_from):
            db.upsert_transaction(conn, tx)
            seen.add(tx["id"])
            result.transactions += 1
        result.removed += _drop_stale(conn, acc["id"], date_from, seen)

    try:
        investments = list(client.list_investments(item_id))
    except PluggyError:
        investments = None  # nem todo conector tem o produto de investimentos habilitado
    if investments is not None:
        # substitui: aplicação resgatada some da Pluggy e não pode continuar somando no patrimônio
        conn.execute("DELETE FROM investments WHERE item_id=?", (item_id,))
        for inv in investments:
            db.upsert_investment(conn, inv, item_id)
        result.investments = len(investments)

    classify.run(conn)
    conn.commit()
    return result


def _drop_stale(conn: sqlite3.Connection, account_id: str, date_from: date, seen: set[str]) -> int:
    """Apaga transações locais da janela sincronizada que a Pluggy não devolveu mais.

    Sem isso, um lançamento pendente que o banco substitui por outro ID ao compensar fica no banco
    local para sempre e o gasto conta em dobro. Só a janela pedida (date_from em diante) é
    reconciliada; o histórico anterior fica intacto. Resposta vazia não apaga nada (por segurança).
    """
    if not seen:
        return 0
    local = [r[0] for r in conn.execute(
        "SELECT id FROM transactions WHERE account_id=? AND day >= ?", (account_id, date_from.isoformat())
    )]
    stale = [i for i in local if i not in seen]
    db.delete_transactions(conn, stale)
    return len(stale)


def sync_all(
    client: PluggyClient, conn: sqlite3.Connection, item_ids: list[str], days: int = 90
) -> list[SyncResult]:
    results = []
    for item_id in item_ids:
        try:
            results.append(sync_item(client, conn, item_id, days=days))
        except PluggyError as e:
            conn.rollback()
            results.append(SyncResult(item_id=item_id, error=str(e)))
    return results
