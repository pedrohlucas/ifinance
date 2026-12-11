from __future__ import annotations

import argparse
import sys
from datetime import date

from . import db, reports
from .config import Settings
from .pluggy import PluggyClient
from .sync import sync_all


def brl(v: float | None) -> str:
    if v is None:
        return "-"
    s = f"{v:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
    return f"R$ {s}"


def cmd_check(s: Settings, _: argparse.Namespace) -> None:
    with PluggyClient(s.client_id, s.client_secret, s.base_url) as c:
        c._authenticate()
        print("✓ Autenticado na Pluggy.")
        if not s.item_ids:
            print("Nenhum PLUGGY_ITEM_IDS configurado ainda.")
        for item_id in s.item_ids:
            it = c.get_item(item_id)
            print(f"  {item_id}  {(it.get('connector') or {}).get('name')}  status={it.get('status')}  atualizado={it.get('lastUpdatedAt')}")


def cmd_sync(s: Settings, a: argparse.Namespace) -> None:
    if not s.item_ids:
        raise SystemExit("Configure PLUGGY_ITEM_IDS no .env antes de sincronizar.")
    conn = db.connect(s.db_path)
    with PluggyClient(s.client_id, s.client_secret, s.base_url) as c:
        if a.refresh:
            for item_id in s.item_ids:
                c.refresh_item(item_id)
            print("Atualização solicitada à Pluggy (é assíncrona; rode o sync de novo em alguns minutos).")
        for r in sync_all(c, conn, s.item_ids, days=a.days):
            if r.error:
                print(f"✗ {r.item_id}: {r.error}")
            else:
                print(f"✓ {r.connector or r.item_id}: {r.accounts} contas, {r.transactions} transações, {r.investments} investimentos")


def cmd_balances(s: Settings, _: argparse.Namespace) -> None:
    conn = db.connect(s.db_path)
    for r in reports.balances(conn):
        print(f"{r['connector'] or '':<20} {r['name'] or '':<35} {r['subtype'] or r['type'] or '':<18} {brl(r['balance']):>16}")


def cmd_transactions(s: Settings, a: argparse.Namespace) -> None:
    conn = db.connect(s.db_path)
    for r in reports.recent_transactions(conn, a.limit):
        print(f"{r['date'][:10]}  {(r['account'] or '')[:20]:<20} {(r['description'] or '')[:40]:<40} {brl(r['amount']):>14}  {r['category'] or ''}")


def cmd_summary(s: Settings, a: argparse.Namespace) -> None:
    conn = db.connect(s.db_path)
    m = reports.monthly_summary(conn, a.month)
    print(f"Resumo {m['month']}")
    print(f"  Receitas: {brl(m['income'])}")
    print(f"  Gastos:   {brl(m['expenses'])}")
    print(f"  Saldo:    {brl(m['net'])}")
    if m["by_category"]:
        print("  Gastos por categoria:")
        for cat, total in m["by_category"]:
            print(f"    {cat:<35} {brl(total):>14}")


def cmd_web(s: Settings, a: argparse.Namespace) -> None:
    import uvicorn

    from .web.app import create_app

    print(f"iFinance rodando em http://{a.host}:{a.port}")
    uvicorn.run(create_app(s), host=a.host, port=a.port, log_level="warning")


def cmd_demo(s: Settings, _: argparse.Namespace) -> None:
    from .demo import seed

    seed(db.connect(s.db_path))
    print(f"Dados de demonstração gravados em {s.db_path}")


NO_CREDENTIALS = {"web", "demo", "balances", "transactions", "summary"}


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(prog="ifinance", description="Finanças pessoais via Pluggy")
    sub = p.add_subparsers(dest="cmd", required=True)

    sub.add_parser("check", help="testa credenciais e status dos items")
    sp = sub.add_parser("sync", help="baixa contas, transações e investimentos para o SQLite")
    sp.add_argument("--days", type=int, default=90, help="janela de transações (padrão 90 dias)")
    sp.add_argument("--refresh", action="store_true", help="pede à Pluggy para atualizar os dados no banco antes")
    sub.add_parser("balances", help="saldos por conta")
    tp = sub.add_parser("transactions", help="últimas transações")
    tp.add_argument("--limit", type=int, default=30)
    mp = sub.add_parser("summary", help="resumo mensal")
    mp.add_argument("--month", default=date.today().strftime("%Y-%m"), help="YYYY-MM")

    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    wp = sub.add_parser("web", help="abre o app web local")
    wp.add_argument("--host", default="127.0.0.1")
    wp.add_argument("--port", type=int, default=8000)
    sub.add_parser("demo", help="popula o banco com dados fictícios")

    a = p.parse_args(argv)
    s = Settings.from_env(require_credentials=a.cmd not in NO_CREDENTIALS)
    {
        "check": cmd_check,
        "sync": cmd_sync,
        "balances": cmd_balances,
        "transactions": cmd_transactions,
        "summary": cmd_summary,
        "web": cmd_web,
        "demo": cmd_demo,
    }[a.cmd](s, a)


if __name__ == "__main__":
    main()
