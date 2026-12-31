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
- [x] **Validação da Fase 1:** Executar `npx tsc --noEmit`, conferir `git status` para garantir ausência de arquivos sensíveis e testar o fluxo de login + execução do `seed`.

---

## Fase 2: Motores de Inteligência (`classifier.ts`, `advisor.ts` e `snapshot.ts`)
- [x] **2.1 Motor de Classificação (`src/lib/engines/classifier.ts`):**
  - Implementar detecção de transferências internas e pagamentos de fatura (`isInternalTransfer`).
  - Implementar avaliador de `ClassificationRule` ordenado por `priority` (instituição, palavra-chave, faixa de valor, dia do mês) preenchendo `category`, `recurrenceType` e `explanation`.
  - Implementar função auxiliar para reprocessar transações existentes quando uma nova regra for criada.
- [x] **2.2 Motor de Recomendações (`src/lib/engines/advisor.ts`):**
  - Implementar cálculo de alocação atual vs. `AllocationTarget` (com conversão USD/BRL) gerando recomendação de onde realizar o próximo aporte.
  - Implementar cálculo do termômetro da Reserva de Emergência (meses cobertos em ativos líquidos).
  - Implementar alertas de caixa parado em conta corrente e alertas de teto de orçamento (`>= 80%` e `> 100%`).
- [x] **2.3 Motor de Snapshot (`src/lib/engines/snapshot.ts`):**
  - Implementar rotina idempotente (`upsert` por data UTC normalizada) que consolida saldos e investimentos em `NetWorthSnapshot`.
- [x] **Validação da Fase 2:** Validar com script de verificação que a regra do salário de R$ 1.600 no Itaú e a deduplicação de transferência interna funcionam corretamente.

---

## Fase 3: Interface Completa (Dashboard, Transações, Investimentos e Regras)
- [x] **3.1 Layout & Navegação (`src/app/(dashboard)/layout.tsx`):** Sidebar responsiva (drawer no mobile), alternador global de moeda (**BRL / USD**) e botão de sincronização manual.
- [x] **3.2 Dashboard Principal (`src/app/(dashboard)/page.tsx`):**
  - Cards de KPI (Patrimônio Total, Saldo em Conta, Investido, Receita/Despesa do Mês, Taxa de Poupança e Card da Reserva de Emergência).
  - Gráfico de Rosca/Barras de Alocação de Capital (com abas por Classe, Instituição e Moeda).
  - Gráfico de Área de Evolução Patrimonial e Gráfico de Barras Receita vs. Despesa.
  - Seção **"O que fazer agora"** renderizando os cards gerados pelo `advisor.ts`.
- [x] **3.3 Tabela de Transações (`src/app/(dashboard)/transacoes/page.tsx`):**
  - Tabela TanStack com busca, filtros por conta, categoria, tipo, recorrência e período, ocultando ou destacando transferências internas.
  - Exibição clara da coluna/badge `explanation` em cada linha.
  - Edição inline de categoria/explicação, modal de adição manual e botão **"Criar regra a partir desta transação"** (com validação Zod + `requireAuthorizedUser()`).
- [x] **3.4 Carteira de Investimentos (`src/app/(dashboard)/investimentos/page.tsx`):**
  - Abas: **Visão Geral | Renda Fixa | Ações & FIIs | Exterior | Cripto**.
  - Tabela de ativos com rentabilidade, peso atual vs. peso meta, cadastro/edição manual de ativos e painel de configuração dos percentuais de `AllocationTarget`.
- [x] **3.5 Regras & Orçamentos (`src/app/(dashboard)/regras/page.tsx`):**
  - Listagem, criação, edição e ativação/desativação de `ClassificationRule` (com opção de aplicar retroativamente).
  - Gestão de tetos mensais por categoria (`BudgetLimit`).
- [x] **Validação da Fase 3:** Navegar por todas as rotas no modo desktop e mobile verificando responsividade, gráficos e proteção das Server Actions.

---

## Fase 4: Conectores Reais, Automação Cron e Auditoria de Segurança
- [x] **4.1 Conector Meu Pluggy (`src/lib/integrations/pluggy.ts`):** Implementar sincronização de contas, cartões, transações (passando pelo `classifier.ts`) e investimentos BR usando `pluggy-sdk` com `upsert` por `externalId`.
- [x] **4.2 Conector de Mercado & Câmbio (`src/lib/integrations/market-data.ts`):** Integrar `brapi.dev` (B3), `yahoo-finance2` (EUA/fallback) e AwesomeAPI (`USD-BRL`) com cache em memória/banco para respeitar limites gratuitos.
- [x] **4.3 Conector Cripto (`src/lib/integrations/crypto.ts`):** Integrar leitura de saldos Spot/Earn da Binance (via assinatura HMAC SHA256 com chave *Read-Only*) e cotações via CoinGecko.
- [x] **4.4 Endpoint Cron & Webhook Seguros (`src/app/api/cron/sync/route.ts`, `src/app/api/webhook/shortcut/route.ts` e `.github/workflows/sync.yml`):**
  - Validar Bearer Tokens com `crypto.timingSafeEqual`, validar payloads do webhook com Zod e garantir que nenhum log exponha headers ou variáveis de ambiente.
  - Configurar workflow do GitHub Actions rodando a cada 6 horas usando exclusivamente `${{ secrets.CRON_SECRET }}` e `${{ secrets.APP_URL }}`.
