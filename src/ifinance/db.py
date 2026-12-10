from __future__ import annotations

import json
import sqlite3
from pathlib import Path
from typing import Any

SCHEMA = """
CREATE TABLE IF NOT EXISTS items (
    id            TEXT PRIMARY KEY,
    connector     TEXT,
    status        TEXT,
    last_updated  TEXT,
    raw           TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS accounts (
    id            TEXT PRIMARY KEY,
    item_id       TEXT NOT NULL REFERENCES items(id),
    type          TEXT,          -- BANK | CREDIT
    subtype       TEXT,          -- CHECKING_ACCOUNT | SAVINGS_ACCOUNT | CREDIT_CARD
    name          TEXT,
    number        TEXT,
    balance       REAL,
    currency      TEXT,
    raw           TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS transactions (
    id            TEXT PRIMARY KEY,
    account_id    TEXT NOT NULL REFERENCES accounts(id),
    date          TEXT NOT NULL, -- ISO 8601
    description   TEXT,
    amount        REAL NOT NULL, -- valor bruto como vem da Pluggy
    type          TEXT,          -- DEBIT | CREDIT
    category      TEXT,
    status        TEXT,
    currency      TEXT,
    raw           TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tx_account_date ON transactions(account_id, date);
CREATE TABLE IF NOT EXISTS investments (
    id            TEXT PRIMARY KEY,
    item_id       TEXT NOT NULL REFERENCES items(id),
    name          TEXT,
    type          TEXT,
    balance       REAL,
    currency      TEXT,
    raw           TEXT NOT NULL
);
"""


def connect(path: Path) -> sqlite3.Connection:
    if str(path) != ":memory:":
        path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    conn.executescript(SCHEMA)
    return conn


def _raw(obj: dict[str, Any]) -> str:
    return json.dumps(obj, ensure_ascii=False)


def upsert_item(conn: sqlite3.Connection, item: dict[str, Any]) -> None:
    conn.execute(
        "INSERT OR REPLACE INTO items VALUES (?,?,?,?,?)",
        (
            item["id"],
            (item.get("connector") or {}).get("name"),
            item.get("status"),
            item.get("lastUpdatedAt"),
            _raw(item),
        ),
    )


def upsert_account(conn: sqlite3.Connection, acc: dict[str, Any]) -> None:
    conn.execute(
        "INSERT OR REPLACE INTO accounts VALUES (?,?,?,?,?,?,?,?,?)",
        (
            acc["id"], acc["itemId"], acc.get("type"), acc.get("subtype"), acc.get("name"),
            acc.get("number"), acc.get("balance"), acc.get("currencyCode"), _raw(acc),
        ),
    )


def upsert_transaction(conn: sqlite3.Connection, tx: dict[str, Any]) -> None:
    conn.execute(
        "INSERT OR REPLACE INTO transactions VALUES (?,?,?,?,?,?,?,?,?,?)",
        (
            tx["id"], tx["accountId"], tx["date"], tx.get("description"), tx["amount"],
            tx.get("type"), tx.get("category"), tx.get("status"), tx.get("currencyCode"), _raw(tx),
        ),
    )


def upsert_investment(conn: sqlite3.Connection, inv: dict[str, Any], item_id: str) -> None:
    conn.execute(
        "INSERT OR REPLACE INTO investments VALUES (?,?,?,?,?,?,?)",
        (
            inv["id"], inv.get("itemId", item_id), inv.get("name"), inv.get("type"),
            inv.get("balance"), inv.get("currencyCode"), _raw(inv),
        ),
    )
