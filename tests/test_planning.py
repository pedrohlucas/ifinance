"""Regras, caixa de revisão, nomes juntados, acerto de contas, orçamento, reserva e assinaturas."""
from datetime import date, timedelta
from pathlib import Path

from ifinance import db, planning, reports
from ifinance.demo import _tx, seed
from ifinance.names import payee_key

from test_web import make


def _conn(tmp_path: Path):
    conn = db.connect(tmp_path / "t.db")
    seed(conn)
    return conn


def _pix(conn, tx_id, desc, amount, d=None, kind="DEBIT"):
    _tx(conn, tx_id, "demo-nu-cc", d or date.today() - timedelta(days=3), desc, amount, kind, "Transfers")
    conn.commit()


def test_payee_key_joins_variants():
    a = payee_key("Transferência enviada pelo Pix|Diego Aparecido Ribeiro de Souza")
    b = payee_key("Transferência enviada pelo Pix|DIEGO APARECIDO RIBEIRO DE SOUZA")
    assert a == b == "diegoaparecidoribeirodesouza"
    assert payee_key("Magazine Luiza 3/5") == payee_key("Magazine Luiza 4/5") == "magazineluiza"
    assert payee_key("Parcela Paga | Reforma") == "reforma"
    # prefixo do processador e código no fim não separam a mesma loja
    assert payee_key("Dm*Spotify") == payee_key("Dl*Spotify P47b6") == payee_key("Ebn*Spotify") == "spotify"
    assert payee_key("Apple.Com/Bill") == payee_key("Applecombill")
    assert payee_key("Pix|FULANO DE TAL 35504288800") == "fulanodetal"


def test_rule_sets_category_and_owner_and_manual_wins(tmp_path):
    conn = _conn(tmp_path)
    _pix(conn, "p1", "Transferência enviada pelo Pix|Diego Souza", -40)
    _pix(conn, "p2", "Transferência enviada pelo Pix|DIEGO SOUZA", -40)
    _pix(conn, "p3", "Transferência enviada pelo Pix|Fulano", -99)

    prev = planning.preview_rule(conn, "diego")
    assert prev["count"] == 2

    rule = planning.create_rule(conn, "Diego", "Wellness", None)
    assert rule["matches"] == 2
    cats = dict(conn.execute("SELECT id, category FROM tx WHERE id IN ('p1','p2','p3')").fetchall())
    assert cats == {"p1": "Wellness", "p2": "Wellness", "p3": "Transfers"}

    # regra "não é minha" tira dos totais…
    planning.create_rule(conn, "Fulano", None, "not_mine")
    assert conn.execute("SELECT kind FROM transactions WHERE id='p3'").fetchone()[0] == "not_mine"
    # …mas a edição manual vence a regra
    reports.edit_transactions(conn, ["p3"], not_mine=False)
    assert conn.execute("SELECT kind FROM transactions WHERE id='p3'").fetchone()[0] == "expense"
    reports.edit_transactions(conn, ["p1"], category="Groceries")
    assert conn.execute("SELECT category FROM tx WHERE id='p1'").fetchone()[0] == "Groceries"

    # sync novo do mesmo nome já entra com a regra
    _pix(conn, "p4", "Transferência enviada pelo Pix|Diego Souza", -40)
    reports._ensure(conn)
    assert conn.execute("SELECT category FROM tx WHERE id='p4'").fetchone()[0] == "Wellness"

    # apagar a regra devolve a categoria do banco
    assert planning.delete_rule(conn, rule["id"])
    assert conn.execute("SELECT category FROM tx WHERE id='p2'").fetchone()[0] == "Transfers"


def test_review_queue(tmp_path):
    conn = _conn(tmp_path)
    q = planning.review_queue(conn, 5)
    assert q["total"] > 5 and len(q["results"]) == 5
    first = q["results"][0]["id"]
    planning.mark_reviewed(conn, [first])
    assert planning.review_queue(conn, 5)["total"] == q["total"] - 1
    # editar marca como conferida
    second = q["results"][1]["id"]
    reports.edit_transactions(conn, [second], tags=["x"])
    assert planning.review_queue(conn, 5)["total"] == q["total"] - 2
    # tudo antes de hoje
    planning.mark_reviewed(conn, before=(date.today() + timedelta(days=1)).isoformat())
    assert planning.review_queue(conn, 5)["total"] == 0


