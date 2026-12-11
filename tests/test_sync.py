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
        if path == "/v2/transactions":
            acc = req.url.params["accountId"]
            assert "pageSize" not in req.url.params and "dateFrom" in req.url.params
            pages = TXS[acc]
            idx = int(req.url.params.get("after", "0"))
            nxt = f"?accountId={acc}&after={idx + 1}" if idx + 1 < len(pages) else None
            return httpx.Response(200, json={"results": pages[idx], "next": nxt})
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


def test_classification_rules():
    from ifinance import db as _db
    conn = _db.connect(Path(":memory:"))
    _db.upsert_item(conn, ITEM)
    for a in ACCOUNTS:
        _db.upsert_account(conn, a)
    def tx(i, acc, amount, kind, cat, op=None):
        _db.upsert_transaction(conn, {"id": i, "accountId": acc, "date": "2026-11-10T00:00:00Z", "description": i,
                                      "amount": amount, "type": kind, "category": cat, "operationType": op})
    tx("salario", "acc-bank", 5000, "CREDIT", "Transfers")              # Pix recebido = receita
    tx("pix-pago", "acc-bank", -100, "DEBIT", "Transfers")              # Pix enviado = gasto
    tx("entre-contas", "acc-bank", -999, "DEBIT", "Same person transfer")
    tx("aplicacao", "acc-bank", -3000, "DEBIT", "Investments")
    tx("resgate", "acc-bank", 3000, "CREDIT", "Investments")
    tx("fatura-conta", "acc-bank", -800, "DEBIT", "Credit card payment")
    tx("fatura-cartao", "acc-card", -800, "CREDIT", "Credit card payment")
    tx("compra", "acc-card", 300, "DEBIT", "Shopping")
    tx("estorno-cartao", "acc-card", -120, "CREDIT", "Shopping")
    tx("estorno-conta", "acc-bank", 50, "CREDIT", "Shopping", op="ESTORNO")
    tx("compra-conta", "acc-bank", -200, "DEBIT", "Shopping")
    m = reports.monthly_summary(conn, "2026-11")
    assert m["income"] == 5000
    assert m["expenses"] == 100 + 300 - 120 - 50 + 200
    assert dict(m["by_category"]) == {"Shopping": 330, "Transfers": 100}


def test_bill_payment_from_bank_is_not_double_counted():
    from ifinance import db as _db
    conn = _db.connect(Path(":memory:"))
    _db.upsert_item(conn, ITEM)
    for a in ACCOUNTS:
        _db.upsert_account(conn, a)
    def tx(i, acc, amount, kind, cat, desc, date="2026-11-30T00:00:00Z", op=None):
        _db.upsert_transaction(conn, {"id": i, "accountId": acc, "date": date, "description": desc,
                                      "amount": amount, "type": kind, "category": cat, "operationType": op})
    tx("compra", "acc-card", 500, "DEBIT", "Shopping", "Loja", date="2026-11-05T00:00:00Z")
    # a Pluggy categorizou o pagamento pela conta como "Transfers"
    tx("fatura-conta", "acc-bank", -500, "DEBIT", "Transfers", "Pagamento de fatura", op="OUTROS")
    tx("fatura-cartao", "acc-card", -500, "CREDIT", "Credit card payment", "Pagamento recebido", op="PAGAMENTO_FATURA")
    # mesmo valor, descrição genérica, mas casa com o pagamento recebido no cartão (2 dias depois)
    tx("fatura-pix", "acc-bank", -320, "DEBIT", "Transfers", "Transferência enviada pelo Pix", date="2026-11-10T00:00:00Z")
    tx("fatura-cartao-2", "acc-card", -320, "CREDIT", "Credit card payment", "Pagamento recebido", date="2026-11-12T00:00:00Z")
    # Pix comum de mesmo valor longe de qualquer pagamento continua sendo gasto
    tx("pix-normal", "acc-bank", -320, "DEBIT", "Transfers", "Transferência enviada pelo Pix|FULANO", date="2026-11-25T00:00:00Z")
    m = reports.monthly_summary(conn, "2026-11")
    assert m["expenses"] == 500 + 320


def test_card_open_bill_vs_future_installments():
    """O 'balance' do cartão é o limite usado inteiro; o patrimônio só desconta a fatura aberta."""
    from datetime import date
    from ifinance import db as _db
    conn = _db.connect(Path(":memory:"))
    _db.upsert_item(conn, ITEM)
    card = {**ACCOUNTS[1], "balance": 900.0}
    _db.upsert_account(conn, ACCOUNTS[0])
    _db.upsert_account(conn, card)
    def tx(i, bill, amount, status, cat="Shopping"):
        _db.upsert_transaction(conn, {"id": i, "accountId": "acc-card", "date": f"{bill}-01T00:00:00Z", "description": i,
            "amount": amount, "type": "DEBIT", "category": cat, "status": status,
            "creditCardMetadata": {"billForecastDate": bill}})
    tx("antiga-paga", "2026-11", 500, "POSTED")
    tx("perdida", "2026-08", 10, "PENDING")      # pendente esquecido em fatura antiga
    tx("aberta-1", "2027-01", 200, "PENDING")
    tx("aberta-2", "2027-01", 100, "PENDING")
    tx("futura", "2027-02", 600, "PENDING")
    cs = reports.card_summary(conn, today=date(2026, 12, 10))
    assert cs["open_bill_month"] == "2027-01"
    assert cs["open_bill"] == 300 and cs["future_installments"] == 600
    assert cs["used_limit"] == 900
