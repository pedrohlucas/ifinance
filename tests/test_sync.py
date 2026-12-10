from pathlib import Path

import httpx

from ifinance import db, reports
from ifinance.pluggy import PluggyClient
from ifinance.sync import sync_all

ITEM = {"id": "item-1", "status": "UPDATED", "lastUpdatedAt": "2026-12-01T00:00:00Z", "connector": {"name": "Nubank"}}
ACCOUNTS = [
    {"id": "acc-bank", "itemId": "item-1", "type": "BANK", "subtype": "CHECKING_ACCOUNT", "name": "Conta", "balance": 1000.0, "currencyCode": "BRL"},
    {"id": "acc-card", "itemId": "item-1", "type": "CREDIT", "subtype": "CREDIT_CARD", "name": "Cartão", "balance": 300.0, "currencyCode": "BRL"},
]
TXS = {
    "acc-bank": [
        [{"id": "t1", "accountId": "acc-bank", "date": "2026-12-02T00:00:00Z", "description": "Salário", "amount": 5000.0, "type": "CREDIT", "category": "Income"}],
        [{"id": "t2", "accountId": "acc-bank", "date": "2026-12-03T00:00:00Z", "description": "Aluguel", "amount": -2000.0, "type": "DEBIT", "category": "Housing"}],
    ],
    "acc-card": [
        [{"id": "t3", "accountId": "acc-card", "date": "2026-12-04T00:00:00Z", "description": "Mercado", "amount": 300.0, "type": "DEBIT", "category": "Groceries"}],
    ],
}


def make_transport(calls: dict):
    def handler(req: httpx.Request) -> httpx.Response:
        path = req.url.path
        calls[path] = calls.get(path, 0) + 1
        if path == "/auth":
            return httpx.Response(200, json={"apiKey": "k"})
        assert req.headers["X-API-KEY"] == "k"
        if path == "/items/item-1":
            return httpx.Response(200, json=ITEM)
        if path == "/accounts":
            return httpx.Response(200, json={"results": ACCOUNTS})
        if path == "/transactions":
            pages = TXS[req.url.params["accountId"]]
            page = int(req.url.params["page"])
            return httpx.Response(200, json={"results": pages[page - 1], "page": page, "totalPages": len(pages)})
        if path == "/investments":
            return httpx.Response(200, json={"results": [{"id": "inv1", "name": "CDB", "type": "FIXED_INCOME", "balance": 10000.0}], "totalPages": 1})
        return httpx.Response(404, json={"message": "not found"})

    return httpx.MockTransport(handler)


def test_sync_and_reports():
    calls: dict = {}
    client = PluggyClient("id", "secret", transport=make_transport(calls))
    conn = db.connect(Path(":memory:"))

    [r] = sync_all(client, conn, ["item-1"])
    assert r.error is None
    assert (r.connector, r.accounts, r.transactions, r.investments) == ("Nubank", 2, 3, 1)
    assert calls["/auth"] == 1  # apiKey reaproveitada

    # idempotente
    sync_all(client, conn, ["item-1"])
    assert conn.execute("SELECT COUNT(*) FROM transactions").fetchone()[0] == 3

    m = reports.monthly_summary(conn, "2026-12")
    assert m["income"] == 5000.0
    assert m["expenses"] == 2300.0
    assert m["net"] == 2700.0
    assert m["by_category"][0] == ("Housing", 2000.0)


def test_reauth_on_401():
    state = {"n": 0}

    def handler(req):
        if req.url.path == "/auth":
            state["n"] += 1
            return httpx.Response(200, json={"apiKey": f"k{state['n']}"})
        if req.headers["X-API-KEY"] == "k1":
            return httpx.Response(401, json={"message": "expired"})
        return httpx.Response(200, json=ITEM)

    client = PluggyClient("id", "secret", transport=httpx.MockTransport(handler))
    assert client.get_item("item-1")["id"] == "item-1"
    assert state["n"] == 2


def test_failed_item_reported():
    client = PluggyClient("id", "secret", transport=make_transport({}))
    conn = db.connect(Path(":memory:"))
    [r] = sync_all(client, conn, ["nao-existe"])
    assert r.error and "404" in r.error