def test_settle_with_payment_from_pix(tmp_path):
    conn = _conn(tmp_path)
    _pix(conn, "loan", "Parcela Paga | Reforma", -800)
    reports.edit_transactions(conn, ["loan"], split=[("Mãe", 400), ("Irmão", 200)])
    _pix(conn, "mom", "Transferência Recebida|Maria", 300, kind="CREDIT")
    income_before = reports._month_totals(conn, date.today().strftime("%Y-%m"), date.today().strftime("%Y-%m"))

    s = planning.settle(conn)
    mae = next(p for p in s["people"] if p["person"] == "Mãe")
    assert mae["owed"] == 400 and mae["balance"] == 400
    assert any(t["id"] == "mom" for t in s["incoming"])

    planning.add_payment(conn, "Mãe", transaction_id="mom")
    mae = next(p for p in planning.settle(conn)["people"] if p["person"] == "Mãe")
    assert mae["paid"] == 300 and mae["balance"] == 100
    # o Pix da mãe deixou de ser receita sua
    m = date.today().strftime("%Y-%m")
    assert reports._month_totals(conn, m, m)[m]["income"] == round(income_before[m]["income"] - 300, 2)

    pid = mae["payments"][0]["id"]
    assert planning.delete_payment(conn, pid)
    assert conn.execute("SELECT kind FROM transactions WHERE id='mom'").fetchone()[0] == "income"


def test_budgets_reserve_subscriptions(tmp_path):
    conn = _conn(tmp_path)
    month = date.today().strftime("%Y-%m")
    planning.set_budget(conn, "Rent", 3000)
    b = planning.budgets(conn, month)
    rent = next(i for i in b["items"] if i["category"] == "Rent")
    assert rent["amount"] == 3000 and rent["avg"] > 0 and b["items"][0]["amount"] is not None
    planning.set_budget(conn, "Rent", None)
    assert next(i for i in planning.budgets(conn, month)["items"] if i["category"] == "Rent")["amount"] is None

    planning.set_reserve_goal(conn, 6, reports._shift_month(month, 6))
    r = planning.reserve_goal(conn)
    assert r["target_months"] == 6 and r["months_left"] == 6
    assert abs(r["target"] - 6 * r["monthly_expenses"]) < 0.1
    assert abs(r["per_month"] - r["missing"] / 6) < 0.01

    subs = planning.subscriptions(conn)
    names = {s["payee"].split("|")[0] for s in subs["items"]}
    assert {"netflix", "spotify", "aluguel"} <= names  # assinaturas e contas fixas
    assert all(s["months"] >= 3 for s in subs["items"])


def test_api_endpoints(tmp_path):
    c = make(tmp_path)
    c.post("/api/demo")
    assert c.get("/api/rules").json() == []
    assert c.get("/api/rules/preview?q=enel").json()["count"] > 0
    r = c.post("/api/rules", json={"label": "Enel", "category": "Utilities"})
    assert r.status_code == 200 and r.json()["matches"] > 0 and r.json()["category_label"]
    assert c.post("/api/rules", json={"label": "Enel"}).status_code == 400  # não faz nada
    assert c.delete(f"/api/rules/{r.json()['id']}").status_code == 200

    q = c.get("/api/review?limit=3").json()
    assert len(q["results"]) == 3
    assert c.post("/api/review", json={"ids": [q["results"][0]["id"]]}).json()["updated"] == 1

    assert c.put("/api/budgets", json={"category": "Rent", "amount": 2500}).status_code == 200
    assert any(i["amount"] == 2500 for i in c.get("/api/budgets").json()["items"])
    assert c.put("/api/reserve", json={"target_months": 3, "deadline": "2099-01"}).status_code == 200
    assert c.put("/api/reserve", json={"target_months": 99, "deadline": "2099-01"}).status_code == 422
    assert "items" in c.get("/api/subscriptions").json()
    assert c.post("/api/payments", json={"person": "Mãe", "amount": 50}).status_code == 200
    assert c.get("/api/settle").json()["people"][0]["paid"] == 50
