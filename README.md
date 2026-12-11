# iFinance

Projeto pessoal de finanças. Puxa contas, transações e investimentos dos meus bancos via
**[Pluggy](https://pluggy.ai)** (open finance), guarda tudo num SQLite local e mostra num app web.

## O app

```bash
uv run ifinance web        # http://127.0.0.1:8000
```

- **Visão geral** — patrimônio líquido (contas + investimentos − cartões), receitas, gastos e taxa de
  poupança do mês, gráfico de 12 meses (clique numa barra para ir ao mês), gastos por categoria
  (clique para ver as transações), contas com uso do limite do cartão e investimentos.
- **Transações** — busca, filtros por conta/categoria/tipo, paginação.
- **Conexões** — botão **Conectar banco** abre o widget oficial *Pluggy Connect*; ao concluir, o item é
  salvo e sincronizado automaticamente. Também dá para colar o ID de um item, reconectar ou remover.
- **Sincronizar** (topo) — busca dados novos de todas as conexões.
- Sem credenciais ainda? Use **Carregar demonstração** (ou `uv run ifinance demo`) para ver o app com dados fictícios.

Regras de classificação: gasto = débito (conta ou cartão); receita = crédito em conta bancária;
pagamento de fatura e transferência entre contas próprias não entram como gasto/receita
(`src/ifinance/reports.py`). Categorias da Pluggy são traduzidas em `src/ifinance/categories.py`.

## Como funciona

```
Bancos ──(open finance)──> Pluggy ──(API REST)──> ifinance sync ──> data/ifinance.db ──> relatórios
```

- `src/ifinance/pluggy.py` — cliente da API (auth com renovação automática da `apiKey`, paginação)
- `src/ifinance/sync.py` — sincroniza items → contas → transações (+ investimentos)
- `src/ifinance/db.py` — schema SQLite (upsert idempotente; o JSON bruto fica na coluna `raw`)
- `src/ifinance/reports.py` — saldos, últimas transações, resumo mensal por categoria
- `src/ifinance/web/` — app web (FastAPI + HTML/CSS/JS sem build, Chart.js)
- `src/ifinance/cli.py` — CLI `ifinance`

## Setup

1. No [dashboard da Pluggy](https://dashboard.pluggy.ai), crie uma aplicação e pegue `Client ID` / `Client Secret`.
2. Configure (os `PLUGGY_ITEM_IDS` são opcionais se você conectar os bancos pelo app):

```bash
cp .env.example .env   # preencha PLUGGY_CLIENT_ID, PLUGGY_CLIENT_SECRET e PLUGGY_ITEM_IDS
uv sync
```

## Uso

```bash
uv run ifinance web                      # app web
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
