from __future__ import annotations

import sqlite3
import threading
from contextlib import contextmanager
from datetime import date
from pathlib import Path
from typing import Annotated, Literal

from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import FileResponse, HTMLResponse
from fastapi.staticfiles import StaticFiles

from .. import bills, db, planning, portfolio, reports
from ..categories import PT as CATEGORY_PT
from ..categories import label as category_label
from ..config import Settings
from ..pluggy import PluggyClient, PluggyError
from ..sync import sync_all, sync_item
from . import schemas as S

# Parâmetros validados na borda: mês fora do formato virava consulta vazia (ou erro 500 em split).
Month = Annotated[str | None, Query(pattern=r"^\d{4}-(0[1-9]|1[0-2])$", description="AAAA-MM")]
Period = Annotated[str | None, Query(pattern=r"^\d{4}(-(0[1-9]|1[0-2]))?$", description="AAAA ou AAAA-MM")]
TxKind = Literal["expense", "income", "refund", "own_transfer", "bill_payment", "investment",
                 "card_funded", "not_mine", "duplicate", "other", "possible_duplicate"]

# Build do frontend (frontend/ -> npm run build). Um app só, roteado no cliente (#/...).
DIST = Path(__file__).parent / "dist"

NOT_BUILT = """<!doctype html><meta charset="utf-8"><title>iFinance</title>
<body style="font-family:system-ui;max-width:560px;margin:60px auto;padding:0 16px;line-height:1.5">
<h2>Frontend ainda não compilado</h2>
<p>Rode uma vez:</p><pre style="background:#eee;padding:12px;border-radius:8px">cd frontend
npm install
npm run build</pre>
<p>Ou, para desenvolver com recarga automática: <code>npm run dev</code> (abre em http://localhost:5173).</p>
<p>A API está no ar em <a href="/api/docs">/api/docs</a>.</p></body>"""


