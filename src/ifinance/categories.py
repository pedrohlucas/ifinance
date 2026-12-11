"""Tradução das categorias da Pluggy (em inglês) para exibição."""

PT = {
    "Sem categoria": "Sem categoria",
    "Income": "Receitas", "Salary": "Salário", "Retirement": "Aposentadoria",
    "Entrepreneurial activities": "Atividade empresarial", "Government aid": "Auxílio do governo",
    "Non-recurring income": "Receita eventual", "Loans and financing": "Empréstimos e financiamentos",
    "Investments": "Investimentos", "Fixed income": "Renda fixa", "Variable income": "Renda variável",
    "Same person transfer": "Transferência entre contas", "Transfer - Same ownership": "Transferência entre contas",
    "Transfers": "Transferências", "Transfer - PIX": "Pix", "Transfer - TED": "TED", "Transfer - Cash": "Dinheiro",
    "Credit card payment": "Pagamento de fatura", "Legal obligations": "Obrigações legais",
    "Services": "Serviços", "Telecommunications": "Telecomunicações", "Internet": "Internet", "Mobile": "Celular",
    "Education": "Educação", "Wellness and fitness": "Bem-estar", "Gyms and fitness centers": "Academia",
    "Tickets": "Ingressos", "Leisure": "Lazer", "Shopping": "Compras", "Online shopping": "Compras online",
    "Electronics": "Eletrônicos", "Clothing": "Vestuário", "Digital services": "Serviços digitais",
    "Video streaming": "Streaming de vídeo", "Music streaming": "Streaming de música",
    "Groceries": "Supermercado", "Food and drinks": "Alimentação", "Eating out": "Restaurantes",
    "Food delivery": "Delivery", "Travel": "Viagem", "Donations": "Doações", "Gambling": "Apostas",
    "Taxes": "Impostos", "Bank fees": "Tarifas bancárias", "Housing": "Moradia", "Rent": "Aluguel",
    "Utilities": "Contas da casa", "Electricity": "Energia", "Water": "Água", "Houseware": "Casa",
    "Healthcare": "Saúde", "Pharmacy": "Farmácia", "Dentist": "Dentista", "Hospital clinics and labs": "Clínicas e exames",
    "Transportation": "Transporte", "Taxi and ride-hailing": "Táxi e apps", "Public transportation": "Transporte público",
    "Car rental": "Aluguel de carro", "Gas stations": "Combustível", "Parking": "Estacionamento",
    "Vehicle maintenance": "Manutenção do veículo", "Insurance": "Seguros", "Pets": "Pets",
    "Cashback": "Cashback", "Transfer - Internal": "Transferência entre contas", "Sports practice": "Esportes",
    "Wellness": "Bem-estar", "University": "Faculdade", "Sports goods": "Artigos esportivos",
    "Cinema, theater and concerts": "Cinema, teatro e shows", "Tax on financial operations": "IOF",
    "Interests charged": "Juros", "Late payment and overdraft costs": "Multas e cheque especial",
    "Bookstore": "Livraria", "Gaming": "Games", "Accomodation": "Hospedagem", "Airport and airlines": "Passagens aéreas",
    "Bicycle": "Bicicleta", "Tolls and in vehicle payment": "Pedágio", "Alimony": "Pensão",
    "Mortgage": "Financiamento imobiliário", "Kids and toys": "Infantil", "Office supplies": "Papelaria",
    "Proceeds interests and dividends": "Rendimentos e dividendos",
}


def label(category: str | None) -> str:
    if not category:
        return "Sem categoria"
    return PT.get(category, category)
