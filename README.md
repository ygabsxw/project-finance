# Personal Finance & Wealth Hub

Aplicação web pessoal (PWA) para consolidação financeira, explicação automática de transações, análise de gastos, carteira de investimentos e recomendações práticas — construída para operar com **custo zero** usando Next.js (App Router), Supabase, Prisma, Vercel Hobby e GitHub Actions.

---

## Arquitetura & Segurança

- **Single-Tenant Privado:** cadastro público desabilitado no Supabase Auth; acesso bloqueado no `middleware.ts` e nas Server Actions via `requireAuthorizedUser()` comparando `ALLOWED_USER_EMAIL`.
- **Banco Blindado (RLS):** Row Level Security ativado em todas as tabelas do PostgreSQL (`prisma/migrations/00000000000001_enable_rls`) sem acesso para `anon` ou `authenticated`.
- **APIs Protegidas:** `/api/cron/sync` e `/api/webhook/shortcut` validam Bearer tokens em tempo constante (`crypto.timingSafeEqual`) e esquemas estritos com **Zod**.
- **Hardening HTTP:** headers `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy` e `Permissions-Policy` aplicados em `next.config.ts`.

---

## Como Gerar as Chaves Gratuitas

1. **Supabase (PostgreSQL + Auth):**
   - Crie um projeto em [supabase.com](https://supabase.com).
   - Em **Authentication → Sign In / Providers**, desative **Allow new users to sign up** e crie seu usuário manualmente em **Authentication → Users**.
   - Copie `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL` (porta `6543` com `?pgbouncer=true`) e `DIRECT_URL` (porta `5432`).
2. **Meu Pluggy (Open Finance Brasil — Itaú, Inter, XP, etc.):**
   - Crie uma conta gratuita no **Meu Pluggy** (`meu.pluggy.ai`).
   - Conecte suas instituições via Open Finance e copie `PLUGGY_CLIENT_ID`, `PLUGGY_CLIENT_SECRET` e os IDs em `PLUGGY_ITEM_IDS` (separados por vírgula).
3. **Binance (Cripto — Read-Only):**
   - No painel da Binance → **Gerenciamento de API**, crie uma chave com **somente leitura (Enable Reading)** ativada e **trading/saques desabilitados**.
   - Preencha `BINANCE_API_KEY` e `BINANCE_API_SECRET`.
4. **Brapi.dev (Cotações B3):**
   - Crie uma conta gratuita em [brapi.dev](https://brapi.dev) e preencha `BRAPI_TOKEN` (caso ausente ou limite atingido, `yahoo-finance2` entra como fallback automático).
5. **Segredos de Cron & Webhook:**
   - Gere dois tokens aleatórios fortes no terminal:
     ```bash
     openssl rand -hex 32
     ```
   - Preencha `CRON_SECRET` e `WEBHOOK_SECRET`.

---

## Uso Local

1. Copie o template de ambiente (nunca versione `.env.local`):
   ```bash
   cp .env.example .env.local
   ```
2. Instale dependências e gere o cliente Prisma:
   ```bash
   npm install
   npx prisma generate
   ```
3. Aplique as migrations e popule o banco com dados fictícios iniciais:
   ```bash
   set -a && source .env.local && set +a
   npx prisma migrate deploy
   npm run db:seed
   ```
4. Execute o servidor de desenvolvimento:
   ```bash
   npm run dev
   ```

---

## Deploy na Vercel & Cron Gratuito (GitHub Actions)

1. **Vercel (Hobby):**
   - Importe o repositório e configure todas as variáveis do `.env.example` em **Project Settings → Environment Variables** (nunca exponha segredos com prefixo `NEXT_PUBLIC_`).
2. **GitHub Actions (`.github/workflows/sync.yml`):**
   - No repositório do GitHub, acesse **Settings → Secrets and variables → Actions** e crie:
     - `APP_URL`: URL pública do seu deploy na Vercel (ex.: `https://seu-projeto.vercel.app`)
     - `CRON_SECRET`: exatamente o mesmo valor de `CRON_SECRET` configurado na Vercel
   - O workflow dispara `POST /api/cron/sync` automaticamente a cada 6 horas (`0 */6 * * *`) ou sob demanda via *Run workflow*.

---

## Apple Pay & Atalhos (`/api/webhook/shortcut`)

Para registrar automaticamente compras por aproximação do **Cartão Caixa (Adicional)** e do **Cartão Flash (VA)**:
- No iPhone, abra **Atalhos → Automação → + → Transação** (selecione o cartão da **Caixa** e o cartão da **Flash** na Carteira Apple).
- Marque **Executar Imediatamente** e adicione a ação **Obter Conteúdo da URL**:
  - Método: `POST`
  - URL: `https://seu-app.vercel.app/api/webhook/shortcut`
  - Header: `Authorization` = `Bearer <WEBHOOK_SECRET>`
  - Corpo JSON (aceita números ou strings como `"R$ 45,90"`):
    ```json
    {
      "amount": "[Transação → Valor]",
      "merchant": "[Transação → Comerciante]",
      "cardName": "[Transação → Cartão]",
      "paymentMethod": "Apple Pay"
    }
    ```
  - O backend identifica automaticamente `"Caixa"` (`Cartão Caixa (Adicional)`) e `"Flash"` (`Cartão Flash (VA)`), aplica suas regras de classificação e exibe o badge **Apple Pay** em **Transações** (com botão **Especificar** caso o nome do estabelecimento venha genérico).
