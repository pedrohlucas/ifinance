from __future__ import annotations

import sqlite3
from dataclasses import dataclass
from datetime import date, timedelta

from . import db
from .pluggy import PluggyClient, PluggyError


@dataclass
class SyncResult:
    item_id: str
    connector: str | None = None
    accounts: int = 0
    transactions: int = 0
    investments: int = 0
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
        for tx in client.list_transactions(acc["id"], date_from=date_from):
            db.upsert_transaction(conn, tx)
            result.transactions += 1

    try:
        for inv in client.list_investments(item_id):
            db.upsert_investment(conn, inv, item_id)
            result.investments += 1
    except PluggyError:
        pass  # nem todo conector tem o produto de investimentos habilitado

    conn.commit()
    return result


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
