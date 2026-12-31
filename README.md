# Vault Wealth

Aplicação web pessoal (PWA) para consolidação financeira, categorização inteligente de transações, controle de fluxo de caixa e análise quantitativa de investimentos (Renda Fixa, Ações BR, FIIs, Exterior e Cripto) — projetada para operar com baixo custo usando Next.js (App Router), Supabase, Prisma, Vercel Hobby e GitHub Actions.

---

## Principais Recursos

- **Visão Geral & CFO Pessoal (IA):** patrimônio consolidado em BRL/USD, evolução patrimonial, metas de alocação, diagnóstico mensal e fechamento versionado e auditoria de gastos recorrentes (*vazamentos silenciosos*).
- **Fluxo & Gastos:** receitas vs. despesas sem duplicidade de transferências internas, faturas de cartão e separação por titularidade (**Meu Dinheiro**, **Benefícios/VR** e **Terceiros/Adicional**).
- **Investimentos & Mercado Cripto (4 Abas):**
  - **Visão Geral & Alocação:** simulador de aporte mensal (*"Onde investir hoje"* sem vendas), volatilidade/Sharpe, sugestões de alocação com IA e metas por classe.
  - **Renda Fixa:** taxas oficiais do **Tesouro Direto** e **BCB (Selic/IPCA)**, comparador líquido com tabela regressiva de IR (`CDB/Tesouro` vs. `LCI/LCA` vs. `IPCA+`) e cenários macro.
  - **Ações, FIIs & Exterior:** scoring fundamentalista (*Fórmula Mágica & Qualidade*) com fallback da `brapi.dev` para B3, motor quantitativo próprio para **ETFs** (taxa adm., Sharpe/Volatilidade 12m e liquidez), radar de notícias (Yahoo + Google News BR) e radar de oportunidades fora da carteira.
  - **Cripto:** análise de ciclos (Múltiplo de Mayer, Fear & Greed, MVRV/NUPL), bandas `±5%` com reserva em stablecoin e scoring quantitativo cripto.
- **Chat com a Carteira:** assistente via Vercel AI SDK com *tool calling* sobre consultas reais ao PostgreSQL e somente os provedores autorizados para chat.

---

## Arquitetura & Segurança

- **Single-Tenant Privado:** o operador deve desabilitar cadastros no Supabase Auth; acesso bloqueado no `middleware.ts` e nas Server Actions via `requireAuthorizedUser()` validando `ALLOWED_USER_EMAIL`.
- **Banco Blindado (RLS):** Row Level Security ativado em todas as tabelas do PostgreSQL (`prisma/migrations/00000000000001_enable_rls`) sem permissões para `anon` ou `authenticated`.
- **APIs Protegidas:** `/api/cron/sync` e `/api/webhook/shortcut` validam Bearer tokens em tempo constante (`crypto.timingSafeEqual`) e payloads validados estritamente com **Zod**.
- **IA externa opcional**. As chaves por si só não permitem envio. Para cada finalidade em `env.example`, indique em `AI_ALLOWED_*` os destinos permitidos (`google`, `groq`, `openrouter`, separados por vírgula). O chat envia o que você escreve. Evite dados identificáveis. Confira os destinos em /seguranca e leia [acesso e recuperação](docs/seguranca-autenticacao.md).
- **Isolamento de Segredos:** apenas `NEXT_PUBLIC_SUPABASE_URL` e `NEXT_PUBLIC_SUPABASE_ANON_KEY` são expostas ao cliente; todas as chaves de API e tokens operam estritamente no servidor.
- **Hardening HTTP:** headers `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy` e `Permissions-Policy` aplicados em `next.config.ts`.

---

## Frequência de Atualização Automática & Cache

| Fluxo / Fonte | Frequência / TTL | Como Funciona |
| :--- | :--- | :--- |
| **Sincronização Principal** (Open Finance, Binance, Cotações e Snapshot) | **A cada 6 horas** (`0 */6 * * *` UTC) | GitHub Actions dispara `POST /api/cron/sync` (também executável manualmente pela UI ou *Run workflow*). |
| **Apple Pay & Notificações Bancárias** | **Tempo real** (por evento) | App Atalhos (iOS) envia `POST /api/webhook/shortcut` imediatamente após compras por aproximação ou notificações. |
| **Indicadores Macro & Tesouro** (Selic, IPCA, Tesouro Direto, US T-Bill `^IRX`) | **24 horas** (cache em banco) | Persistido em `MarketIndicatorCache` para evitar chamadas redundantes e respeitar limites de API. |
| **Indicadores Cripto On-Chain** (Mayer 200d, Fear & Greed, MVRV/NUPL) | **24 horas** (cache em banco) | Atualizado via Binance, Yahoo Finance, Alternative.me e BGeometrics. |
| **Radares de Oportunidades** (Tradicional e Cripto) | **24 horas** (cache em banco) | Cache em `MarketIndicatorCache`, com botão de atualização manual na tela. |
| **Radar de Notícias da Carteira** (Yahoo + Google News BR) | **6 horas** (cache em banco) | Cache em `MarketIndicatorCache`, com botão de atualização manual na tela. |
| **Cotações Rápidas & Câmbio USD/BRL** | **60 segundos** (memória) | Cache curto em memória durante consultas ativas (`AwesomeAPI`, `brapi.dev`, `yahoo-finance2`). |
| **Auditoria de Vazamentos & Resumo Mensal** | **7 dias / Mensal** | Persistidos no PostgreSQL (`MarketIndicatorCache` / `MonthlyInsight`), com recálculo sob demanda. |

---

## Como Configurar as Chaves Gratuitas

