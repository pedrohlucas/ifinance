from __future__ import annotations

import json
import sqlite3
from pathlib import Path
from typing import Any

from .names import PAYEE_VERSION, payee_key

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
    raw           TEXT NOT NULL,
    -- extraídos de `raw` na gravação (evita json_extract/LIKE nas consultas)
    day           TEXT,          -- AAAA-MM-DD
    month         TEXT,          -- AAAA-MM
    op_type       TEXT,          -- operationType (PIX, PAGAMENTO_FATURA, ESTORNO…)
    bill_date     TEXT,          -- creditCardMetadata.billForecastDate
    installment   INTEGER,
    installments  INTEGER,
    -- calculados por classify.py (NULL = ainda não classificada)
    kind          TEXT,
    linked_id     TEXT,          -- transação que justifica o kind (fatura paga, recarga do Pix no crédito)
    dup_of        TEXT           -- possível duplicata desta outra transação
);
-- Edições do usuário: ficam fora de `transactions` porque o sync faz INSERT OR REPLACE nela.
CREATE TABLE IF NOT EXISTS tx_overrides (
    transaction_id TEXT PRIMARY KEY,
    category       TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tags (
    id    INTEGER PRIMARY KEY,
    name  TEXT NOT NULL UNIQUE COLLATE NOCASE
);
CREATE TABLE IF NOT EXISTS tx_tags (
    transaction_id TEXT NOT NULL,
    tag_id         INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    PRIMARY KEY (transaction_id, tag_id)
);
CREATE INDEX IF NOT EXISTS idx_tx_tags_tag ON tx_tags(tag_id);
-- Marcação do usuário: "não é duplicada" (some da revisão de duplicatas).
CREATE TABLE IF NOT EXISTS tx_flags (
    transaction_id TEXT PRIMARY KEY,
    not_duplicate  INTEGER NOT NULL DEFAULT 0
);
-- Transações que o usuário tirou dos cálculos: reason 'not_mine' (de outra pessoa) ou 'duplicate'.
CREATE TABLE IF NOT EXISTS tx_excluded (
    transaction_id TEXT PRIMARY KEY,
    reason         TEXT NOT NULL DEFAULT 'not_mine'
);
-- Divisão de um gasto/receita com outras pessoas: a fração (0..1) que é de cada uma.
-- A sua parte é o resto (1 − soma); fica copiada em transactions.my_share para as consultas.
CREATE TABLE IF NOT EXISTS tx_splits (
    transaction_id TEXT NOT NULL,
    person         TEXT NOT NULL COLLATE NOCASE,
    share          REAL NOT NULL CHECK (share > 0 AND share <= 1),
    PRIMARY KEY (transaction_id, person)
);
CREATE INDEX IF NOT EXISTS idx_tx_splits_person ON tx_splits(person);
-- Regras automáticas: quando o nome normalizado (transactions.payee) contém `pattern`, aplica a
-- categoria e/ou "de quem é". Edição manual de uma transação vence a regra. Aplicadas por classify.
CREATE TABLE IF NOT EXISTS rules (
    id        INTEGER PRIMARY KEY,
    pattern   TEXT NOT NULL UNIQUE,  -- names.payee_key() do que o usuário escreveu
    label     TEXT NOT NULL,         -- como o usuário escreveu
    category  TEXT,                  -- NULL = não mexe na categoria
    owner     TEXT CHECK (owner IN ('mine','not_mine')),  -- NULL = não mexe
    created   TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Caixa de revisão: transações que o usuário já conferiu.
CREATE TABLE IF NOT EXISTS tx_reviewed (
    transaction_id TEXT PRIMARY KEY,
    at             TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Acerto de contas: pagamentos entre você e uma pessoa das divisões.
-- amount > 0: a pessoa te pagou; < 0: você pagou a ela.
CREATE TABLE IF NOT EXISTS person_payments (
    id             INTEGER PRIMARY KEY,
    person         TEXT NOT NULL COLLATE NOCASE,
    amount         REAL NOT NULL CHECK (amount <> 0),
    day            TEXT NOT NULL,
    transaction_id TEXT UNIQUE,   -- o Pix recebido que quitou (opcional)
    note           TEXT
);
-- Orçamento mensal por categoria (categoria como aparece em tx.category).
CREATE TABLE IF NOT EXISTS budgets (
    category TEXT PRIMARY KEY,
    amount   REAL NOT NULL CHECK (amount > 0)
);
CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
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


# Recriada a cada conexão (VIEW não tem "ALTER"): transações com a categoria manual aplicada.
# Relatórios leem daqui.
VIEW_SQL = """CREATE VIEW tx AS
    SELECT t.id, t.account_id, t.date, t.day, t.month, t.description, t.amount, t.type,
           COALESCE(o.category, r.category, t.category) AS category, t.category AS bank_category,
           o.category IS NOT NULL AS category_overridden,
           t.kind IN ('not_mine','duplicate') AS excluded,
           CASE WHEN t.kind IN ('not_mine','duplicate') THEN t.kind END AS excluded_reason,
           t.status, t.currency, t.raw,
           t.op_type, t.bill_date, t.installment, t.installments, t.kind, t.linked_id, t.dup_of,
           COALESCE(t.my_share, 1) AS my_share, t.payee, t.rule_id
    FROM transactions t
    LEFT JOIN tx_overrides o ON o.transaction_id = t.id
    LEFT JOIN rules r ON r.id = t.rule_id"""
INDEXES = """
CREATE INDEX IF NOT EXISTS idx_tx_account_date ON transactions(account_id, date);
CREATE INDEX IF NOT EXISTS idx_tx_month_kind ON transactions(month, kind);
CREATE INDEX IF NOT EXISTS idx_tx_account_day ON transactions(account_id, day);
CREATE INDEX IF NOT EXISTS idx_tx_dup ON transactions(dup_of) WHERE dup_of IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_tx_description ON transactions(description);
CREATE INDEX IF NOT EXISTS idx_tx_payee ON transactions(payee);
"""

# Colunas novas de `transactions` (bancos criados antes delas ganham via ALTER TABLE).
_TX_COLUMNS = {
    "day": "TEXT", "month": "TEXT", "op_type": "TEXT", "bill_date": "TEXT",
    "installment": "INTEGER", "installments": "INTEGER",
    "kind": "TEXT", "linked_id": "TEXT", "dup_of": "TEXT",
    "my_share": "REAL",  # sua parte quando o valor é dividido (NULL = 1, tudo seu); ver tx_splits
    "payee": "TEXT",     # names.payee_key(description): junta variações do mesmo nome
    "rule_id": "INTEGER",  # regra automática que casou (classify)
}
_LATE_COLUMNS = {"my_share", "payee", "rule_id"}  # não exigem refazer o que vem de `raw`


def _migrate(conn: sqlite3.Connection) -> None:
    have = {r[1] for r in conn.execute("PRAGMA table_info(transactions)")}
    missing = [c for c in _TX_COLUMNS if c not in have]
    for col in missing:
        conn.execute(f"ALTER TABLE transactions ADD COLUMN {col} {_TX_COLUMNS[col]}")
    if "my_share" in missing:
        refresh_shares(conn)
    _refresh_payees(conn)
    if "rule_id" in missing:
        conn.execute("UPDATE transactions SET kind = NULL")  # reclassifica para aplicar regras
    if missing and set(missing) <= _LATE_COLUMNS:
        conn.commit()
    elif missing:  # preenche o que antes só existia dentro de `raw`
        conn.execute(
            """UPDATE transactions SET
                 day = substr(date,1,10), month = substr(date,1,7),
                 op_type = json_extract(raw,'$.operationType'),
                 bill_date = json_extract(raw,'$.creditCardMetadata.billForecastDate'),
                 installment = json_extract(raw,'$.creditCardMetadata.installmentNumber'),
                 installments = json_extract(raw,'$.creditCardMetadata.totalInstallments'),
                 kind = NULL"""
        )
        conn.commit()


def _refresh_payees(conn: sqlite3.Connection) -> None:
    """Recalcula transactions.payee e os padrões das regras quando a normalização (names.py) muda."""
    row = conn.execute("SELECT value FROM settings WHERE key='payee_version'").fetchone()
    if row and row[0] == PAYEE_VERSION:
        return
    conn.executemany(
        "UPDATE transactions SET payee=? WHERE id=?",
        [(payee_key(r[1]), r[0]) for r in conn.execute("SELECT id, description FROM transactions")],
    )
    for rid, label in conn.execute("SELECT id, label FROM rules").fetchall():
        try:
            conn.execute("UPDATE rules SET pattern=? WHERE id=?", (payee_key(label), rid))
        except sqlite3.IntegrityError:  # duas regras viraram o mesmo padrão: fica a mais antiga
            conn.execute("DELETE FROM rules WHERE id=?", (rid,))
    conn.execute(
        "INSERT INTO settings VALUES ('payee_version', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        (PAYEE_VERSION,),
    )
    conn.execute("UPDATE transactions SET kind = NULL")  # reclassifica: as regras casam de novo
    conn.commit()


def refresh_shares(conn: sqlite3.Connection, ids: list[str] | None = None) -> None:
    """Copia de tx_splits para transactions.my_share a sua parte (1 − parte dos outros).
    Sem `ids`, refaz todas as que têm divisão. Não faz commit."""
    others = "(SELECT SUM(s.share) FROM tx_splits s WHERE s.transaction_id = transactions.id)"
    if ids is None:
        conn.execute(
            f"UPDATE transactions SET my_share = MAX(0, 1 - {others}) "
            "WHERE id IN (SELECT transaction_id FROM tx_splits)"
        )
        conn.execute(
            "UPDATE transactions SET my_share = NULL "
            "WHERE my_share IS NOT NULL AND id NOT IN (SELECT transaction_id FROM tx_splits)"
        )
        return
    for i in range(0, len(ids), 500):
        chunk = ids[i:i + 500]
        q = ",".join("?" * len(chunk))
        conn.execute(
            f"UPDATE transactions SET my_share = CASE WHEN {others} IS NULL THEN NULL "
            f"ELSE MAX(0, 1 - {others}) END WHERE id IN ({q})",
            chunk,
        )


def connect(path: Path) -> sqlite3.Connection:
    memory = str(path) == ":memory:"
    if not memory:
        path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path, check_same_thread=False, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 10000")
    if not memory:
        # WAL: leituras não esperam o sync terminar de gravar (uma conexão por thread no app web).
        conn.execute("PRAGMA journal_mode = WAL")
        conn.execute("PRAGMA synchronous = NORMAL")
    conn.executescript(SCHEMA)
    _migrate(conn)
    _ensure_view(conn)
    conn.executescript(INDEXES)
    return conn


def _ensure_view(conn: sqlite3.Connection) -> None:
    """Recria a view só se a definição mudou. Recriar sempre quebrava consultas em andamento
    noutras threads (o app abre uma conexão por thread): "no such table: tx"."""
    row = conn.execute("SELECT sql FROM sqlite_master WHERE type='view' AND name='tx'").fetchone()
    if row is not None and row[0] == VIEW_SQL:
        return
    with conn:
        conn.execute("DROP VIEW IF EXISTS tx")
        conn.execute(VIEW_SQL)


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


_TX_INSERT = """
INSERT INTO transactions (id, account_id, date, description, amount, type, category, status, currency, raw,
                          day, month, op_type, bill_date, installment, installments, payee, kind)
VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL)
ON CONFLICT(id) DO UPDATE SET
    account_id=excluded.account_id, date=excluded.date, description=excluded.description,
    amount=excluded.amount, type=excluded.type, category=excluded.category, status=excluded.status,
    currency=excluded.currency, raw=excluded.raw, day=excluded.day, month=excluded.month,
    op_type=excluded.op_type, bill_date=excluded.bill_date, installment=excluded.installment,
    installments=excluded.installments, payee=excluded.payee, kind=NULL
"""


def upsert_transaction(conn: sqlite3.Connection, tx: dict[str, Any]) -> None:
    """Grava (ou atualiza) uma transação e marca para reclassificar (kind=NULL)."""
    meta = tx.get("creditCardMetadata") or {}
    conn.execute(
        _TX_INSERT,
        (
            tx["id"], tx["accountId"], tx["date"], tx.get("description"), tx["amount"],
            tx.get("type"), tx.get("category"), tx.get("status"), tx.get("currencyCode"), _raw(tx),
            tx["date"][:10], tx["date"][:7], tx.get("operationType"), meta.get("billForecastDate"),
            meta.get("installmentNumber"), meta.get("totalInstallments"), payee_key(tx.get("description")),
        ),
    )


def delete_transactions(conn: sqlite3.Connection, ids: list[str]) -> None:
    """Apaga transações e o que o usuário marcou nelas."""
    for i in range(0, len(ids), 500):
        chunk = [(x,) for x in ids[i:i + 500]]
        for table in ("tx_overrides", "tx_tags", "tx_flags", "tx_excluded", "tx_splits", "tx_reviewed"):
            conn.executemany(f"DELETE FROM {table} WHERE transaction_id=?", chunk)
        conn.executemany("DELETE FROM transactions WHERE id=?", chunk)
    if ids:
        conn.execute("UPDATE transactions SET kind=NULL")  # vínculos podem ter mudado


def upsert_investment(conn: sqlite3.Connection, inv: dict[str, Any], item_id: str) -> None:
    conn.execute(
        "INSERT OR REPLACE INTO investments VALUES (?,?,?,?,?,?,?)",
        (
            inv["id"], inv.get("itemId", item_id), inv.get("name"), inv.get("type"),
            inv.get("balance"), inv.get("currencyCode"), _raw(inv),
        ),
    )


def known_item_ids(conn: sqlite3.Connection, extra: list[str] | None = None) -> list[str]:
    """IDs do .env + items já salvos no banco (ex.: conectados pelo app), sem repetir."""
    ids = list(extra or [])
    for (item_id,) in conn.execute("SELECT id FROM items ORDER BY id"):
        if item_id not in ids:
            ids.append(item_id)
    return ids


def delete_item(conn: sqlite3.Connection, item_id: str) -> None:
    acc_ids = [r[0] for r in conn.execute("SELECT id FROM accounts WHERE item_id=?", (item_id,))]
    for a in acc_ids:
        delete_transactions(conn, [r[0] for r in conn.execute("SELECT id FROM transactions WHERE account_id=?", (a,))])
    conn.execute("DELETE FROM accounts WHERE item_id=?", (item_id,))
    conn.execute("DELETE FROM investments WHERE item_id=?", (item_id,))
    conn.execute("DELETE FROM items WHERE id=?", (item_id,))
    conn.commit()
