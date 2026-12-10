# ARCHITECTURE.md — Arquitetura Técnica e Modelagem

## 1. Stack Tecnológica (Free Tier)
- **Framework Full-Stack:** Next.js 15+ (App Router) com TypeScript (`strict: true`).
- **Estilização & UI:** Tailwind CSS + Shadcn/UI + Lucide Icons.
- **Visualização & Tabelas:** Recharts (gráficos) + TanStack Table v8 (tabela de transações).
- **Banco de Dados & Auth:** PostgreSQL hospedado no **Supabase (Free Tier)** com **Prisma ORM**; autenticação via **Supabase Auth** com validação de e-mail único autorizado via middleware/variável de ambiente (`ALLOWED_USER_EMAIL`).
- **Hospedagem & Agendamento (Cron):**
  - **Vercel (Plano Hobby):** Hospedagem da aplicação web e API Routes.
  - **GitHub Actions:** Workflow agendado (`cron: '0 */6 * * *'`) disparando `POST /api/cron/sync` com header `Authorization: Bearer <CRON_SECRET>`. Essa abordagem contorna o limite de 1 cron diário do plano gratuito da Vercel e mantém o banco Supabase ativo contra pausas por inatividade.
- **Integrações Financeiras (Sem Custo Mensal):**
  - **Bancos e Investimentos BR (Open Finance):** `pluggy-sdk` conectado ao modo pessoal gratuito **Meu Pluggy** (`meu.pluggy.ai`).
  - **Ações BR, FIIs e EUA:** `brapi.dev` (tier gratuito) como fonte primária para B3 e `yahoo-finance2` como fallback/fonte para ativos internacionais (sem necessidade de chave de API).
  - **Criptomoedas:** Binance REST API com chave estritamente **Read-Only** (saldos Spot/Earn) + CoinGecko Public API para preços.
  - **Câmbio USD/BRL:** AwesomeAPI (`https://economia.awesomeapi.com.br/json/last/USD-BRL`).
  - **Insights em Linguagem Natural (Opcional):** Google Gemini API (`gemini-2.5-flash` via Google AI Studio Free Tier) acionado sob demanda para resumir anomalias mensais.

## 2. Estrutura de Pastas

```text
├── .github/
│   └── workflows/
│       └── sync.yml                 # Cron gratuito a cada 6h chamando /api/cron/sync
├── prisma/
│   ├── schema.prisma                # Modelagem relacional completa
│   └── seed.ts                      # Dados realistas (Itaú salário R$ 1600, Inter, Binance, ativos)
├── public/
│   └── manifest.json                # Configuração PWA para instalação mobile
├── src/
│   ├── app/
│   │   ├── (auth)/
│   │   │   └── login/page.tsx       # Tela de login restrita
│   │   ├── (dashboard)/
│   │   │   ├── layout.tsx           # Sidebar, header com seletor BRL/USD e botão Sync
│   │   │   ├── page.tsx             # Dashboard principal (KPIs, gráficos, recomendações)
│   │   │   ├── transacoes/page.tsx  # Tabela completa de gastos/receitas e filtros
│   │   │   ├── investimentos/page.tsx # Abas de ativos + metas de alocação
│   │   │   └── regras/page.tsx      # Gerenciador de regras de explicação e orçamentos
│   │   └── api/
│   │       ├── cron/sync/route.ts   # Endpoint protegido para sincronização periódica
│   │       └── webhook/shortcut/route.ts # Endpoint opcional para Apple Atalhos (Pix em tempo real)
│   ├── actions/                     # Server Actions para mutações da UI
│   │   ├── transactions.ts          # Editar transação, criar lançamento manual, criar regra rápida
│   │   ├── investments.ts           # CRUD manual de ativos e atualização de metas de alocação
│   │   └── rules.ts                 # CRUD de ClassificationRule e BudgetLimit
│   ├── lib/
│   │   ├── prisma.ts                # Singleton do PrismaClient
│   │   ├── auth-guard.ts            # Helper requireAuthorizedUser() para Server Actions e APIs
│   │   ├── supabase/                # Clientes server/client do Supabase Auth
│   │   ├── integrations/
│   │   │   ├── pluggy.ts            # Busca contas, transações e investimentos no Meu Pluggy
│   │   │   ├── market-data.ts       # Cotações B3 (Brapi/Yahoo), EUA (Yahoo) e USD/BRL (AwesomeAPI)
│   │   │   └── crypto.ts            # Saldos Binance (Read-Only) + cotações CoinGecko
│   │   └── engines/
│   │       ├── classifier.ts        # Motor de deduplicação, regras de padrão e explicação
│   │       ├── advisor.ts           # Motor de recomendações (rebalanceamento, reserva, alertas)
│   │       └── snapshot.ts          # Geração/atualização do NetWorthSnapshot diário
│   └── components/
│       ├── ui/                      # Componentes base Shadcn/UI
│       ├── dashboard/                 # Cards de KPI, gráficos Recharts e cards de recomendação
│       ├── transactions/              # DataTable TanStack, filtros e modal de regra
│       └── investments/               # Abas por classe e sliders de meta de alocação
├── .env.example
├── .gitignore
├── GEMINI.md
├── SPEC.md
├── ARCHITECTURE.md
├── TASKS.md
└── next.config.ts
```

