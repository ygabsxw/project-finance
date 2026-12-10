# TASKS.md — Plano de Execução em Fases

> **Instrução para o Agente:** Execute uma fase por vez. Ao concluir cada item, marque `[x]` neste arquivo, valide o build/tipagem (`npm run build` / `tsc --noEmit`) e aguarde confirmação antes de iniciar a próxima fase. Siga estritamente as regras de segurança definidas em `GEMINI.md`.

---

## Fase 1: Segurança Inicial, Setup, Banco de Dados, Auth e Seed Realista
- [x] **1.0 Segurança Inicial & Git:** Criar `.gitignore` bloqueando `.env*` (exceto `.env.example`), chaves (`*.pem`, `*.key`) e dumps (`*.sql`, `*.dump`) antes de qualquer outro arquivo; configurar headers de segurança HTTP em `next.config.ts`.
- [x] **1.1 Inicialização do Projeto:** Configurar Next.js (App Router), TypeScript estrito, Tailwind CSS, Zod, Shadcn/UI (button, card, table, dialog, badge, tabs, select, input, slider, progress) e `public/manifest.json` para PWA.
- [x] **1.2 Prisma & Schema:** Criar `prisma/schema.prisma` conforme especificado em `ARCHITECTURE.md` e gerar o cliente Prisma (`npx prisma generate`).
- [x] **1.3 Autenticação Privada & RLS:** Configurar Supabase Auth (`src/lib/supabase/`), `middleware.ts` e helper `requireAuthorizedUser()` (`src/lib/auth-guard.ts`) validando `process.env.ALLOWED_USER_EMAIL`, e gerar migration SQL ativando Row Level Security (RLS) nas tabelas do Prisma.
- [x] **1.4 Seed de Dados Realistas (`prisma/seed.ts`):** Popular o banco com dados fictícios seguros:
  - Contas: Itaú (Conta Corrente), Inter (Conta Corrente + Cartão), Binance (Cripto).
  - Regra ativa: *"Salário Mensal Itaú"* (entradas entre R$ 1.550 e R$ 1.650 no Itaú -> Categoria `Salário`, Recorrência `MONTHLY_FIXED`, Explicação *"Salário mensal recorrente identificado pelo padrão de valor e instituição"*).
  - Histórico de 3 meses de transações variadas (incluindo salários mensais de R$ 1.600 no Itaú, gastos de alimentação/transporte/assinaturas e uma transferência interna Itaú -> Inter).
  - Carteira de investimentos diversificada (Renda Fixa, Ações BR, FIIs, Ações EUA e Cripto), metas de alocação somando 100%, limites de orçamento e 90 dias de `NetWorthSnapshot`.
- [ ] **Validação da Fase 1:** Executar `npx tsc --noEmit`, conferir `git status` para garantir ausência de arquivos sensíveis e testar o fluxo de login + execução do `seed`. *(Concluído: `npx tsc --noEmit` e `git status` validados sem erros/segredos; pendente apenas configurar `.env.local` com as credenciais Supabase para rodar `npx prisma migrate deploy`, `npm run db:seed` e testar o login ao vivo).*

---

## Fase 2: Motores de Inteligência (`classifier.ts`, `advisor.ts` e `snapshot.ts`)
- [ ] **2.1 Motor de Classificação (`src/lib/engines/classifier.ts`):**
  - Implementar detecção de transferências internas e pagamentos de fatura (`isInternalTransfer`).
  - Implementar avaliador de `ClassificationRule` ordenado por `priority` (instituição, palavra-chave, faixa de valor, dia do mês) preenchendo `category`, `recurrenceType` e `explanation`.
  - Implementar função auxiliar para reprocessar transações existentes quando uma nova regra for criada.
- [ ] **2.2 Motor de Recomendações (`src/lib/engines/advisor.ts`):**
  - Implementar cálculo de alocação atual vs. `AllocationTarget` (com conversão USD/BRL) gerando recomendação de onde realizar o próximo aporte.
  - Implementar cálculo do termômetro da Reserva de Emergência (meses cobertos em ativos líquidos).
  - Implementar alertas de caixa parado em conta corrente e alertas de teto de orçamento (`>= 80%` e `> 100%`).
- [ ] **2.3 Motor de Snapshot (`src/lib/engines/snapshot.ts`):**
  - Implementar rotina idempotente (`upsert` por data UTC normalizada) que consolida saldos e investimentos em `NetWorthSnapshot`.
