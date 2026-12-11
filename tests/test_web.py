from pathlib import Path

from fastapi.testclient import TestClient

from ifinance.config import Settings
from ifinance.pluggy import PluggyClient
from ifinance.web.app import create_app

from test_sync import make_transport


def make(tmp_path: Path, client=None) -> TestClient:
    s = Settings(client_id="id", client_secret="secret", db_path=tmp_path / "t.db")
    return TestClient(create_app(s, client=client))


def test_index_and_empty_status(tmp_path):
    c = make(tmp_path)
    r = c.get("/")
    assert r.status_code == 200 and "iFinance" in r.text
    st = c.get("/api/status").json()
    assert st["items"] == [] and st["has_credentials"]


def test_demo_overview_and_transactions(tmp_path):
    c = make(tmp_path)
    assert c.post("/api/demo").status_code == 200
    st = c.get("/api/status").json()
    assert len(st["items"]) == 2 and st["months"]
    month = st["months"][1]  # um mês completo
    ov = c.get(f"/api/overview?month={month}").json()
    assert ov["summary"]["income"] >= 9500
    assert ov["net_worth"]["investments"] > 0
    assert "series" not in ov  # série mensal saiu da visão geral (o frontend não usa)
    cats = [x["category"] for x in ov["by_category"]]
    assert "Credit card payment" not in cats  # pagamento de fatura não conta como gasto
    assert "Rent" in cats

    tx = c.get(f"/api/transactions?month={month}&kind=expense&limit=5").json()
    assert tx["total"] > 5 and len(tx["results"]) == 5
    assert all(t["type"] == "DEBIT" for t in tx["results"])
    assert tx["results"][0]["category_label"]

    # sync ignora items demo
    assert c.post("/api/sync").status_code == 400
    c.delete("/api/demo")
    assert c.get("/api/status").json()["items"] == []


def test_add_item_and_sync(tmp_path):
    client = PluggyClient("id", "secret", transport=make_transport({}))
    c = make(tmp_path, client=client)
    r = c.post("/api/items", json={"itemId": "item-1"}).json()
    assert r["accounts"] == 2 and r["transactions"] == 3
    s = c.post("/api/sync").json()
    assert s["results"][0]["error"] is None
    assert c.delete("/api/items/item-1").status_code == 200
    assert c.get("/api/status").json()["items"] == []


def test_no_credentials(tmp_path):
    s = Settings(db_path=tmp_path / "t.db")
    c = TestClient(create_app(s))
    assert c.post("/api/connect-token").status_code == 400


def test_demo_reload_is_idempotent(tmp_path):
    c = make(tmp_path)
    c.post("/api/demo")
    month = c.get("/api/status").json()["months"][1]
    first = c.get(f"/api/overview?month={month}").json()["summary"]
    c.post("/api/demo")
    assert c.get(f"/api/overview?month={month}").json()["summary"] == first


def test_cashflow_matches_summary(tmp_path):
    c = make(tmp_path)
    c.post("/api/demo")
    month = c.get("/api/status").json()["months"][1]
    cf = c.get(f"/api/cashflow?month={month}").json()
    s = c.get(f"/api/overview?month={month}").json()["summary"]
    assert len(cf["days"]) in (28, 29, 30, 31)
    assert abs(sum(d["income"] for d in cf["days"]) - s["income"]) < 0.01
    assert abs(sum(d["expenses"] for d in cf["days"]) - s["expenses"]) < 0.01
    assert abs(cf["days"][-1]["cumulative"] - s["net"]) < 0.05
    assert sum(d["income_count"] for d in cf["days"]) >= 1
    assert sum(d["expense_count"] for d in cf["days"]) >= 1
    assert c.get("/dashboard").status_code == 404  # um app só: rotas no cliente (#/...)


def test_parallel_requests_do_not_mix_queries(tmp_path):
    """A Visão geral dispara vários pedidos ao mesmo tempo; cada um precisa da sua conexão."""
    from concurrent.futures import ThreadPoolExecutor
    c = make(tmp_path)
    c.post("/api/demo")
    month = c.get("/api/status").json()["months"][1]
    urls = [f"/api/overview?month={month}", f"/api/cashflow?month={month}", "/api/portfolio",
            f"/api/transactions?month={month}&limit=500"] * 10
    with ThreadPoolExecutor(max_workers=12) as pool:
        codes = list(pool.map(lambda u: c.get(u).status_code, urls))
    assert codes == [200] * len(urls)


