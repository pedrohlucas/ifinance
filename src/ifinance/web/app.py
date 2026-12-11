from __future__ import annotations

import sqlite3
import threading
from datetime import date
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, HTMLResponse
from fastapi.staticfiles import StaticFiles

from .. import db, portfolio, reports
from ..categories import label as category_label
from ..config import Settings
from ..pluggy import PluggyClient, PluggyError
from ..sync import sync_all, sync_item
from . import schemas as S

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

    def pluggy() -> PluggyClient:
        if client is not None:
            return client
        if not s.has_credentials:
            raise HTTPException(400, "Configure PLUGGY_CLIENT_ID e PLUGGY_CLIENT_SECRET no .env e reinicie o app.")
        return PluggyClient(s.client_id, s.client_secret, s.base_url)

    @app.get("/api/status", response_model=S.Status)
    def status():
        return {
            "has_credentials": s.has_credentials,
            "items": reports.items(cx()),
            "months": reports.available_months(cx()),
            "today": date.today().isoformat(),
        }

    @app.get("/api/overview", response_model=S.Overview)
    def overview(month: str | None = None):
        month = month or date.today().strftime("%Y-%m")
        summary = reports.monthly_summary(cx(), month)
        return {
            "month": month,
            "summary": {k: summary[k] for k in ("income", "expenses", "net")},
            "by_category": [
                {"category": c, "category_label": category_label(c), "total": t}
                for c, t in summary["by_category"]
            ],
            "series": reports.monthly_series(cx(), month, 12),
            "net_worth": reports.net_worth(cx()),
            "card": reports.card_summary(cx()),
            "accounts": reports.accounts(cx()),
            "investments": reports.investments(cx()),
        }

    @app.get("/api/cashflow", response_model=S.Cashflow)
    def cashflow(month: str | None = None):
        return reports.daily_cashflow(cx(), month or date.today().strftime("%Y-%m"))

    @app.get("/api/transactions", response_model=S.TransactionPage)
    def transactions(
        month: str | None = None, account: str | None = None, category: str | None = None,
        q: str | None = None, kind: Literal["expense", "income", "own_transfer"] | None = None,
        limit: int = 50, offset: int = 0,
    ):
        res = reports.search_transactions(cx(), month, account, category, q, kind, min(limit, 3000), offset)
        for r in res["results"]:
            r["category_label"] = category_label(r["category"])
        res["categories"] = [{"value": c, "label": category_label(c)} for c in reports.categories(cx())]
        return res

    @app.get("/api/portfolio", response_model=S.Portfolio)
    def get_portfolio():
        return portfolio.portfolio(cx())

    @app.post("/api/sync", response_model=S.SyncResponse)
    def sync(days: int = 90):
        ids = [i for i in db.known_item_ids(cx(), s.item_ids) if not i.startswith("demo-")]
        if not ids:
            raise HTTPException(400, "Nenhuma conexão real ainda. Conecte um banco na aba Conexões.")
        return {"results": [r.__dict__ for r in sync_all(pluggy(), cx(), ids, days=days)]}

    @app.post("/api/connect-token", response_model=S.ConnectToken)
    def connect_token(item_id: str | None = None):
        try:
            return {"accessToken": pluggy().create_connect_token(item_id)}
        except PluggyError as e:
            raise HTTPException(502, str(e)) from e

    @app.post("/api/items", response_model=S.SyncResult)
    def add_item(body: S.ItemIn):
        try:
            return sync_item(pluggy(), cx(), body.itemId).__dict__
        except PluggyError as e:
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