- [ ] **Validação da Fase 2:** Validar com script de verificação que a regra do salário de R$ 1.600 no Itaú e a deduplicação de transferência interna funcionam corretamente.

---

## Fase 3: Interface Completa (Dashboard, Transações, Investimentos e Regras)
- [ ] **3.1 Layout & Navegação (`src/app/(dashboard)/layout.tsx`):** Sidebar responsiva (drawer no mobile), alternador global de moeda (**BRL / USD**) e botão de sincronização manual.
- [ ] **3.2 Dashboard Principal (`src/app/(dashboard)/page.tsx`):**
  - Cards de KPI (Patrimônio Total, Saldo em Conta, Investido, Receita/Despesa do Mês, Taxa de Poupança e Card da Reserva de Emergência).
  - Gráfico de Rosca/Barras de Alocação de Capital (com abas por Classe, Instituição e Moeda).
  - Gráfico de Área de Evolução Patrimonial e Gráfico de Barras Receita vs. Despesa.
  - Seção **"O que fazer agora"** renderizando os cards gerados pelo `advisor.ts`.
- [ ] **3.3 Tabela de Transações (`src/app/(dashboard)/transacoes/page.tsx`):**
  - Tabela TanStack com busca, filtros por conta, categoria, tipo, recorrência e período, ocultando ou destacando transferências internas.
  - Exibição clara da coluna/badge `explanation` em cada linha.
  - Edição inline de categoria/explicação, modal de adição manual e botão **"Criar regra a partir desta transação"** (com validação Zod + `requireAuthorizedUser()`).
- [ ] **3.4 Carteira de Investimentos (`src/app/(dashboard)/investimentos/page.tsx`):**
  - Abas: **Visão Geral | Renda Fixa | Ações & FIIs | Exterior | Cripto**.
  - Tabela de ativos com rentabilidade, peso atual vs. peso meta, cadastro/edição manual de ativos e painel de configuração dos percentuais de `AllocationTarget`.
- [ ] **3.5 Regras & Orçamentos (`src/app/(dashboard)/regras/page.tsx`):**
  - Listagem, criação, edição e ativação/desativação de `ClassificationRule` (com opção de aplicar retroativamente).
  - Gestão de tetos mensais por categoria (`BudgetLimit`).
- [ ] **Validação da Fase 3:** Navegar por todas as rotas no modo desktop e mobile verificando responsividade, gráficos e proteção das Server Actions.

---

## Fase 4: Conectores Reais, Automação Cron e Auditoria de Segurança
- [ ] **4.1 Conector Meu Pluggy (`src/lib/integrations/pluggy.ts`):** Implementar sincronização de contas, cartões, transações (passando pelo `classifier.ts`) e investimentos BR usando `pluggy-sdk` com `upsert` por `externalId`.
- [ ] **4.2 Conector de Mercado & Câmbio (`src/lib/integrations/market-data.ts`):** Integrar `brapi.dev` (B3), `yahoo-finance2` (EUA/fallback) e AwesomeAPI (`USD-BRL`) com cache em memória/banco para respeitar limites gratuitos.
- [ ] **4.3 Conector Cripto (`src/lib/integrations/crypto.ts`):** Integrar leitura de saldos Spot/Earn da Binance (via assinatura HMAC SHA256 com chave *Read-Only*) e cotações via CoinGecko.
- [ ] **4.4 Endpoint Cron & Webhook Seguros (`src/app/api/cron/sync/route.ts`, `src/app/api/webhook/shortcut/route.ts` e `.github/workflows/sync.yml`):**
  - Validar Bearer Tokens com `crypto.timingSafeEqual`, validar payloads do webhook com Zod e garantir que nenhum log exponha headers ou variáveis de ambiente.
  - Configurar workflow do GitHub Actions rodando a cada 6 horas usando exclusivamente `${{ secrets.CRON_SECRET }}` e `${{ secrets.APP_URL }}`.
- [ ] **4.5 Documentação Final:** Criar `.env.example` comentado (sem valores reais) e `README.md` detalhando onde gerar cada chave gratuita (Supabase, Meu Pluggy, Brapi, Binance Read-Only) e como configurar os Secrets no GitHub/Vercel.
- [ ] **4.6 Auditoria Final de Segurança & Build:** Executar `npm run build`, revisar `git status` e buscar padrões de segredos no código confirmando que `.env` não está rastreado, nenhum segredo está hardcoded e todas as Server Actions exigem sessão autorizada.