def test_manual_category_and_tags(tmp_path):
    c = make(tmp_path)
    c.post("/api/demo")
    month = c.get("/api/status").json()["months"][1]
    tx = c.get(f"/api/transactions?month={month}&kind=expense&limit=1").json()["results"][0]
    before = {x["category"]: x["total"] for x in c.get(f"/api/overview?month={month}").json()["by_category"]}

    # categoria manual muda os totais por categoria; tags aparecem na lista e no filtro
    r = c.patch(f"/api/transactions/{tx['id']}", json={"category": "Travel", "tags": ["viagem", "Férias "]})
    assert r.status_code == 200
    after = {x["category"]: x["total"] for x in c.get(f"/api/overview?month={month}").json()["by_category"]}
    assert round(after["Travel"] - before.get("Travel", 0), 2) == round(abs(tx["amount"]), 2)
    got = c.get(f"/api/transactions?month={month}&tag=viagem").json()
    assert got["total"] == 1
    row = got["results"][0]
    assert row["category"] == "Travel" and row["category_overridden"] and row["bank_category"] == tx["category"]
    assert row["tags"] == ["Férias", "viagem"]
    tags = {t["name"]: t for t in c.get(f"/api/tags?period={month[:4]}").json()}
    assert round(tags["viagem"]["expenses"], 2) == round(abs(tx["amount"]), 2)

    # voltar à categoria do banco e tirar as tags
    c.patch(f"/api/transactions/{tx['id']}", json={"reset_category": True, "tags": []})
    row = c.get(f"/api/transactions?month={month}&kind=expense&limit=1").json()["results"][0]
    assert row["category"] == tx["category"] and not row["category_overridden"] and row["tags"] == []
    assert c.get("/api/tags").json() == []
    assert c.patch("/api/transactions/nao-existe", json={"tags": []}).status_code == 404
    assert c.patch(f"/api/transactions/{tx['id']}", json={"category": "Inventada"}).status_code == 400


def test_year_report(tmp_path):
    c = make(tmp_path)
    c.post("/api/demo")
    month = c.get("/api/status").json()["months"][1]
    y = c.get(f"/api/year?year={month[:4]}").json()
    assert len(y["months"]) == 12
    assert round(sum(m["expenses"] for m in y["months"]), 2) == round(sum(x["total"] for x in y["categories"]), 2)
    assert all(len(x["months"]) == 12 for x in y["categories"])


def test_not_mine_leaves_totals_and_bulk_edit(tmp_path):
    c = make(tmp_path)
    c.post("/api/demo")
    month = c.get("/api/status").json()["months"][1]
    before = c.get(f"/api/overview?month={month}").json()["summary"]
    exp = c.get(f"/api/transactions?month={month}&kind=expense&limit=2").json()["results"]
    inc = c.get(f"/api/transactions?month={month}&kind=income&limit=1").json()["results"]
    out_total = round(sum(abs(t["amount"]) for t in exp), 2)

    r = c.post("/api/transactions/bulk", json={"ids": [t["id"] for t in exp + inc], "not_mine": True, "add_tags": ["mãe"]})
    assert r.json()["updated"] == 3
    after = c.get(f"/api/overview?month={month}").json()["summary"]
    assert round(before["expenses"] - after["expenses"], 2) == out_total
    assert round(before["income"] - after["income"], 2) == round(abs(inc[0]["amount"]), 2)
    assert after["not_mine_out"] == out_total and after["not_mine_in"] == round(abs(inc[0]["amount"]), 2)
    lst = c.get(f"/api/transactions?month={month}&kind=not_mine").json()
    assert lst["total"] == 3 and all(t["kind"] == "not_mine" and "mãe" in t["tags"] for t in lst["results"])
    # o cashflow diário (gráfico do mês) também deixa de contar
    cf = c.get(f"/api/cashflow?month={month}").json()["days"]
    assert round(sum(d["expenses"] for d in cf), 2) == round(after["expenses"], 2)

    c.patch(f"/api/transactions/{exp[0]['id']}", json={"not_mine": False})
    assert c.get(f"/api/transactions?month={month}&kind=not_mine").json()["total"] == 2
    assert c.post("/api/transactions/bulk", json={"ids": ["nao-existe"], "not_mine": True}).status_code == 404


def test_input_validation(tmp_path):
    c = make(tmp_path)
    for url in ("/api/overview?month=2026-13", "/api/cashflow?month=dez", "/api/transactions?limit=0",
                "/api/transactions?limit=99999", "/api/transactions?offset=-1", "/api/transactions?kind=xyz",
                "/api/tags?period=2026-1", "/api/year?year=12", "/api/sync?days=0"):
        r = c.get(url) if "sync" not in url else c.post(url)
        assert r.status_code == 422, url