def create_app(settings: Settings | None = None, client: PluggyClient | None = None) -> FastAPI:
    s = settings or Settings.from_env(require_credentials=False)
    # Uma conexão SQLite por thread: o FastAPI roda rotas síncronas em paralelo num pool de threads,
    # e uma conexão compartilhada mistura resultados de consultas simultâneas.
    local = threading.local()

    def cx() -> sqlite3.Connection:
        conn = getattr(local, "conn", None)
        if conn is None:
            conn = local.conn = db.connect(s.db_path)
        return conn

    cx()  # cria o schema já na subida
    app = FastAPI(title="iFinance", docs_url="/api/docs", redoc_url=None, openapi_url="/api/openapi.json")

    # Um cliente só: reaproveita a apiKey (vale 2h) e as conexões HTTP entre sincronizações.
    clients: list[PluggyClient] = [client] if client is not None else []
    sync_lock = threading.Lock()

    def pluggy() -> PluggyClient:
        if not clients:
            if not s.has_credentials:
                raise HTTPException(400, "Configure PLUGGY_CLIENT_ID e PLUGGY_CLIENT_SECRET no .env e reinicie o app.")
            clients.append(PluggyClient(s.client_id, s.client_secret, s.base_url))
        return clients[0]

    @contextmanager
    def exclusive_sync():
        """Duas sincronizações ao mesmo tempo gravariam as mesmas linhas e uma apagaria as da outra
        na reconciliação. A segunda recebe 409 em vez de esperar."""
        if not sync_lock.acquire(blocking=False):
            raise HTTPException(409, "Já tem uma sincronização em andamento. Aguarde terminar.")
        try:
            yield
        finally:
            sync_lock.release()

    @app.get("/api/status", response_model=S.Status)
    def status():
        return {
            "has_credentials": s.has_credentials,
            "items": reports.items(cx()),
            "months": reports.available_months(cx()),
            "today": date.today().isoformat(),
        }

    @app.get("/api/overview", response_model=S.Overview)
    def overview(month: Month = None):
        month = month or date.today().strftime("%Y-%m")
        summary = reports.monthly_summary(cx(), month)
        return {
            "month": month,
            "summary": {k: summary[k] for k in ("income", "expenses", "net", "not_mine_out", "not_mine_in")},
            "by_category": [
                {"category": c, "category_label": category_label(c), "total": t}
                for c, t in summary["by_category"]
            ],
            "net_worth": reports.net_worth(cx()),
            "card": reports.card_summary(cx()),
            "accounts": reports.accounts(cx()),
            "investments": reports.investments(cx()),
        }

    @app.get("/api/cashflow", response_model=S.Cashflow)
    def cashflow(month: Month = None):
        return reports.daily_cashflow(cx(), month or date.today().strftime("%Y-%m"))

    @app.get("/api/year", response_model=S.YearReport)
    def year(year: Annotated[int | None, Query(ge=2000, le=2100)] = None):
        rep = reports.year_report(cx(), year or date.today().year)
        for row in (*rep["categories"], *rep["biggest"]):
            row["category_label"] = category_label(row["category"])
        return rep

    @app.get("/api/transactions", response_model=S.TransactionPage)
    def transactions(
        month: Month = None, account: str | None = None, category: str | None = None,
        q: Annotated[str | None, Query(max_length=100)] = None, kind: TxKind | None = None,
        tag: str | None = None,
        limit: Annotated[int, Query(ge=1, le=3000)] = 50, offset: Annotated[int, Query(ge=0)] = 0,
    ):
        """`kind=expense` inclui estornos (abatem o gasto); `kind=possible_duplicate` lista as
        possíveis duplicatas."""
        res = reports.search_transactions(cx(), month, account, category, q, kind, tag, limit, offset)
        for r in res["results"]:
            r["category_label"] = category_label(r["category"])
        res["categories"] = [{"value": c, "label": category_label(c)} for c in reports.categories(cx())]
        return res

    @app.patch("/api/transactions/{tx_id}", response_model=S.EditResult)
    def edit_transaction(tx_id: str, body: S.TransactionEdit):
        if body.category and body.category not in CATEGORY_PT:
            raise HTTPException(400, f"Categoria desconhecida: {body.category}")
        try:
            n = reports.edit_transaction(
                cx(), tx_id, body.category, body.reset_category, body.tags, body.same_description, body.not_mine,
                body.duplicate, body.not_duplicate,
                None if body.split is None else [(p.person, p.amount) for p in body.split],
            )
        except KeyError:
            raise HTTPException(404, "Transação não encontrada") from None
        except ValueError as e:
            raise HTTPException(400, str(e)) from None
        return {"updated": n}

    @app.post("/api/transactions/bulk", response_model=S.EditResult)
    def bulk_edit(body: S.BulkEdit):
        if body.category and body.category not in CATEGORY_PT:
            raise HTTPException(400, f"Categoria desconhecida: {body.category}")
        if len(body.ids) > 2000:
            raise HTTPException(400, "Selecione até 2000 transações por vez.")
        try:
            n = reports.edit_transactions(
                cx(), body.ids, body.category, body.reset_category, None, body.add_tags,
                body.not_mine, body.same_description, body.duplicate, body.not_duplicate,
                split_shares=None if body.split_shares is None else [(p.person, p.share) for p in body.split_shares],
            )
        except KeyError as e:
            raise HTTPException(404, f"Transação não encontrada: {e.args[0]}") from None
        except ValueError as e:
            raise HTTPException(400, str(e)) from None
        return {"updated": n}

    @app.get("/api/duplicates", response_model=list[S.DuplicatePair])
    def duplicates():
        """Possíveis duplicatas para revisar: mesma conta, tipo, valor e descrição em até 1 dia.
        Ainda contam nos totais. Confirme com PATCH {duplicate: true} na `transaction` ou dispense
        com {not_duplicate: true}."""
        pairs = reports.duplicates(cx())
        for p in pairs:
            for t in p.values():
                t["category_label"] = category_label(t["category"])
        return pairs

    @app.get("/api/category-options", response_model=list[S.CategoryOption])
    def category_options():
        """Categorias que dá para escolher à mão (rótulos repetidos aparecem uma vez)."""
        seen: dict[str, str] = {}
        for key, lbl in CATEGORY_PT.items():
            seen.setdefault(lbl, key)
        return sorted(({"value": k, "label": lbl} for lbl, k in seen.items()), key=lambda o: o["label"])

    @app.get("/api/tags", response_model=list[S.TagTotal])
    def tags(period: Period = None):
        return reports.tag_totals(cx(), period)

    @app.get("/api/plan", response_model=S.Plan)
    def get_plan(ahead: Annotated[int, Query(ge=1, le=36)] = 12):
        """Base para simular uma compra parcelada: parcelas já assumidas e médias de renda/gasto."""
        return reports.plan(cx(), ahead)

    @app.get("/api/card-bill", response_model=S.CardBill)
    def get_card_bill(bill: Month = None):
        """Uma fatura do cartão (AAAA-MM = mês do vencimento). Sem `bill`, a fatura aberta."""
        res = bills.card_bill(cx(), bill)
        for c in res.get("by_category", []):
            c["category_label"] = category_label(c["category"])
        for t in res["transactions"]:
            t["category_label"] = category_label(t["category"])
        return res

    @app.get("/api/people", response_model=list[S.PersonTotal])
    def people(period: Period = None):
        """Com quem você dividiu gastos no período e quanto foi a parte de cada pessoa."""
        return reports.people_totals(cx(), period)

    # --- regras automáticas ---------------------------------------------
    def _rule_out(r: dict) -> dict:
        return {**r, "category_label": category_label(r["category"]) if r["category"] else None}

    @app.get("/api/rules", response_model=list[S.Rule])
    def rules():
        return [_rule_out(r) for r in planning.list_rules(cx())]

    @app.get("/api/rules/preview", response_model=S.RulePreview)
    def rule_preview(q: Annotated[str, Query(min_length=1, max_length=80)]):
        """Quantas transações uma regra com esse texto pegaria."""
        return planning.preview_rule(cx(), q)

    @app.post("/api/rules", response_model=S.Rule)
    def create_rule(body: S.RuleIn):
        """Cria a regra e aplica a todas as transações que ela pega (inclusive as já editadas)."""
        try:
            return _rule_out(planning.create_rule(cx(), body.label, body.category, body.owner))
        except ValueError as e:
            raise HTTPException(400, str(e)) from None

    @app.delete("/api/rules/{rule_id}", response_model=S.Message)
    def delete_rule(rule_id: int):
        if not planning.delete_rule(cx(), rule_id):
            raise HTTPException(404, "Regra não encontrada")
        return {"ok": str(rule_id)}

    # --- caixa de revisão ------------------------------------------------
    def _with_labels(txs: list[dict]) -> list[dict]:
        for t in txs:
            t["category_label"] = category_label(t["category"])
        return txs

    @app.get("/api/review", response_model=S.ReviewQueue)
    def review(limit: Annotated[int, Query(ge=1, le=100)] = 20):
        """Transações ainda não conferidas (as que uma regra decide não entram)."""
        q = planning.review_queue(cx(), limit)
        _with_labels(q["results"])
        return q

    @app.post("/api/review", response_model=S.EditResult)
    def mark_review(body: S.ReviewIn):
        return {"updated": planning.mark_reviewed(cx(), body.ids, body.reviewed, body.before)}

    # --- acerto de contas ------------------------------------------------
    @app.get("/api/settle", response_model=S.Settle)
    def get_settle():
        res = planning.settle(cx())
        _with_labels(res["incoming"])
        return res

    @app.post("/api/payments", response_model=S.Message)
    def add_payment(body: S.PaymentIn):
        """Registra um pagamento de/para uma pessoa. Com transaction_id (Pix recebido), essa entrada
        sai da sua receita: era a pessoa devolvendo a parte dela."""
        try:
            pid = planning.add_payment(cx(), body.person, body.amount, body.day, body.transaction_id, body.note)
        except KeyError:
            raise HTTPException(404, "Transação não encontrada") from None
        except ValueError as e:
            raise HTTPException(400, str(e)) from None
        return {"ok": str(pid)}

    @app.delete("/api/payments/{payment_id}", response_model=S.Message)
    def delete_payment(payment_id: int):
        if not planning.delete_payment(cx(), payment_id):
            raise HTTPException(404, "Pagamento não encontrado")
        return {"ok": str(payment_id)}

    # --- orçamento, reserva, assinaturas ---------------------------------
    @app.get("/api/budgets", response_model=S.Budgets)
    def get_budgets(month: Month = None):
        res = planning.budgets(cx(), month or date.today().strftime("%Y-%m"))
        for i in res["items"]:
            i["category_label"] = category_label(i["category"])
        return res

    @app.put("/api/budgets", response_model=S.Message)
    def put_budget(body: S.BudgetIn):
        """Define o teto mensal de uma categoria; amount vazio ou 0 remove."""
        try:
            planning.set_budget(cx(), body.category, body.amount)
        except ValueError as e:
            raise HTTPException(400, str(e)) from None
        return {"ok": body.category}

    @app.get("/api/reserve", response_model=S.ReserveGoal)
    def get_reserve():
        return planning.reserve_goal(cx())

    @app.put("/api/reserve", response_model=S.ReserveGoal)
    def put_reserve(body: S.ReserveGoalIn):
        try:
            planning.set_reserve_goal(cx(), body.target_months, body.deadline)
        except ValueError as e:
            raise HTTPException(400, str(e)) from None
        return planning.reserve_goal(cx())

    @app.get("/api/subscriptions", response_model=S.Subscriptions)
    def get_subscriptions():
        """Cobranças que se repetem todo mês com valor parecido (Pix/TED ficam de fora)."""
        res = planning.subscriptions(cx())
        for i in res["items"]:
            i["category_label"] = category_label(i["category"])
        return res

    @app.get("/api/portfolio", response_model=S.Portfolio)
    def get_portfolio():
        return portfolio.portfolio(cx())

    @app.post("/api/sync", response_model=S.SyncResponse)
    def sync(days: Annotated[int, Query(ge=1, le=365)] = 90):
        ids = [i for i in db.known_item_ids(cx(), s.item_ids) if not i.startswith("demo-")]
        if not ids:
            raise HTTPException(400, "Nenhuma conexão real ainda. Conecte um banco na aba Conexões.")
        with exclusive_sync():
            return {"results": [r.__dict__ for r in sync_all(pluggy(), cx(), ids, days=days)]}

    @app.post("/api/connect-token", response_model=S.ConnectToken)
    def connect_token(item_id: str | None = None):
        try:
            return {"accessToken": pluggy().create_connect_token(item_id)}
        except PluggyError as e:
            raise HTTPException(502, str(e)) from e

    @app.post("/api/items", response_model=S.SyncResult)
    def add_item(body: S.ItemIn):
        with exclusive_sync():
            try:
                return sync_item(pluggy(), cx(), body.itemId).__dict__
            except PluggyError as e:
                cx().rollback()
                raise HTTPException(502, str(e)) from e

    @app.delete("/api/items/{item_id}", response_model=S.Message)
    def remove_item(item_id: str):
        db.delete_item(cx(), item_id)
        return {"ok": item_id}

    @app.post("/api/demo", response_model=S.Message)
    def load_demo():
        from ..demo import seed
        seed(cx())
        return {"ok": "demo carregado"}

    @app.delete("/api/demo", response_model=S.Message)
    def clear_demo():
        from ..demo import clear
        clear(cx())
        return {"ok": "demo removido"}

    # --- frontend compilado -------------------------------------------
    if (DIST / "assets").is_dir():
        app.mount("/assets", StaticFiles(directory=DIST / "assets"), name="assets")

    @app.get("/", response_class=HTMLResponse, include_in_schema=False)
    def index():
        index_html = DIST / "index.html"
        return FileResponse(index_html) if index_html.exists() else HTMLResponse(NOT_BUILT)

    return app
