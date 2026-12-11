"""Carteira de investimentos + sugestões baseadas em regras simples.

As sugestões são educativas e calculadas só com os dados do próprio app (gastos, parcelas,
carteira). Não são recomendação de investimento.
"""
from __future__ import annotations

import json
import sqlite3
from collections import defaultdict
from datetime import date
from typing import Any

from . import reports

TYPE_LABELS = {
    "FIXED_INCOME": "Renda fixa",
    "EQUITY": "Ações",
    "MUTUAL_FUND": "Fundos",
    "SECURITY": "Previdência",
    "ETF": "ETF",
    "COE": "COE",
}

# IR regressivo da renda fixa (dias corridos desde a aplicação)
IR_BRACKETS = ((180, 22.5), (360, 20.0), (720, 17.5))
FGC_LIMIT = 250_000.0


def ir_rate(days: int) -> float:
    for limit, rate in IR_BRACKETS:
        if days <= limit:
            return rate
    return 15.0


def _issuer(raw: dict[str, Any]) -> str:
    name = raw.get("issuer") or raw.get("name") or "Emissor desconhecido"
    head = name.split(" - ")[0].strip()
    return reports.short_name(head).title() if head.isupper() else reports.short_name(head)


def _day(iso: str | None) -> date | None:
    return date.fromisoformat(iso[:10]) if iso else None


def positions(conn: sqlite3.Connection, today: date | None = None) -> list[dict[str, Any]]:
    today = today or date.today()
    out = []
    for (raw_json,) in conn.execute("SELECT raw FROM investments ORDER BY json_extract(raw,'$.balance') DESC"):
        r = json.loads(raw_json)
        invested = r.get("amountOriginal")
        gross = r.get("amount")
        net = r.get("balance") or 0.0
        start = _day(r.get("purchaseDate") or r.get("issueDate"))
        due = _day(r.get("dueDate"))
        held = (today - start).days if start else None
        rate, rate_type = r.get("rate"), r.get("rateType")
        if rate and rate_type:
            rate_label = f"{rate:g}% do {rate_type}"
        elif r.get("fixedAnnualRate"):
            rate_label = f"{r['fixedAnnualRate']:g}% a.a."
        else:
            rate_label = None
        out.append({
            "id": r["id"],
            "name": f"{r.get('subtype') or TYPE_LABELS.get(r.get('type'), 'Investimento')} · {_issuer(r)}",
            "type": r.get("type"),
            "type_label": TYPE_LABELS.get(r.get("type"), r.get("type") or "Outro"),
            "subtype": r.get("subtype"),
            "issuer": _issuer(r),
            "invested": round(invested, 2) if invested is not None else None,
            "gross": gross,
            "net": net,
            "profit": round(net - invested, 2) if invested is not None else None,
            "taxes": r.get("taxes"),
            "rate_label": rate_label,
            "rate": rate,
            "rate_type": rate_type,
            "start_date": start.isoformat() if start else None,
            "due_date": due.isoformat() if due else None,
            "days_held": held,
            "ir_rate": ir_rate(held) if held is not None and r.get("type") == "FIXED_INCOME" else None,
        })
    return out


def _avg_monthly(conn: sqlite3.Connection, today: date, months: int = 3) -> tuple[float, float]:
    """Média de gastos e de resultado dos últimos `months` meses completos."""
    current = today.strftime("%Y-%m")
    series = reports.monthly_series(conn, current, months + 1)[:-1]  # sem o mês corrente (incompleto)
    series = [m for m in series if m["income"] or m["expenses"]]
    if not series:
        return 0.0, 0.0
    exp = sum(m["expenses"] for m in series) / len(series)
    net = sum(m["net"] for m in series) / len(series)
    return exp, net


def _brl(v: float) -> str:
    return f"R$ {v:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")


