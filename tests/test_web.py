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
    assert len(ov["series"]) == 12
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