def test_sync_is_exclusive(tmp_path):
    import threading
    gate, entered = threading.Event(), threading.Event()
    gate.set()
    transport = make_transport({})

    def slow(req):
        if req.url.path == "/items/item-1":
            entered.set()
            gate.wait(5)
        return transport.handle_request(req)

    import httpx
    client = PluggyClient("id", "secret", transport=httpx.MockTransport(slow))
    c = make(tmp_path, client=client)
    assert c.post("/api/items", json={"itemId": "item-1"}).status_code == 200
    gate.clear(); entered.clear()
    out = {}
    t = threading.Thread(target=lambda: out.setdefault("r", c.post("/api/sync")))
    t.start()
    assert entered.wait(5)
    assert c.post("/api/sync").status_code == 409
    assert c.post("/api/items", json={"itemId": "item-1"}).status_code == 409
    gate.set(); t.join(5)
    assert out["r"].status_code == 200
    assert c.post("/api/sync").status_code == 200  # lock liberado


def test_duplicates_review(tmp_path):
    from ifinance import db

    c = make(tmp_path)
    c.post("/api/demo")
    conn = db.connect(tmp_path / "t.db")
    base = {"accountId": "demo-nu-card", "description": "Padaria", "amount": 12.5, "type": "DEBIT", "category": "Bakeries"}
    db.upsert_transaction(conn, {**base, "id": "d1", "date": "2026-11-20T08:00:00Z"})
    db.upsert_transaction(conn, {**base, "id": "d2", "date": "2026-11-20T08:00:05Z"})
    conn.commit()
    before = c.get("/api/overview?month=2026-11").json()["summary"]["expenses"]

    pairs = c.get("/api/duplicates").json()
    pair = next(p for p in pairs if p["transaction"]["id"] == "d2")
    assert pair["original"]["id"] == "d1" and pair["transaction"]["duplicate_of"] == "d1"
    page = c.get("/api/transactions?kind=possible_duplicate&limit=500").json()
    assert "d2" in {t["id"] for t in page["results"]}

    assert c.patch("/api/transactions/d2", json={"duplicate": True}).json()["updated"] == 1
    after = c.get("/api/overview?month=2026-11").json()["summary"]["expenses"]
    assert round(before - after, 2) == 12.5
    assert c.get("/api/transactions?kind=duplicate").json()["results"][0]["id"] == "d2"
    assert all(p["transaction"]["id"] != "d2" for p in c.get("/api/duplicates").json())

    c.patch("/api/transactions/d2", json={"duplicate": False, "not_duplicate": True})
    assert c.get("/api/overview?month=2026-11").json()["summary"]["expenses"] == before
    assert all(p["transaction"]["id"] != "d2" for p in c.get("/api/duplicates").json())


def test_split_expense_between_people(tmp_path):
    c = make(tmp_path)
    c.post("/api/demo")
    month = c.get("/api/status").json()["months"][1]
    before = c.get(f"/api/overview?month={month}").json()["summary"]
    tx = c.get(f"/api/transactions?month={month}&kind=expense&limit=1").json()["results"][0]
    total = abs(tx["amount"])
    mae, irmao = round(total / 2, 2), round(total / 4, 2)

    r = c.patch(f"/api/transactions/{tx['id']}", json={"split": [{"person": "Mãe", "amount": mae}, {"person": "Irmão", "amount": irmao}]})
    assert r.status_code == 200
    after = c.get(f"/api/overview?month={month}").json()["summary"]
    # só a sua parte conta como gasto; a dos outros aparece como "de outras pessoas"
    assert round(before["expenses"] - after["expenses"], 2) == round(mae + irmao, 2)
    assert round(after["not_mine_out"] - before["not_mine_out"], 2) == round(mae + irmao, 2)
    cats = {x["category"]: x["total"] for x in c.get(f"/api/overview?month={month}").json()["by_category"]}
    cats_before_total = round(sum(cats.values()), 2)
    assert cats_before_total == round(after["expenses"], 2)
    cf = c.get(f"/api/cashflow?month={month}").json()["days"]
    assert round(sum(d["expenses"] for d in cf), 2) == round(after["expenses"], 2)

    row = c.get(f"/api/transactions?month={month}&q={tx['description'][:12]}").json()["results"]
    row = next(t for t in row if t["id"] == tx["id"])
    assert row["kind"] == "expense" and round(row["my_share"], 4) == round(1 - (mae + irmao) / total, 4)
    assert [p["person"] for p in row["splits"]] == ["Mãe", "Irmão"]
    people = {p["person"]: p for p in c.get(f"/api/people?period={month}").json()}
    assert round(people["Mãe"]["owed"], 2) == mae and people["Irmão"]["count"] == 1

    # mais que o valor da transação é recusado; lista vazia desfaz
    assert c.patch(f"/api/transactions/{tx['id']}", json={"split": [{"person": "Mãe", "amount": total + 1}]}).status_code == 400
    c.patch(f"/api/transactions/{tx['id']}", json={"split": []})
    assert c.get(f"/api/overview?month={month}").json()["summary"]["expenses"] == before["expenses"]
    assert c.get(f"/api/people?period={month}").json() == []


