"""Nome normalizado de quem recebeu/pagou (payee), para juntar variações do mesmo nome.

Exemplos que viram a mesma chave:
  "Diego Aparecido Ribeiro de Souza" e "Transferência enviada pelo Pix|DIEGO APARECIDO RIBEIRO DE SOUZA"
  "Dm*Spotify", "Dl*Spotify P47b6" e "Ebn*Spotify"  (prefixo do processador e código no fim)
  "Apple.Com/Bill" e "Applecombill"
  "Magazine Luiza 3/5" e "Magazine Luiza 4/5"
A chave fica gravada em `transactions.payee` e é usada para agrupar (Ano, assinaturas), para
"aplicar a todas desta pessoa" e para as regras. Ao mudar a normalização, suba PAYEE_VERSION:
db.connect recalcula as chaves (e os padrões das regras) uma vez.
"""
from __future__ import annotations

import re
import unicodedata

PAYEE_VERSION = "2"

_INSTALLMENT = re.compile(r"\s+(parcela\s+)?\d{1,2}\s*/\s*\d{1,2}$")
# prefixo curto de processador de pagamento: "dm*", "dl *", "pag*", "mp *", "ec *", "ebn*"
_PROCESSOR = re.compile(r"^[a-z]{1,4}\s*\*\s*")
_TOKEN = re.compile(r"[a-z0-9]+")


def _is_code(token: str, last: bool) -> bool:
    """Código de pedido/CPF/CNPJ: tem dígito e 4+ caracteres; no meio do nome só se tiver 3+ dígitos."""
    digits = sum(ch.isdigit() for ch in token)
    return len(token) >= 4 and digits > 0 and (last or digits >= 3)


def payee_key(description: str | None) -> str:
    """Só letras e números, minúsculo e sem acento, sem o "3/5" das parcelas, sem prefixo de
    processador nem códigos. O banco escreve "Transferência enviada pelo Pix|Fulano": vale o
    que vem depois do "|"."""
    text = (description or "").rsplit("|", 1)[-1]
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().lower().strip()
    text = _INSTALLMENT.sub("", text)
    text = _PROCESSOR.sub("", text)
    tokens = _TOKEN.findall(text)
    while len(tokens) > 1 and _is_code(tokens[-1], last=True):
        tokens.pop()
    tokens = [t for i, t in enumerate(tokens) if i == 0 or not _is_code(t, last=False)]
    return "".join(tokens)