- [x] **4.5 Documentação Final:** Criar `.env.example` comentado (sem valores reais) e `README.md` detalhando onde gerar cada chave gratuita (Supabase, Meu Pluggy, Brapi, Binance Read-Only) e como configurar os Secrets no GitHub/Vercel.
- [x] **4.6 Auditoria Final de Segurança & Build:** Executar `npm run build`, revisar `git status` e buscar padrões de segredos no código confirmando que `.env` não está rastreado, nenhum segredo está hardcoded e todas as Server Actions exigem sessão autorizada.

---

## v0.2 — Inteligência Artificial, Motores Quantitativos & Chat com a Carteira

> **Pré-requisito de dependências:** Instalar `ai`, `@ai-sdk/google`, `@ai-sdk/groq` e `@ai-sdk/openai` (usado para o fallback OpenRouter). Manter `AGENTS.md` rigorosamente: 100% da matemática em TypeScript, dados anonimizados via `sanitizer.ts`, RLS ativo em novas tabelas e `requireAuthorizedUser()` em rotas e Server Actions.

### Fase 5 (v0.2 — Etapa 1): Fundação de IA, Schema RLS & Indicadores Macro/On-Chain
- [x] **5.1 Dependências & Env:** Instalar Vercel AI SDK (`ai`, `@ai-sdk/google`, `@ai-sdk/groq`, `@ai-sdk/openai`) e documentar `GROQ_API_KEY` e `OPENROUTER_API_KEY` em `.env.example`.
- [x] **5.2 Prisma & RLS:** Adicionar `MonthlyInsight` e `MarketIndicatorCache` em `prisma/schema.prisma`, gerar migration SQL com `ENABLE ROW LEVEL SECURITY` + `REVOKE ALL FROM anon, authenticated` e aplicar no Supabase.
- [x] **5.3 Sanitizador de Privacidade (`src/lib/ai/sanitizer.ts`):** Implementar filtro obrigatório que remove CPF, conta/agência, chaves Pix, e-mail e nomes de pessoas físicas antes de qualquer envio a provedores externos de IA.
- [x] **5.4 Roteador Multi-Provedor (`src/lib/ai/provider.ts`):** Implementar cadeia de contingência em 3 níveis por tipo de tarefa (`gemini-4-hydrogen` / `gemini-3.8-flash` / `gemini-3.5-flash-lite` → Groq `openai/gpt-oss-120b` / `qwen/qwen3.8-27b` → OpenRouter `nvidia/nemotron-3-ultra-550b-a55b:free` → fallback puro TypeScript).
- [x] **5.5 Conector Macro & On-Chain (`src/lib/integrations/macro-onchain.ts`):**
  - BCB SGS: Selic Meta (`série 432`) e IPCA acumulado 12m (`série 433`).
  - Cripto: Múltiplo de Mayer (200d via Binance com fallback `yahoo-finance2`), Fear & Greed (`api.alternative.me/fng/`) e MVRV/NUPL (BGeometrics com fallback gracioso), todos persistidos com TTL de 24h em `MarketIndicatorCache`.
- [x] **Validação da Fase 5:** Validar `npx tsc --noEmit`, testar `sanitizer.ts` contra dados pessoais fictícios e testar `macro-onchain.ts` ao vivo.

### Fase 6 (v0.2 — Etapa 2): Motores Quantitativos, Classificador IA & CFO Pessoal
- [x] **6.1 Motor Quantitativo (`src/lib/engines/quant.ts` & `advisor.ts`):**
  - Volatilidade histórica (90–180d) e Índice de Sharpe da carteira via `yahoo-finance2`.
  - Scoring fundamentalista (Fórmula Mágica `EV/EBIT + ROIC` e Qualidade/Dividendos) tolerante a campos parciais na API gratuita.
  - Submódulo Cripto: Paridade de Volatilidade Inversa, bandas `±5%` com reserva em `USDC`, e cruzamento de Múltiplo de Mayer + MVRV + Fear & Greed.
- [x] **6.2 Classificador Inteligente em Lote (`src/lib/engines/classifier.ts`):** Adicionar fallback opcional por IA leve (`gemini-3.5-flash-lite` / `gemma-4-31b-it` com saída estruturada Zod) apenas para transações que ficaram em `"Outros"`/`"Transfer - PIX"` após as regras fixas.
- [x] **6.3 CFO Pessoal, Caçador de Vazamentos & Radar de Notícias (`src/lib/ai/insights.ts`):**
  - Geração e cache em `MonthlyInsight` do fechamento mensal (*O que foi bem*, *Pontos de atenção*, *Plano de ação*).
  - Auditoria semanal de gastos recorrentes (`isRecurring = true`, 90 dias) detectando aumentos silenciosos e duplicidades.
  - Radar de notícias filtrado exclusivamente pelos tickers em carteira.