## 3. Modelagem de Dados (`prisma/schema.prisma`)

```prisma
generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider  = "postgresql"
  url       = env("DATABASE_URL")
  directUrl = env("DIRECT_URL")
}

enum AccountType {
  CHECKING
  CREDIT_CARD
  INVESTMENT
  CRYPTO_WALLET
}

enum TransactionType {
  INCOME
  EXPENSE
}

enum RecurrenceType {
  MONTHLY_FIXED
  SUBSCRIPTION
  VARIABLE
  NONE
}

enum AssetClass {
  FIXED_INCOME
  BR_STOCK
  FII
  US_STOCK
  CRYPTO
  CASH
}

model Account {
  id              String        @id @default(cuid())
  externalId      String?       @unique
  name            String
  institution     String        // Ex: "Itaú", "Inter", "Binance"
  type            AccountType
  balance         Decimal       @db.Decimal(14, 2)
  currency        String        @default("BRL")
  lastSyncAt      DateTime?
  transactions    Transaction[]
  createdAt       DateTime      @default(now())
  updatedAt       DateTime      @updatedAt
}

model Transaction {
  id                 String              @id @default(cuid())
  externalId         String?             @unique
  accountId          String
  account            Account             @relation(fields: [accountId], references: [id], onDelete: Cascade)
  date               DateTime
  amount             Decimal             @db.Decimal(14, 2)
  type               TransactionType
  category           String              // Ex: "Salário", "Alimentação", "Transporte", "Lazer"
  description        String              // Descrição limpa
  rawDescription     String              // Descrição original vinda do banco
  explanation        String              // Explicação legível do motivo/origem da movimentação
  isRecurring        Boolean             @default(false)
  recurrenceType     RecurrenceType      @default(NONE)
  isInternalTransfer Boolean             @default(false)
  ruleId             String?
  rule               ClassificationRule? @relation(fields: [ruleId], references: [id], onDelete: SetNull)
  createdAt          DateTime            @default(now())
  updatedAt          DateTime            @updatedAt

  @@index([date])
  @@index([category])
  @@index([accountId])
}

model ClassificationRule {
  id                   String           @id @default(cuid())
  name                 String
  institutionFilter    String?          // Ex: "Itaú"
  keywordPattern       String?          // Substring ou regex simples na descrição
  transactionType      TransactionType?
  minAmount            Decimal?         @db.Decimal(14, 2)
  maxAmount            Decimal?         @db.Decimal(14, 2)
  dayOfMonthStart      Int?             // 1 a 31
  dayOfMonthEnd        Int?             // 1 a 31
  targetCategory       String
  targetRecurrenceType RecurrenceType   @default(NONE)
  generatedExplanation String           // Texto aplicado ao campo Transaction.explanation
  isInternalTransfer   Boolean          @default(false)
  priority             Int              @default(0)
  isActive             Boolean          @default(true)
  transactions         Transaction[]
  createdAt            DateTime         @default(now())
}

model Asset {
  id            String     @id @default(cuid())
  externalId    String?    @unique
  symbol        String     // Ex: "ITSA4", "AAPL", "BTC", "CDB-INTER-100"
  name          String
  assetClass    AssetClass
  institution   String
  quantity      Decimal    @db.Decimal(18, 8)
  averagePrice  Decimal    @db.Decimal(14, 4)
  currentPrice  Decimal    @db.Decimal(14, 4)
  currency      String     @default("BRL")
  isLiquid      Boolean    @default(false) // Define se entra no cálculo da Reserva de Emergência
  updatedAt     DateTime   @updatedAt
}

model AllocationTarget {
  id               String     @id @default(cuid())
  assetClass       AssetClass @unique
  targetPercentage Decimal    @db.Decimal(5, 2) // Soma das classes deve fechar 100.00
}

model BudgetLimit {
  id           String  @id @default(cuid())
  category     String  @unique
  monthlyLimit Decimal @db.Decimal(14, 2)
}

model NetWorthSnapshot {
  id             String   @id @default(cuid())
  date           DateTime @unique // Normalizado para 00:00:00 UTC do dia
  totalBrl       Decimal  @db.Decimal(14, 2)
  totalUsd       Decimal  @db.Decimal(14, 2)
  cashBrl        Decimal  @db.Decimal(14, 2)
  fixedIncomeBrl Decimal  @db.Decimal(14, 2)
  equitiesBrl    Decimal  @db.Decimal(14, 2)
  cryptoBrl      Decimal  @db.Decimal(14, 2)
  usdBrlRate     Decimal  @db.Decimal(10, 4)
}
```

## 4. Arquitetura dos Motores Internos

