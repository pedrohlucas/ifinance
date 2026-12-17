# iFinance

Painel de finanças pessoais que junta todas as contas, cartões e investimentos num lugar só.
Os dados chegam dos bancos pelo **open finance**, via [Pluggy](https://pluggy.ai), ficam num
banco SQLite na sua máquina e aparecem num app web com tema escuro, que também funciona bem no
celular.

```
Bancos ──(open finance)──> Pluggy ──(API REST)──> sync ──> SQLite local ──> API (FastAPI) ──> app (React)
```

## O que o app faz

| Aba | Para quê |
|-----|----------|
| **Visão geral** | Patrimônio líquido, receita, gasto e resultado do mês, ritmo de gasto comparado ao mês passado, cartão (fatura atual, parcelas futuras e limite) e para onde foi o dinheiro. |
| **Ano** | O ano mês a mês: gastos por categoria, mapa de calor, totais por pessoa e por tag, comparação com o ano anterior. |
| **Transações** | Extrato agrupado por dia, com filtros (gastos, receitas, entre suas contas), busca, edição de categoria, tags, de quem é e divisão, inclusive várias de uma vez. |
| **Fatura** | Uma fatura do cartão por vez: total, a sua parte, o que é de outras pessoas e o histórico das faturas. |
| **Revisar** | Fila das transações que precisam de uma decisão, com atalhos de teclado e regras automáticas a partir do que você decide. |
| **Planejar** | Orçamento por categoria, meta da reserva de emergência, assinaturas encontradas nos lançamentos e simulador de compra parcelada. |
| **Acerto de contas** | Quanto cada pessoa te deve (ou você deve) pelas despesas divididas. |
| **Possíveis duplicadas** | Lançamentos iguais na mesma conta em até um dia, para você confirmar se são duplicados. |
| **Investimentos** | Carteira (valor líquido, rendimento, IR, vencimentos), alocação por tipo e instituição e sugestões calculadas com os seus dados. |
| **Conexões** | Conectar bancos pelo widget oficial *Pluggy Connect*, remover conexões e carregar dados de demonstração. |

> As sugestões de investimento são educativas e não são recomendação de investimento.

### Como os números são calculados

Cada transação é classificada uma vez e o resultado fica gravado no banco
(`src/ifinance/classify.py`), para que todas as telas usem a mesma regra:

- **Gasto** = débitos em conta e cartão, menos os estornos.
- **Receita** = créditos em conta que não são estorno (salário, Pix recebido, cashback).
- **Ficam de fora dos totais:** pagamento de fatura, transferência entre contas próprias, aplicação
  e resgate de investimentos, Pix no crédito (o gasto real é a compra no cartão) e o que você
  marcar como duplicada ou "não é minha".
- **Despesas divididas** contam só a sua parte nos seus gastos.
- **Cartão:** o saldo que a Pluggy envia é o limite usado inteiro, com todas as parcelas futuras.
  O app separa a fatura aberta das próximas pela data prevista de cada lançamento, e só a fatura
  aberta entra no patrimônio.

Nomes de quem recebeu ou pagou são normalizados (`src/ifinance/names.py`) para juntar variações
como "Dm\*Spotify" e "Ebn\*Spotify", o que deixa assinaturas e regras mais confiáveis.

## Tecnologias

- **Backend:** Python 3.11+, FastAPI, SQLite, httpx, gerenciado com [uv](https://docs.astral.sh/uv/)
- **Frontend:** React 19, TypeScript, Tailwind CSS 4 e Vite
- **Dados bancários:** Pluggy (open finance)
- **Contrato da API:** os tipos do frontend são gerados do OpenAPI do backend

## Começando

### 1. Credenciais da Pluggy

No [dashboard da Pluggy](https://dashboard.pluggy.ai), crie uma aplicação e copie o
`Client ID` e o `Client Secret`.

### 2. Instalação

```bash
cp .env.example .env     # preencha PLUGGY_CLIENT_ID e PLUGGY_CLIENT_SECRET
uv sync
cd frontend && npm install && npm run build && cd ..
```

### 3. Abrir o app

```bash
uv run ifinance web      # http://127.0.0.1:8000
```

Conecte seus bancos pela aba **Conexões**. Para conhecer o app sem credenciais, rode
`uv run ifinance demo`, que preenche o banco com dados fictícios.

> Conexões do **MeuPluggy** não aceitam atualização forçada pela API. Para um lançamento recente
> aparecer, atualize no app do MeuPluggy e depois clique em **Sincronizar**.

## Linha de comando

```bash
uv run ifinance web                      # app web
uv run ifinance check                    # valida as credenciais e o status das conexões
uv run ifinance sync --days 180          # baixa os dados (--refresh pede atualização ao banco)
uv run ifinance balances                 # saldos por conta
uv run ifinance transactions --limit 50  # últimas transações
uv run ifinance summary --month 2026-12  # receitas, gastos e gastos por categoria
uv run ifinance demo                     # dados fictícios para testar
```

## Desenvolvimento

Frontend com recarga automática:

```bash
uv run ifinance web          # API em :8000
cd frontend && npm run dev   # app em http://localhost:5173 (repassa /api para :8000)
```

**Tipos da API:** `frontend/src/app/lib/api-types.ts` é gerado a partir de
`src/ifinance/web/schemas.py`. Mudou um modelo no backend? Rode `npm run gen:api` dentro de
`frontend/`, e o TypeScript aponta tudo que quebrou. O CI falha se os tipos estiverem
desatualizados.

### Testes

```bash
uv run pytest                      # backend
cd frontend && npm run typecheck   # frontend
```

O CI (GitHub Actions) roda os testes do backend, confere os tipos da API e faz o build do frontend
a cada push na `main` e em cada pull request.

## Estrutura

```
src/ifinance/
  pluggy.py       cliente da API da Pluggy (autenticação renovada automaticamente, paginação)
  sync.py         sincroniza conexões, contas, transações e investimentos
  db.py           esquema do SQLite (gravação idempotente; o JSON original fica na coluna raw)
  classify.py     classificação de cada transação
  reports.py      saldos, resumos mensais e anuais
  bills.py        análise da fatura do cartão
  planning.py     regras, revisão, acerto de contas, orçamento, reserva e assinaturas
  portfolio.py    carteira de investimentos e sugestões
  names.py        normalização dos nomes de quem recebeu ou pagou
  categories.py   tradução das categorias da Pluggy
  demo.py         dados fictícios
  cli.py          comando ifinance
  web/            API FastAPI (schemas.py = contratos) que também serve o app
frontend/src/app/
  pages/          uma tela por aba
  components/     gráficos, editor de transação, barra de seleção em lote
  lib/            cliente da API, tipos gerados, formatação
tests/            testes do backend
```

## Privacidade

Tudo fica na sua máquina: o `.env` com as credenciais e o banco em `data/` estão fora do Git. O
app conversa apenas com a API da Pluggy.
