"""Análise da fatura do cartão (bills.card_bill e /api/card-bill)."""
from datetime import date
from pathlib import Path

from ifinance import bills, db, reports

from test_web import make

TODAY = date(2026, 12, 13)


def _setup(conn):
    db.upsert_item(conn, {"id": "it", "status": "UPDATED", "connector": {"name": "Banco"}})
    db.upsert_account(conn, {"id": "card", "itemId": "it", "type": "CREDIT", "subtype": "CREDIT_CARD",
                             "name": "Cartão", "balance": 0, "currencyCode": "BRL",
                             "creditData": {"balanceDueDate": "2026-12-01"}})
    db.upsert_account(conn, {"id": "cc", "itemId": "it", "type": "BANK", "subtype": "CHECKING_ACCOUNT",
                             "name": "Conta", "balance": 0, "currencyCode": "BRL"})
    n = 0

    def tx(day, desc, amount, bill, typ="DEBIT", cat="Shopping", inst=None, of=None, status="POSTED", acc="card"):
        nonlocal n
        n += 1
        meta = {"billForecastDate": bill}
        if inst:
            meta |= {"installmentNumber": inst, "totalInstallments": of}
        db.upsert_transaction(conn, {
            "id": f"t{n}", "accountId": acc, "date": f"{day}T12:00:00.000Z", "description": desc,
            "amount": amount, "type": typ, "category": cat, "status": status, "currencyCode": "BRL",
            "creditCardMetadata": meta if acc == "card" else None,
        })
        return f"t{n}"

    # fatura de dezembro (fechada): 22/10 a 21/11
    tx("2026-10-25", "Mercado", 300, "2026-12", cat="Groceries")
    tx("2026-11-21", "Loja 1/3", 100, "2026-12", inst=1, of=3)
    # fatura de janeiro (aberta): de 22/11 em diante
    tx("2026-11-22", "Loja 2/3", 100, "2027-01", inst=2, of=3, status="PENDING")
    tx("2026-11-30", "Pagamento recebido", 400, "2027-01", typ="CREDIT", cat="Credit card payment")
    mine = tx("2026-12-01", "Restaurante", 200, "2027-01", cat="Eating out", status="PENDING")
    other = tx("2026-12-05", "Presente", 150, "2027-01", status="PENDING")
    tx("2026-12-06", "Estorno", 20, "2027-01", typ="CREDIT", cat="Shopping", status="PENDING")
    tx("2026-12-09", "IOF de compra internacional", 4, "2027-01", cat="Tax on financial operations", status="PENDING")
    # fatura de fevereiro (futura)
    tx("2026-12-22", "Loja 3/3", 100, "2027-02", inst=3, of=3, status="PENDING")
    tx("2026-11-30", "Pagamento de fatura", -400, None, cat="Credit card payment", acc="cc")
    conn.commit()
    reports.edit_transactions(conn, [other], not_mine=True)
    reports.edit_transactions(conn, [mine], split=[("Ana", 50)])
    return mine, other


def test_open_bill_is_next_month_and_totals(tmp_path: Path):
    conn = db.connect(tmp_path / "t.db")
    _setup(conn)
    r = bills.card_bill(conn, today=TODAY)
    assert r["bill"] == r["open_bill"] == "2027-01" and r["status"] == "open"
    assert r["due_date"] == "2027-01-01"
    t = r["totals"]
    # 100 + 200 + 150 + 4 − 20; o pagamento da fatura anterior fica de fora
    assert t["total"] == 434 and t["charges"] == 454 and t["credits"] == 20
    assert t["not_mine"] == 150 and t["split_others"] == 50
    assert round(t["mine"] + r["others"], 2) == t["total"]
    assert t["old_installments"] == 100 and t["new_installments"] == 0 and t["fees"] == 4
    assert r["people"] == [{"person": "Ana", "amount": 50}]
    assert r["previous"]["bill"] == "2026-12" and r["previous"]["total"] == 400
    assert all(x["kind"] != "bill_payment" for x in r["transactions"])
    assert [b["status"] for b in r["bills"]] == ["closed", "open", "future"]


def test_closed_and_future_bills(tmp_path: Path):
    conn = db.connect(tmp_path / "t.db")
    _setup(conn)
    dec = bills.card_bill(conn, "2026-12", TODAY)
    assert dec["status"] == "closed" and dec["totals"]["total"] == 400
    assert dec["totals"]["new_installments"] == 100 and dec["totals"]["one_time"] == 300
    assert dec["closes_on"] == "2026-11-30" and not dec["closes_estimated"]
    feb = bills.card_bill(conn, "2027-02", TODAY)
    assert feb["status"] == "future" and feb["previous"]["bill"] == "2027-01"


def test_api_card_bill(tmp_path: Path):
    c = make(tmp_path)
    r = c.get("/api/card-bill").json()
    assert r["has_card"] is False and r["transactions"] == []
    assert c.get("/api/card-bill?bill=2026-13").status_code == 422