Consulte o template [`env.example`](env.example) para a lista completa de variáveis:

1. **Supabase (PostgreSQL + Auth):**
   - Crie um projeto em [supabase.com](https://supabase.com).
   - Em **Authentication → Sign In / Providers**, desative **Allow new users to sign up** e **Allow anonymous sign-ins** e crie seu usuário manualmente em **Authentication → Users**.
   - Preencha `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `DATABASE_URL` (pooler porta `6543` com `?pgbouncer=true`), `DIRECT_URL` (porta `5432`) e `ALLOWED_USER_EMAIL`.
   - Configure `ALLOWED_USER_ID` com o UUID do titular antes de exigir MFA. Siga o [ensaio de acesso e recuperação](docs/seguranca-autenticacao.md) em instância isolada.
2. **Open Finance (Meu Pluggy):**
   - Conecte suas instituições no [Meu Pluggy](https://meu.pluggy.ai) e preencha `PLUGGY_CLIENT_ID`, `PLUGGY_CLIENT_SECRET` e `PLUGGY_ITEM_IDS` (IDs separados por vírgula).
3. **Binance (Cripto — Somente Leitura):**
   - Crie uma API Key com permissão **estritamente Read-Only (Enable Reading)**, mantendo trading e saques desativados, e preencha `BINANCE_API_KEY` e `BINANCE_API_SECRET`.
4. **Brapi.dev (Cotações e Fallback B3):**
   - Crie uma conta gratuita em [brapi.dev](https://brapi.dev) e preencha `BRAPI_TOKEN`.
5. **Provedores de IA (Free Tier / Fallback):**
   - Preencha `GEMINI_API_KEY` (Google AI Studio), `GROQ_API_KEY` (Groq) e/ou `OPENROUTER_API_KEY` (OpenRouter). Sem chaves configuradas, os motores quantitativos continuam funcionando normalmente em TypeScript determinístico.
6. **Segredos de Cron & Webhook:**
   - Gere dois tokens aleatórios fortes:
     ```bash
     openssl rand -hex 32
     ```
   - Preencha `CRON_SECRET` e `WEBHOOK_SECRET`.

---

## Uso Local

O conector instalado é `pluggy-sdk` 0.98.x. Não é preciso habilitar Pluggy, Binance ou IA para usar lançamentos, fechamentos e simulações. Mantenha cadastro público desligado, fixe o UUID em `ALLOWED_USER_ID` após conferir o acesso e ensaie a recuperação antes de configurar MFA. Use `VAULT_DEMO=1 npm run db:seed` exclusivamente com um banco local separado chamado `vault_demo`.

Os saldos são declarados. Em conta corrente, negativo significa dívida. Em cartão, positivo significa obrigação. Saldos agregados de corretoras e carteiras cripto ficam fora do patrimônio para evitar dupla contagem com custódia. Registre caixa de corretora não representado como ativo Caixa. Só a parcela pessoal compõe o fluxo padrão. Salários e benefícios de 25 em diante entram na competência seguinte (UTC). A cotação atual do dólar é usada para avaliar posições e exibição, nunca para reescrever a liquidação de um gasto. A série líquida começa nos snapshots com o novo contrato. O legado não comprova conversão ou custo histórico.

Valide com `npm run typecheck`, `npm run lint`, `npm run test:offline` e `npm run build`. Os scripts PostgreSQL são separados e requerem bancos descartáveis isolados. O ambiente local de trabalho pode ter seu próprio arquivo de exemplo preenchido. Copie apenas o modelo vazio versionado.


1. Copie o template de ambiente (nunca versione `.env` ou `.env.local`):
   ```bash
   cp env.example .env.local
   ```
2. Instale dependências e gere o cliente Prisma:
   ```bash
   npm ci
   npx prisma generate
   ```
3. Aplique as migrações primeiro em uma instância PostgreSQL descartável com os papéis `anon` e `authenticated`:
   ```bash
   set -a && source .env.local && set +a
   npx prisma migrate deploy
   ```
4. Execute o servidor de desenvolvimento:
   ```bash
   npm run dev
   ```

---

## Deploy na Vercel & Cron Gratuito (GitHub Actions)

1. **Vercel (Hobby):**
   - Importe o repositório e configure todas as variáveis do `env.example` em **Project Settings → Environment Variables** (nunca exponha segredos com prefixo `NEXT_PUBLIC_`).
2. **GitHub Actions (`.github/workflows/sync.yml`):**
   - No repositório do GitHub, acesse **Settings → Secrets and variables → Actions** e cadastre:
     - `APP_URL`: URL pública do seu deploy na Vercel (ex.: `https://seu-projeto.vercel.app`)
     - `CRON_SECRET`: exatamente o mesmo valor de `CRON_SECRET` configurado na Vercel

---

## Automação iOS / Apple Pay (`/api/webhook/shortcut`)

Para registrar automaticamente gastos feitos via Apple Pay ou notificações bancárias no iPhone:
- No app **Atalhos → Automação**, crie uma automação por **Transação** (Carteira Apple) ou **Notificação** com **Executar Imediatamente**.
- Adicione a ação **Obter Conteúdo da URL**:
  - **Método:** `POST`
  - **URL:** `https://seu-projeto.vercel.app/api/webhook/shortcut`
  - **Header:** `Authorization` = `Bearer <WEBHOOK_SECRET>`
  - **Corpo JSON** (aceita números ou strings formatadas):
    ```json
    {
      "amount": "[Valor]",
      "merchant": "[Comerciante]",
      "cardName": "[Nome do Cartão]",
      "paymentMethod": "Apple Pay"
    }
    ```
- O backend aplica automaticamente suas regras de classificação e deduplicação.