- [x] **6.4 Integração ao Cron & Ações:** Atualizar `/api/cron/sync` (respeitando TTL de 24h em `MarketIndicatorCache` para evitar timeout na Vercel) e criar Server Actions protegidas para gerar/atualizar o diagnóstico sob demanda.
- [x] **Validação da Fase 6:** Executar `npx tsc --noEmit` e validar os cálculos quantitativos + fallback determinístico sem chaves de IA.

### Fase 7 (v0.2 — Etapa 3): Interface v0.2 & Chat com a Carteira
- [x] **7.1 Chat com a Carteira (`src/app/api/chat/route.ts` + painel lateral):**
  - Implementar endpoint com Vercel AI SDK + Tools de leitura protegidas por `requireAuthorizedUser()` (`getSpendingByCategory`, `getPortfolioAllocation`, `searchTransactions`, `getMacroAndCryptoIndicators`).
  - Adicionar drawer/painel lateral de Chat acessível pelo Dashboard.
- [x] **7.2 Cards de CFO & Vazamentos no Dashboard:** Exibir o diagnóstico `MonthlyInsight` (com botão *Gerar/Atualizar Análise*), alertas do Caçador de Vazamentos e resumo Macro (Selic + IPCA 12m).
- [x] **7.3 Painel Quantitativo em Investimentos & Análise Cripto:**
  - Em `/investimentos`: exibir Volatilidade/Sharpe, Scoring Fundamentalista e Radar de Notícias da carteira.
  - Em `/analise-cripto`: exibir Termômetro do Bitcoin (Múltiplo de Mayer + MVRV + Fear & Greed) e sinal de bandas `±5%` / `USDC`.
- [x] **7.4 Auditoria Final v0.2:** Rodar `npx tsc --noEmit`, `npm run build` e conferir `git status` garantindo zero segredos ou regressões.

## Fase 8 — Vault Wealth Redesign & Goal-Based Investing (v0.10.0 – v0.13.0)
- [x] **8.1 Fases 1–3 (`v0.10.0–v0.12.1`):** Identidade Vault Wealth, True Obsidian & Champagne Gold, PWA mobile navigation, Drawers na Carteira/Extrato, Raio-X em Fluxo e Configurações em 4 sub-abas.
- [x] **8.2 Metas & Projetos (`v0.13.0`):** Models `FinancialGoal` + `GoalAssetLink` com RLS, engine de Goal-Based Investing (Selic/CDI/IPCA/IR regressivo/Glide Path), rota `/metas`, simulador *E se?*, vinculação híbrida de ativos, barra mobile com 5 ícones (`Metas` na base e `Ajustes` no menu lateral + Home) e integração no Vault AI.

## Vault Wealth • revisão de 31/12/2026
- [x] Partida em 7cd06e0 (0.13.1), sem commits posteriores. Integração local em `vault-improvements`. Worktrees de sincronização, privacidade e análises isoladas.
- [ ] P0 • Núcleo e contenção (B1–B5). Migração aditiva preserva eventos e snapshots legados. Registrar separadamente liquidação, moeda, referência, decisões, execuções e revisões. Tornar opcionais apenas os campos de conversão de snapshots para admitir BRL sem inventar USD. Sem inferência retroativa de custo.
- [ ] P1 • Fechamento, explicações, proteção, operação e jornadas (A1–A5, A9–A15).
- [ ] P2 • Calendário, variação, conferência CSV/OFX, análises e comparação de metas (A6–A8).
- [x] B1/B5 • Contratos, competência UTC, liquidação e patrimônio. Testes offline de F01–03 e F07, janelas e ausência de histórico. No PostgreSQL 17 descartável, 6 migrações antigas + 06 preservaram saldo 1000 e valor 52, sem preencher câmbio ou liquidação. RLS verificada em 16 tabelas. Tipos globais aguardam consumidores das worktrees.
- [x] A1/A2/A11 • Início, Fluxo e tetos consultam liquidação e competência. Extrato paginado, filtros por URL e exportação da consulta completa. Validação visual e integração dos adaptadores pendentes.
- [x] Fechamento • Fluxo de caixa por conta com ajustes justificados, competência pessoal e versões imutáveis. PostgreSQL confirmou dois meses, repetição simultânea sem nova versão e correção tardia bloqueando o saldo divergente. Snapshot concorrente preservou uma linha e falta de câmbio bloqueou nova gravação.
- [x] Calendário, decomposição e importação • Testes de virada do mês, fatura paga, resíduo e CSV/OFX. Reenvio concorrente do CSV no PostgreSQL criou dois eventos distintos uma única vez e reteve o evento ambíguo. Instalação limpa das sete migrações sem diferença no Prisma.
- [x] A15 • Modelo vazio em `env.example` para preservar o .env.example local preenchido. Demonstração restrita a banco local separado, CI sem segredos. PostgreSQL também passou nos testes F04–F06/F10 e de alocação e aporte concorrentes das worktrees.
