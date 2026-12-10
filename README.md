# iFinance

Projeto pessoal de finanças. Puxa contas, transações e investimentos dos meus bancos via
**[Pluggy](https://pluggy.ai)** (open finance) e guarda tudo num SQLite local para consulta e análise.

## Como funciona

```
Bancos ──(open finance)──> Pluggy ──(API REST)──> ifinance sync ──> data/ifinance.db ──> relatórios
```

- `src/ifinance/pluggy.py` — cliente da API (auth com renovação automática da `apiKey`, paginação)
- `src/ifinance/sync.py` — sincroniza items → contas → transações (+ investimentos)
- `src/ifinance/db.py` — schema SQLite (upsert idempotente; o JSON bruto fica na coluna `raw`)
- `src/ifinance/reports.py` — saldos, últimas transações, resumo mensal por categoria
- `src/ifinance/cli.py` — CLI `ifinance`

## Setup

1. No [dashboard da Pluggy](https://dashboard.pluggy.ai), crie uma aplicação e pegue `Client ID` / `Client Secret`.
2. Conecte as contas (cada conexão bancária vira um **item** com um ID).
3. Configure:

```bash
cp .env.example .env   # preencha PLUGGY_CLIENT_ID, PLUGGY_CLIENT_SECRET e PLUGGY_ITEM_IDS
uv sync
```

## Uso

```bash
uv run ifinance check                    # valida credenciais e status dos items
uv run ifinance sync --days 180          # baixa os dados (use --refresh p/ forçar atualização no banco)
uv run ifinance balances                 # saldos por conta
uv run ifinance transactions --limit 50  # últimas transações
uv run ifinance summary --month 2026-12  # receitas, gastos e gastos por categoria
```

## Testes

```bash
uv run pytest
```

> O `.env` e o banco em `data/` ficam fora do git.
