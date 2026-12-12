"""Nome normalizado de quem recebeu/pagou (payee), para juntar variações do mesmo nome.

"Diego Aparecido Ribeiro de Souza" e "Diego Aparecido Ribeiro De Souza" viram a mesma chave;
"Magazine Luiza 3/5" vira "magazine luiza". A chave fica gravada em `transactions.payee` e é
usada para agrupar (Ano, assinaturas), para "aplicar a todas desta pessoa" e para as regras.
"""
from __future__ import annotations

import re
import unicodedata

_INSTALLMENT = re.compile(r"\s+(parcela\s+)?\d{1,2}\s*/\s*\d{1,2}$")
_NOISE = re.compile(r"[^a-z0-9*&@ ]+")


def payee_key(description: str | None) -> str:
    """Sem acento, minúsculo, sem pontuação solta, sem o "3/5" das parcelas, espaços únicos.
    O banco escreve "Transferência enviada pelo Pix|Fulano": vale só o nome, depois do "|"."""
    text = (description or "").rsplit("|", 1)[-1]
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().lower()
    text = _INSTALLMENT.sub("", text.strip())
    text = _NOISE.sub(" ", text)
    return re.sub(r"\s+", " ", text).strip()
