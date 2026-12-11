"""Popula um banco com dados fictícios para visualizar o app sem credenciais."""
from __future__ import annotations

import random
import sqlite3
from datetime import date, timedelta

from . import db

EXPENSES = [
    ("Supermercado Pão de Mel", "Groceries", 80, 450),
    ("iFood", "Food delivery", 30, 120),
    ("Uber", "Taxi and ride-hailing", 12, 60),
    ("Posto Shell", "Gas stations", 120, 280),
    ("Netflix", "Video streaming", 55.9, 55.9),
    ("Spotify", "Music streaming", 21.9, 21.9),
    ("Farmácia São João", "Pharmacy", 25, 140),
    ("Restaurante Sabor", "Eating out", 45, 190),
    ("Amazon", "Online shopping", 60, 400),
    ("Academia Smart", "Gyms and fitness centers", 119.9, 119.9),
]


def seed(conn: sqlite3.Connection, months: int = 6, seed_value: int = 42) -> None:
    rnd = random.Random(seed_value)
    clear(conn)  # recarregar o demo sempre gera o mesmo estado
    items = [
        {"id": "demo-nubank", "status": "UPDATED", "lastUpdatedAt": date.today().isoformat(), "connector": {"name": "Nubank (demo)"}},
        {"id": "demo-itau", "status": "UPDATED", "lastUpdatedAt": date.today().isoformat(), "connector": {"name": "Itaú (demo)"}},
    ]
    for it in items:
        db.upsert_item(conn, it)
    accounts = [
        {"id": "demo-itau-cc", "itemId": "demo-itau", "type": "BANK", "subtype": "CHECKING_ACCOUNT", "name": "Conta Corrente", "number": "1234-5", "balance": 8420.37, "currencyCode": "BRL"},
        {"id": "demo-nu-cc", "itemId": "demo-nubank", "type": "BANK", "subtype": "CHECKING_ACCOUNT", "name": "NuConta", "number": "9876-0", "balance": 2310.15, "currencyCode": "BRL"},
        {"id": "demo-nu-card", "itemId": "demo-nubank", "type": "CREDIT", "subtype": "CREDIT_CARD", "name": "Nubank Ultravioleta", "number": "4321", "balance": 3187.42, "currencyCode": "BRL",
         "creditData": {"creditLimit": 15000, "availableCreditLimit": 11812.58}},
    ]
    for a in accounts:
        db.upsert_account(conn, a)
    for inv in [
        {"id": "demo-inv-cdb", "itemId": "demo-nubank", "name": "CDB 110% CDI", "type": "FIXED_INCOME", "balance": 25340.10, "currencyCode": "BRL"},
        {"id": "demo-inv-tesouro", "itemId": "demo-itau", "name": "Tesouro IPCA+ 2035", "type": "FIXED_INCOME", "balance": 12875.55, "currencyCode": "BRL"},
        {"id": "demo-inv-fii", "itemId": "demo-itau", "name": "FII HGLG11", "type": "EQUITY", "balance": 4120.00, "currencyCode": "BRL"},
    ]:
        db.upsert_investment(conn, inv, inv["itemId"])

    today = date.today()
    n = 0
    start = today - timedelta(days=30 * months)
    d = start
    paid: set[tuple[str, str]] = set()  # assinaturas (preço fixo) só 1x por mês
    while d <= today:
        if d.day == 5:
            _tx(conn, f"demo-{n}", "demo-itau-cc", d, "Salário ACME LTDA", 9500.0, "CREDIT", "Salary"); n += 1
        if d.day == 10:
            _tx(conn, f"demo-{n}", "demo-itau-cc", d, "Aluguel", -2800.0, "DEBIT", "Rent"); n += 1
            _tx(conn, f"demo-{n}", "demo-nu-cc", d, "Pagamento de fatura", -2900.0, "DEBIT", "Credit card payment"); n += 1
        if d.day == 15:
            _tx(conn, f"demo-{n}", "demo-itau-cc", d, "Enel Energia", -rnd.uniform(180, 320), "DEBIT", "Electricity"); n += 1
        if d.day == 20 and rnd.random() < 0.5:
            _tx(conn, f"demo-{n}", "demo-nu-cc", d, "Pix recebido - freela", rnd.uniform(500, 2000), "CREDIT", "Transfer - PIX"); n += 1
        for _ in range(rnd.choice([0, 1, 1, 2, 3])):
            desc, cat, lo, hi = rnd.choice(EXPENSES)
            if lo == hi:
                key = (desc, d.strftime("%Y-%m"))
                if key in paid:
                    continue
                paid.add(key)
            _tx(conn, f"demo-{n}", "demo-nu-card", d, desc, round(rnd.uniform(lo, hi), 2), "DEBIT", cat); n += 1
        d += timedelta(days=1)
    conn.commit()


def clear(conn: sqlite3.Connection) -> None:
    for item_id in [i for i in db.known_item_ids(conn) if i.startswith("demo-")]:
        db.delete_item(conn, item_id)


def _tx(conn, tx_id, account_id, d, desc, amount, kind, category):
    db.upsert_transaction(conn, {
        "id": tx_id, "accountId": account_id, "date": f"{d.isoformat()}T12:00:00.000Z",
        "description": desc, "amount": round(amount, 2), "type": kind, "category": category,
        "status": "POSTED", "currencyCode": "BRL",
    })