### A. Pipeline de Classificação (`src/lib/engines/classifier.ts`)
Toda nova transação passa por 3 etapas ordenadas antes do `upsert`:
1. **Detecção de Movimentação Interna:** Verifica termos padrão de pagamento de fatura (`"PAGAMENTO FATURA"`, `"PGTO CARTAO"`) ou transferências entre contas cadastradas (mesmo valor absoluto em janela de até 24h com sinais opostos). Marca `isInternalTransfer = true` e preenche `explanation = "Movimentação interna entre contas próprias / pagamento de fatura"`.
2. **Avaliação de `ClassificationRule` (por `priority` decrescente):**
   - Checa compatibilidade de `institutionFilter`, `transactionType`, `keywordPattern` (case-insensitive), intervalo `[minAmount, maxAmount]` e janela `[dayOfMonthStart, dayOfMonthEnd]`.
   - Ao encontrar match, aplica `targetCategory`, `targetRecurrenceType`, `isRecurring = (targetRecurrenceType !== 'NONE')` e `explanation = rule.generatedExplanation`.
3. **Fallback Padrão:** Caso nenhuma regra corresponda, mantém a categoria sugerida pelo agregador (ou `"Outros"`) e gera uma explicação descritiva básica com base na instituição e método (ex.: `"Movimentação via Pix registrada em Inter"`).

### B. Motor de Recomendações (`src/lib/engines/advisor.ts`)
Função pura que recebe o estado consolidado atual e retorna uma lista priorizada de objetos `{ id, type, severity, title, description, actionLabel, actionHref }`:
1. **Rebalanceamento de Aporte:** Converte todos os ativos para BRL usando a cotação atual USD/BRL, calcula o `% atual` de cada `AssetClass` e compara com `AllocationTarget`. Para a classe com maior déficit positivo (`targetPercentage - currentPercentage > 2%`), calcula o valor em R$ necessário para equilibrar e gera recomendação de próximo aporte.
2. **Reserva de Emergência:** Soma ativos com `isLiquid = true` + saldos em `CHECKING` e divide pela média mensal de despesas reais (`isInternalTransfer = false`) dos últimos 3 meses. Exibe status (`Crítico < 3 meses`, `Em construção 3-6 meses`, `Adequado >= 6 meses`).
3. **Alerta de Caixa Ocioso:** Se o saldo em contas correntes (`CHECKING`) exceder 1,5x a despesa média mensal, sugere transferir o excedente para liquidez diária rentável.
4. **Monitoramento de Orçamento:** Compara gastos do mês corrente por categoria contra `BudgetLimit`, alertando faixas de `>= 80%` (atenção) e `> 100%` (estouro).

## 5. Política de Segurança (Git e Aplicação Web)

### A. Segurança no Repositório Git
- **`.gitignore` Obrigatório (criado no primeiro commit):**
  ```gitignore
  .env
  .env*.local
  .env.production
  !.env.example
  *.pem
  *.key
  *.sql
  *.dump
  ```
- **Separação de Ambientes:** Credenciais reais residem apenas no `.env.local` (máquina local), nas *Environment Variables* encriptadas da **Vercel** e nos *Repository Secrets* do **GitHub Actions**.
- **Prevenção de Histórico Contaminado:** Caso alguma chave seja gravada acidentalmente em arquivo rastreado, o commit deve ser bloqueado antes do `push` (e a chave imediatamente revogada nos provedores).

### B. Segurança da Aplicação e Infraestrutura
1. **Defesa em Profundidade na Autenticação:**
   - **Camada 1 (Supabase Auth):** Cadastro público desabilitado no painel; autenticação via Magic Link ou Senha forte + MFA.
   - **Camada 2 (Middleware Next.js):** Intercepta todas as rotas privadas verificando sessão ativa e igualdade exata com `ALLOWED_USER_EMAIL`.
   - **Camada 3 (Server Actions):** Cada função em `src/actions/*` chama `requireAuthorizedUser()` antes de consultar ou alterar o Prisma.
   - **Camada 4 (Banco de Dados):** Ativar RLS (`ALTER TABLE ... ENABLE ROW LEVEL SECURITY`) em todas as tabelas no Supabase sem políticas públicas para o papel `anon`, impedindo acesso direto pela URL pública do Supabase.
2. **Segurança das Rotas de API (`/api/cron/sync` e `/api/webhook/shortcut`):**
   - Autenticação via Bearer Token comparado com `crypto.timingSafeEqual` (evita *timing attacks*).
   - Validação de esquema via **Zod** no webhook do Apple Atalhos (limita tamanho de strings, valida tipos numéricos e descarta campos extras).
3. **Hardening HTTP (`next.config.ts`):**
   - Configurar headers de resposta: `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin` e `Permissions-Policy: camera=(), microphone=(), geolocation=()`.
4. **Menor Privilégio nas APIs Externas:**
   - **Binance:** Utilizar chave com permissão estrita de **Read-Only** (trading e saques desabilitados).
   - **Meu Pluggy:** Utilizar apenas o conector pessoal `MeuPluggy` em ambiente seguro no backend.