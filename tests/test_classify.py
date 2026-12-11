from ifinance.classify import compute


def tx(id, day, amount, type, acc="bank", acc_type="BANK", desc="x", category=None, op=None, **kw):
    return {"id": id, "account_id": acc, "acc_type": acc_type, "day": day, "description": desc,
            "amount": amount, "type": type, "category": category, "op_type": op, **kw}


def kinds(rows):
    return {k: v[0] for k, v in compute(rows).items()}


def test_basic_kinds():
    k = kinds([
        tx("sal", "2026-12-05", 5000, "CREDIT", desc="Salário"),
        tx("rent", "2026-12-06", -2000, "DEBIT", desc="Aluguel"),
        tx("buy", "2026-12-07", 100, "DEBIT", acc="card", acc_type="CREDIT"),
        tx("ref", "2026-12-08", -40, "CREDIT", acc="card", acc_type="CREDIT"),
        tx("est", "2026-12-08", 15, "CREDIT", op="ESTORNO"),
        tx("own", "2026-12-09", -300, "DEBIT", category="Same person transfer"),
        tx("inv", "2026-12-09", -1000, "DEBIT", category="Investments"),
    ])
    assert k == {"sal": "income", "rent": "expense", "buy": "expense", "ref": "refund",
                 "est": "refund", "own": "own_transfer", "inv": "investment"}


def test_bill_payment_matched_against_card_payment():
    rows = [
        tx("cardpay", "2026-12-10", -812.34, "CREDIT", acc="card", acc_type="CREDIT", category="Credit card payment"),
        # a Pluggy às vezes categoriza o débito que paga a fatura como "Transfers"
        tx("bankpay", "2026-12-08", -812.34, "DEBIT", desc="Pix enviado", category="Transfers"),
        tx("other", "2026-12-20", -812.34, "DEBIT", desc="Outro Pix", category="Transfers"),
        tx("byname", "2026-12-01", -99, "DEBIT", desc="Pagamento de fatura"),
    ]
    out = compute(rows)
    assert out["bankpay"][:2] == ("bill_payment", "cardpay")
    assert out["other"][0] == "expense"  # fora da janela de 3 dias
    assert out["byname"][0] == "bill_payment"
    assert out["cardpay"][0] == "bill_payment"


def test_pix_no_credito_counts_once():
    """Nubank 'Pix no crédito': cartão coloca dinheiro na conta e a conta faz o Pix.
    O gasto é a compra no cartão (com juros); o Pix da conta não pode contar de novo."""
    rows = [
        tx("topup", "2026-11-30", 57.57, "CREDIT", op="TRANSFERENCIA_MESMA_INSTITUICAO", category="Transfer - Internal",
           desc="Valor adicionado na conta por cartão de crédito | Valor adicionado para PIX no Crédito"),
        tx("pix", "2026-11-30", -57.57, "DEBIT", desc="Transferência enviada|TELEFONICA BRASIL S.A.", category="Telecommunications"),
        tx("card", "2026-11-30", 60.33, "DEBIT", acc="card", acc_type="CREDIT", desc="TELEFONICA BRAS"),
        tx("later", "2026-12-15", -57.57, "DEBIT", desc="Transferência enviada|TELEFONICA BRASIL S.A."),
    ]
    out = compute(rows)
    assert out["topup"][0] == "own_transfer"
    assert out["pix"][:2] == ("card_funded", "topup")
    assert out["card"][0] == "expense"
    assert out["later"][0] == "expense"  # recarga já usada / longe demais


def test_one_topup_covers_one_pix():
    topup = dict(category="Transfer - Internal", desc="Valor adicionado na conta por cartão de crédito")
    out = compute([
        tx("t", "2026-10-05", 50, "CREDIT", **topup),
        tx("p1", "2026-10-05", -50, "DEBIT"),
        tx("p2", "2026-10-05", -50, "DEBIT"),
    ])
    assert sorted(v[0] for k, v in out.items() if k != "t") == ["card_funded", "expense"]


def test_possible_duplicates_flagged_not_removed():
    out = compute([
        tx("a", "2026-11-13", -5.9, "DEBIT", desc="Compra no débito|APPLE.COM/BILL"),
        tx("b", "2026-11-14", -5.9, "DEBIT", desc="Compra no débito|APPLE.COM/BILL"),
        tx("c", "2026-11-20", -5.9, "DEBIT", desc="Compra no débito|APPLE.COM/BILL"),
        tx("d", "2026-11-14", -5.9, "DEBIT", desc="Compra no débito|APPLE.COM/BILL", not_duplicate=1),
        tx("own1", "2026-11-14", -10, "DEBIT", category="Same person transfer"),
        tx("own2", "2026-11-14", -10, "DEBIT", category="Same person transfer"),
    ])
    assert out["a"] == ("expense", None, None)
    assert out["b"] == ("expense", None, "a")  # continua contando: o usuário decide
    assert out["c"][2] is None                  # 6 dias depois: compra nova
    assert out["d"][2] is None                  # usuário disse que não é duplicada
    assert out["own2"][2] is None               # só olha o que entra nos totais


def test_excluded_wins_over_everything():
    out = compute([
        tx("x", "2026-12-01", -100, "DEBIT", excluded="not_mine"),
        tx("y", "2026-12-01", -100, "DEBIT", category="Same person transfer", excluded="duplicate"),
    ])
    assert out["x"][0] == "not_mine" and out["y"][0] == "duplicate"