def test_split_same_description_is_proportional(tmp_path):
    from ifinance import db, reports
    conn = db.connect(tmp_path / "t.db")
    from ifinance.demo import seed
    seed(conn)
    desc, n = conn.execute(
        "SELECT description, COUNT(*) FROM transactions WHERE type='DEBIT' GROUP BY 1 HAVING COUNT(*) > 1 "
        "AND COUNT(DISTINCT ABS(amount)) >= 1 ORDER BY 2 DESC LIMIT 1").fetchone()
    first = conn.execute("SELECT id, amount FROM transactions WHERE description=? ORDER BY date LIMIT 1", (desc,)).fetchone()
    reports.edit_transaction(conn, first["id"], split=[("Mãe", abs(first["amount"]) / 2)], same_description=True)
    shares = {r[0] for r in conn.execute("SELECT ROUND(my_share, 6) FROM transactions WHERE description=?", (desc,))}
    assert shares == {0.5} and conn.execute("SELECT COUNT(*) FROM tx_splits").fetchone()[0] == n


def test_bulk_split_by_percentage(tmp_path):
    c = make(tmp_path)
    c.post("/api/demo")
    month = c.get("/api/status").json()["months"][1]
    before = c.get(f"/api/overview?month={month}").json()["summary"]
    txs = c.get(f"/api/transactions?month={month}&kind=expense&limit=3").json()["results"]
    total = sum(abs(t["amount"]) for t in txs)

    r = c.post("/api/transactions/bulk", json={"ids": [t["id"] for t in txs],
                                               "split_shares": [{"person": "Mãe", "share": 0.5}, {"person": "Irmão", "share": 0.25}]})
    assert r.status_code == 200 and r.json()["updated"] == 3
    after = c.get(f"/api/overview?month={month}").json()["summary"]
    assert round(before["expenses"] - after["expenses"], 2) == round(total * 0.75, 2)
    people = {p["person"]: p for p in c.get(f"/api/people?period={month}").json()}
    assert round(people["Mãe"]["owed"], 2) == round(total * 0.5, 2) and people["Irmão"]["count"] == 3

    over = c.post("/api/transactions/bulk", json={"ids": [txs[0]["id"]], "split_shares": [{"person": "A", "share": 0.7}, {"person": "B", "share": 0.4}]})
    assert over.status_code == 400
    assert c.post("/api/transactions/bulk", json={"ids": [txs[0]["id"]], "split_shares": [{"person": "A", "share": 1.5}]}).status_code == 422
    c.post("/api/transactions/bulk", json={"ids": [t["id"] for t in txs], "split_shares": []})
    assert c.get(f"/api/overview?month={month}").json()["summary"]["expenses"] == before["expenses"]


def test_plan_lists_future_installments(tmp_path):
    from datetime import date
    from ifinance import db, reports
    from ifinance.demo import seed
    conn = db.connect(tmp_path / "t.db")
    seed(conn)
    today = date.today()
    nxt = reports._shift_month(today.strftime("%Y-%m"), 1)
    acc = conn.execute("SELECT id FROM accounts WHERE type='CREDIT' LIMIT 1").fetchone()[0]
    for k in (1, 2, 3):  # compra de 3x 100: parcelas nos próximos 3 meses
        m = reports._shift_month(today.strftime("%Y-%m"), k)
        conn.execute(
            "INSERT INTO transactions (id, account_id, date, description, amount, type, category, status, currency, raw,"
            " day, month, installment, installments) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (f"plan-{k}", acc, f"{m}-10", f"Loja Teste {k}/3", 100.0, "DEBIT", "Shopping", "PENDING", "BRL", "{}",
             f"{m}-10", m, k, 3),
        )
    conn.execute("UPDATE transactions SET kind=NULL")
    conn.commit()
    p = reports.plan(conn, 12)
    assert len(p["months"]) == 12 and p["months"][0]["month"] == nxt
    assert p["months"][0]["installments"] >= 100 and p["months"][3]["installments"] == 0
    loja = next(g for g in p["plans"] if g["description"] == "Loja Teste")
    assert loja["remaining"] == 3 and loja["monthly"] == 100 and loja["total_left"] == 300
    assert p["avg_daily"] <= p["avg_expenses"]

    c = make(tmp_path)
    r = c.get("/api/plan?ahead=6")
    assert r.status_code == 200 and len(r.json()["months"]) == 6
    assert c.get("/api/plan?ahead=99").status_code == 422