def suggestions(conn: sqlite3.Connection, pos: list[dict[str, Any]], today: date) -> list[dict[str, str]]:
    total = sum(p["net"] for p in pos)
    avg_exp, avg_net = _avg_monthly(conn, today)
    card = reports.card_summary(conn)
    out: list[dict[str, str]] = []

    # 1. reserva de emergência
    if avg_exp > 0:
        months = total / avg_exp
        target = 6 * avg_exp
        if months < 6:
            out.append({
                "level": "attention" if months < 3 else "info",
                "title": f"Sua reserva cobre {months:.1f} {'mês' if months < 2 else 'meses'} de gastos".replace(".", ","),
                "body": (
                    f"Você gasta em média {_brl(avg_exp)} por mês (últimos 3 meses). A referência comum é ter "
                    f"de 3 a 6 meses guardados com liquidez diária — cerca de {_brl(target)}. Faltam "
                    f"{_brl(max(0.0, target - total))}. Antes de buscar rentabilidade, priorize completar essa reserva "
                    "em algo com resgate no mesmo dia (CDB com liquidez diária ou Tesouro Selic)."
                ),
            })
        else:
            out.append({
                "level": "good",
                "title": "Reserva de emergência completa",
                "body": (
                    f"Sua carteira cobre {months:.1f} meses de gastos. O que passar de 6 meses pode ir para prazos "
                    "mais longos (Tesouro IPCA+, CDBs/LCIs com vencimento maior), que costumam pagar mais."
                ).replace(".", ",", 1),
            })

    # 2. parcelas do cartão x investir
    if card["future_installments"] > 0 or card["open_bill"] > 0:
        committed = card["open_bill"] + card["future_installments"]
        if committed > total:
            out.append({
                "level": "attention",
                "title": "Parcelas do cartão maiores que a carteira",
                "body": (
                    f"Fatura atual + parcelas futuras somam {_brl(committed)}, mais que seus investimentos "
                    f"({_brl(total)}). Garanta que essas parcelas cabem no orçamento dos próximos meses: "
                    "juros do rotativo do cartão passam de 10% ao mês, muito acima de qualquer rendimento."
                ),
            })

    # 3. resultado médio negativo
    if avg_net < 0:
        out.append({
            "level": "attention",
            "title": "Gastos acima da renda nos últimos meses",
            "body": (
                f"Na média dos últimos 3 meses saiu {_brl(-avg_net)} a mais do que entrou por mês. "
                "Investir mais só se sustenta se esse resultado ficar positivo — veja em Transações quais "
                "categorias mais pesaram."
            ),
        })

    # 4. rentabilidade da renda fixa pós-fixada
    low = [p for p in pos if p["rate_type"] == "CDI" and p["rate"] is not None and p["rate"] <= 100]
    if low:
        val = sum(p["net"] for p in low)
        out.append({
            "level": "info",
            "title": "Dá para buscar mais que 100% do CDI",
            "body": (
                f"{_brl(val)} estão em aplicações a 100% do CDI ou menos. Bancos médios costumam pagar "
                "acima disso com a mesma garantia do FGC, e LCI/LCA são isentas de IR — uma LCI a 90% do CDI "
                "rende, depois do imposto, mais que um CDB a 100%. Compare taxas antes de aplicar de novo."
            ),
        })

    # 5. concentração por emissor
    by_issuer: dict[str, float] = defaultdict(float)
    for p in pos:
        by_issuer[p["issuer"]] += p["net"]
    if total > 0 and by_issuer:
        issuer, val = max(by_issuer.items(), key=lambda kv: kv[1])
        share = val / total
        if share >= 0.8 and len(pos) > 0:
            fgc_ok = val <= FGC_LIMIT
            out.append({
                "level": "info",
                "title": f"{share:.0%} da carteira em um só emissor".replace(".", ","),
                "body": (
                    f"Tudo está com {issuer}. "
                    + ("No seu valor atual o FGC cobre até R$ 250 mil por instituição, então o risco é baixo; "
                       if fgc_ok else "Acima de R$ 250 mil o FGC não cobre o excedente; ")
                    + "conforme a carteira crescer, dividir entre emissores e tipos (Tesouro Direto, LCI/LCA) "
                    "reduz o risco e ajuda a comparar taxas."
                ),
            })

    # 6. IR regressivo
    young = [p for p in pos if p["ir_rate"] is not None and p["ir_rate"] > 15]
    if young:
        out.append({
            "level": "info",
            "title": "Imposto cai quanto mais tempo você deixa",
            "body": (
                f"{len(young)} {'aplicação ainda paga' if len(young) == 1 else 'aplicações ainda pagam'} mais de 15% de IR sobre o rendimento "
                "(22,5% até 6 meses, 20% até 1 ano, 17,5% até 2 anos). Se não precisar do dinheiro, "
                "resgatar primeiro as aplicações mais antigas paga menos imposto."
            ),
        })

    order = {"attention": 0, "info": 1, "good": 2}
    return sorted(out, key=lambda s: order[s["level"]])


def portfolio(conn: sqlite3.Connection, today: date | None = None) -> dict[str, Any]:
    today = today or date.today()
    pos = positions(conn, today)
    total = sum(p["net"] for p in pos)
    invested = sum(p["invested"] or 0 for p in pos)
    by_type: dict[str, float] = defaultdict(float)
    by_issuer: dict[str, float] = defaultdict(float)
    for p in pos:
        by_type[p["type_label"]] += p["net"]
        by_issuer[p["issuer"]] += p["net"]
    upcoming = sorted((p for p in pos if p["due_date"]), key=lambda p: p["due_date"])
    avg_exp, _ = _avg_monthly(conn, today)
    return {
        "total": round(total, 2),
        "invested": round(invested, 2),
        "profit": round(total - invested, 2),
        "taxes": round(sum(p["taxes"] or 0 for p in pos), 2),
        "count": len(pos),
        "avg_monthly_expenses": round(avg_exp, 2),
        "months_covered": round(total / avg_exp, 1) if avg_exp else None,
        "by_type": [{"label": k, "value": round(v, 2)} for k, v in sorted(by_type.items(), key=lambda kv: -kv[1])],
        "by_issuer": [{"label": k, "value": round(v, 2)} for k, v in sorted(by_issuer.items(), key=lambda kv: -kv[1])],
        "next_maturity": upcoming[0]["due_date"] if upcoming else None,
        "positions": pos,
        "suggestions": suggestions(conn, pos, today),
    }
