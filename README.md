# iFinance

Projeto pessoal de finanças. Puxa contas, transações e investimentos dos meus bancos via
**[Pluggy](https://pluggy.ai)** (open finance), guarda tudo num SQLite local e mostra num app web.

## O app

**Um app só**, em React + Tailwind + TypeScript (Vite), servido pelo backend Python/FastAPI.
Tema escuro por padrão, com botão para o claro (fica salvo). No celular o menu vira barra inferior.

```bash
cd frontend && npm install && npm run build && cd ..   # uma vez (e após mudar o frontend)
uv run ifinance web                                    # http://127.0.0.1:8000
```

- **Visão geral** (`#/`) — patrimônio líquido (contas + investimentos − **fatura atual**), receita, gasto e
  resultado do mês até hoje (parcelas agendadas à parte), gasto acumulado deste mês × mês passado,
  cartão (fatura atual, parcelas futuras, limite), para onde foi o dinheiro (clique abre as transações) e
  últimas transações.
- **Transações** (`#/transacoes`) — filtros Tudo / Gastos / Receitas / Entre suas contas, conta, categoria e
  busca; agrupadas por dia. Cada transação mostra parcela "X de Y" e uma etiqueta quando **não entra nos
  totais** (entre suas contas, pagamento de fatura, investimento) ou é estorno.
- **Investimentos** (`#/investimentos`) — carteira (valor líquido, rendimento, IR, vencimentos), alocação por
  tipo e instituição e **sugestões** calculadas com seus dados (reserva de emergência, parcelas do cartão,
  taxa vs CDI, concentração, IR regressivo). São educativas, não recomendação de investimento.
- **Conexões** (`#/conexoes`) — conectar banco (widget oficial *Pluggy Connect*), adicionar por ID, remover,
  dados de demonstração.
- **Sincronizar** (topo) — relê os dados da Pluggy. O topo mostra até quando os dados do banco vão.
  Conexões **MeuPluggy** não aceitam atualização forçada pela API: para um Pix recente aparecer, atualize
  no app do MeuPluggy e depois sincronize.

Desenvolvendo o frontend com recarga automática:

```bash
uv run ifinance web          # API em :8000
cd frontend && npm run dev   # app em http://localhost:5173 (proxy /api -> :8000)
```

Os tipos do frontend (`frontend/src/app/lib/api-types.ts`) são **gerados da API Python**. Mudou um modelo em
`src/ifinance/web/schemas.py`? Rode `npm run gen:api` em `frontend/` — o TypeScript aponta tudo que quebrou.
O CI falha se os tipos estiverem desatualizados.

**Cartão:** o "saldo" que a Pluggy manda é o limite usado inteiro (todas as parcelas futuras). O app separa a
fatura aberta das próximas pelo `billForecastDate` de cada lançamento; só a fatura aberta entra no patrimônio.

Regras de classificação (`src/ifinance/reports.py`, conferidas com dados reais):
gasto = débitos (conta + cartão) − estornos; receita = créditos em conta que não são estorno
(salário, Pix recebido, cashback). Ficam de fora: pagamento de fatura, transferência entre contas
próprias, aplicação/resgate de investimentos e o débito na conta que paga a fatura (que a Pluggy às
vezes marca como "Transfers" — sem esse cuidado o gasto do cartão conta em dobro). Categorias da Pluggy são traduzidas em `src/ifinance/categories.py`.

## Como funciona

```
Bancos ──(open finance)──> Pluggy ──(API REST)──> ifinance sync ──> data/ifinance.db ──> relatórios
```

- `src/ifinance/pluggy.py` — cliente da API (auth com renovação automática da `apiKey`, paginação)
- `src/ifinance/sync.py` — sincroniza items → contas → transações (+ investimentos)
- `src/ifinance/db.py` — schema SQLite (upsert idempotente; o JSON bruto fica na coluna `raw`)
- `src/ifinance/reports.py` — saldos, últimas transações, resumo mensal por categoria
- `src/ifinance/web/` — API FastAPI (`schemas.py` = contratos tipados) que também serve o build do frontend
- `src/ifinance/portfolio.py` — carteira de investimentos e sugestões
- `frontend/src/app/` — o app (React + Tailwind; `pages/`, `components/`, `lib/`)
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
uv run pytest                          # backend
cd frontend && npm run typecheck       # frontend
```

> O `.env` e o banco em `data/` ficam fora do git.
