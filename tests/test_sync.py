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


def test_manual_edits_survive_resync(tmp_path):
    from ifinance import db, reports
    from ifinance.pluggy import PluggyClient
    from ifinance.sync import sync_item

    conn = db.connect(tmp_path / "t.db")
    client = PluggyClient("id", "secret", transport=make_transport({}))
    sync_item(client, conn, "item-1")
    tx_id = conn.execute("SELECT id FROM transactions LIMIT 1").fetchone()[0]
    reports.edit_transaction(conn, tx_id, "Travel", tags=["viagem"])
    sync_item(client, conn, "item-1")  # INSERT OR REPLACE nas transações
    row = conn.execute("SELECT category, category_overridden FROM tx WHERE id=?", (tx_id,)).fetchone()
    assert tuple(row) == ("Travel", 1)
    assert reports.tags_for(conn, [tx_id]) == {tx_id: ["viagem"]}


def test_resync_drops_transactions_gone_from_pluggy(monkeypatch):
    """Pendente que o banco reemite com outro ID ao compensar: sem reconciliar, contava 2x."""
    from datetime import date, timedelta
    from ifinance.sync import sync_item

    day = (date.today() - timedelta(days=5)).isoformat()
    old_day = (date.today() - timedelta(days=200)).isoformat()
    pending = {"id": "p-1", "accountId": "acc-card", "date": f"{day}T00:00:00Z", "description": "Mercado",
               "amount": 80.0, "type": "DEBIT", "category": "Groceries", "status": "PENDING"}
    posted = {**pending, "id": "p-1-posted", "status": "POSTED"}
    monkeypatch.setitem(TXS, "acc-card", [[pending]])
    client = PluggyClient("id", "secret", transport=make_transport({}))
    conn = db.connect(Path(":memory:"))
    sync_item(client, conn, "item-1")
    # histórico antigo (fora da janela) não pode ser apagado pela reconciliação
    db.upsert_transaction(conn, {**pending, "id": "antiga", "date": f"{old_day}T00:00:00Z"})
    reports.edit_transaction(conn, "p-1", tags=["casa"])

    monkeypatch.setitem(TXS, "acc-card", [[posted]])
    r = sync_item(client, conn, "item-1")
    assert r.removed == 1
    ids = {i for (i,) in conn.execute("SELECT id FROM transactions WHERE account_id='acc-card'")}
    assert ids == {"p-1-posted", "antiga"}
    assert conn.execute("SELECT COUNT(*) FROM tx_tags WHERE transaction_id='p-1'").fetchone()[0] == 0
    assert reports.monthly_summary(conn, day[:7])["expenses"] >= 80  # conta uma vez só
    assert reports.search_transactions(conn, month=day[:7], account_id="acc-card")["total"] == 1


def test_resync_replaces_investments(monkeypatch):
    client = PluggyClient("id", "secret", transport=make_transport({}))
    conn = db.connect(Path(":memory:"))
    sync_item_ = __import__("ifinance.sync", fromlist=["sync_item"]).sync_item
    sync_item_(client, conn, "item-1")
    conn.execute("INSERT INTO investments VALUES ('resgatado','item-1','CDB velho','FIXED_INCOME',500,'BRL','{}')")
    sync_item_(client, conn, "item-1")
    assert [r[0] for r in conn.execute("SELECT id FROM investments")] == ["inv1"]


def test_empty_response_does_not_wipe_window(monkeypatch):
    from ifinance.sync import sync_item
    client = PluggyClient("id", "secret", transport=make_transport({}))
    conn = db.connect(Path(":memory:"))
    sync_item(client, conn, "item-1")
    monkeypatch.setitem(TXS, "acc-bank", [[]])
    assert sync_item(client, conn, "item-1").removed == 0
    assert conn.execute("SELECT COUNT(*) FROM transactions WHERE account_id='acc-bank'").fetchone()[0] == 2


def test_pix_no_credito_not_double_counted():
    conn = db.connect(Path(":memory:"))
    db.upsert_item(conn, ITEM)
    for a in ACCOUNTS:
        db.upsert_account(conn, a)
    def tx(i, acc, amount, kind, cat, desc, op=None):
        db.upsert_transaction(conn, {"id": i, "accountId": acc, "date": "2026-11-30T20:41:00Z", "description": desc,
                                     "amount": amount, "type": kind, "category": cat, "operationType": op})
    tx("recarga", "acc-bank", 57.57, "CREDIT", "Transfer - Internal",
       "Valor adicionado na conta por cartão de crédito | Valor adicionado para PIX no Crédito",
       op="TRANSFERENCIA_MESMA_INSTITUICAO")
    tx("pix", "acc-bank", -57.57, "DEBIT", "Telecommunications", "Transferência enviada|TELEFONICA BRASIL S.A.", op="PIX")
    tx("cartao", "acc-card", 60.33, "DEBIT", "Telecommunications", "TELEFONICA BRAS")
    m = reports.monthly_summary(conn, "2026-11")
    assert m["expenses"] == 60.33 and m["income"] == 0
    [row] = reports.search_transactions(conn, kind="card_funded")["results"]
    assert row["id"] == "pix" and row["linked_id"] == "recarga"


def test_classification_follows_manual_category():
    """Categoria manual muda o kind: um Pix marcado como transferência própria sai do gasto."""
    conn = db.connect(Path(":memory:"))
    db.upsert_item(conn, ITEM)
    db.upsert_account(conn, ACCOUNTS[0])
    db.upsert_transaction(conn, {"id": "pix", "accountId": "acc-bank", "date": "2026-11-10T00:00:00Z",
                                 "description": "Pix para mim", "amount": -400.0, "type": "DEBIT", "category": "Transfers"})
    assert reports.monthly_summary(conn, "2026-11")["expenses"] == 400
    reports.edit_transaction(conn, "pix", "Same person transfer")
    assert reports.monthly_summary(conn, "2026-11")["expenses"] == 0
    reports.edit_transaction(conn, "pix", reset_category=True)
    assert reports.monthly_summary(conn, "2026-11")["expenses"] == 400
