from __future__ import annotations

import sqlite3
from datetime import date
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException
from fastapi.responses import HTMLResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from .. import db, reports
from ..categories import label as category_label
from ..config import Settings
from ..pluggy import PluggyClient, PluggyError
from ..sync import sync_all, sync_item

STATIC = Path(__file__).parent / "static"


class ItemIn(BaseModel):
    itemId: str


def create_app(settings: Settings | None = None, client: PluggyClient | None = None) -> FastAPI:
    s = settings or Settings.from_env(require_credentials=False)
    conn: sqlite3.Connection = db.connect(s.db_path)
    app = FastAPI(title="iFinance", docs_url="/api/docs", redoc_url=None)
    app.mount("/static", StaticFiles(directory=STATIC), name="static")

    def pluggy() -> PluggyClient:
        if client is not None:
            return client
        if not s.has_credentials:
            raise HTTPException(400, "Configure PLUGGY_CLIENT_ID e PLUGGY_CLIENT_SECRET no .env e reinicie o app.")
        return PluggyClient(s.client_id, s.client_secret, s.base_url)

    def with_labels(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
        for r in rows:
            if "category" in r:
                r["category_label"] = category_label(r["category"])
        return rows

    @app.get("/", response_class=HTMLResponse)
    def index() -> str:
        html = (STATIC / "index.html").read_text(encoding="utf-8")
        return html.replace("{{CONNECT_SCRIPT}}", s.connect_script)

    @app.get("/api/status")
    def status() -> dict[str, Any]:
        return {
            "has_credentials": s.has_credentials,
            "items": reports.items(conn),
            "months": reports.available_months(conn),
            "today": date.today().isoformat(),
        }

    @app.get("/api/overview")
    def overview(month: str | None = None) -> dict[str, Any]:
        month = month or date.today().strftime("%Y-%m")
        summary = reports.monthly_summary(conn, month)
        return {
            "month": month,
            "summary": {k: summary[k] for k in ("income", "expenses", "net")},
            "by_category": [
                {"category": c, "category_label": category_label(c), "total": t}
                for c, t in summary["by_category"]
            ],
            "series": reports.monthly_series(conn, month, 12),
            "net_worth": reports.net_worth(conn),
            "accounts": reports.accounts(conn),
            "investments": reports.investments(conn),
        }

    @app.get("/api/transactions")
    def transactions(
        month: str | None = None, account: str | None = None, category: str | None = None,
        q: str | None = None, kind: str | None = None, limit: int = 50, offset: int = 0,
    ) -> dict[str, Any]:
        res = reports.search_transactions(conn, month, account, category, q, kind, min(limit, 500), offset)
        with_labels(res["results"])
        res["categories"] = [{"value": c, "label": category_label(c)} for c in reports.categories(conn)]
        return res

    @app.post("/api/sync")
    def sync(days: int = 90) -> dict[str, Any]:
        ids = [i for i in db.known_item_ids(conn, s.item_ids) if not i.startswith("demo-")]
        if not ids:
            raise HTTPException(400, "Nenhuma conexão real ainda. Conecte um banco na aba Conexões.")
        results = sync_all(pluggy(), conn, ids, days=days)
        return {"results": [r.__dict__ for r in results]}

    @app.post("/api/connect-token")
    def connect_token(item_id: str | None = None) -> dict[str, str]:
        try:
            return {"accessToken": pluggy().create_connect_token(item_id)}
        except PluggyError as e:
            raise HTTPException(502, str(e)) from e

    @app.post("/api/items")
    def add_item(body: ItemIn) -> dict[str, Any]:
        try:
            r = sync_item(pluggy(), conn, body.itemId)
        except PluggyError as e:
            raise HTTPException(502, str(e)) from e
        return r.__dict__

    @app.delete("/api/items/{item_id}")
    def remove_item(item_id: str) -> dict[str, str]:
        db.delete_item(conn, item_id)
        return {"removed": item_id}

    @app.post("/api/demo")
    def load_demo() -> dict[str, str]:
        from ..demo import seed
        seed(conn)
        return {"ok": "demo carregado"}

    @app.delete("/api/demo")
    def clear_demo() -> dict[str, str]:
        from ..demo import clear
        clear(conn)
        return {"ok": "demo removido"}

    return app
