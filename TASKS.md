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

- [x] Base 0.13.1 em `7cd06e0`. O fetch final confirmou `origin/main` nesse commit. Integração em `vault-improvements`, com revisão independente e correções em `bda388c`, `9381538`, `9285624` e `9b7a1bb`.
- [x] P0 • Contenção, núcleo financeiro, conciliação, sincronização e autorização por finalidade.
- [x] P1 • Fechamento por conta, histórico, explicações, edição de tetos, aportes, privacidade, acesso, desempenho e entrega local.
- [x] P2 • Calendário, variação patrimonial, conferência CSV/OFX, comparação de prioridades e análises. Mantida a visualização antiga sem consumidor até comprovação de paridade.
- [x] Homologação isolada de acesso e recuperação em `fix/supabase-a5`, integrada em `vault-improvements` pelo commit `510297d`. Critérios locais da seção 17 verificados. Ativação de MFA em produção fora do escopo.

As correções abaixo foram verificadas no código e em ambiente sintético. Os testes com os serviços reais são separados.

| Achado | Estado | Mudança e evidência |
|---|---|---|
| B1 | Corrigido | `fix/financial-integrity` · `ea8af9b`, `0a24df7`. F01–03, F07. US$ 100 a 5 geram R$ 500 e 125% do teto. Liquidação de R$ 52 independe da cotação seguinte. |
| B2 | Corrigido | `fix/sync-reliability` · `4136082`, `a77c4dd`, `9381538`. F04–06. Eventos iguais com identidades distintas, reenvio concorrente, transferência, revisão do par tardio, ajustes manuais e reversão de regras. |
| B3 | Corrigido | `c4b0c3d`, `9381538`. F08 e F10. Inventário incompleto preserva posição, venda confirmada preserva vínculos. Concorrência e falha de uma fonte não sobrescrevem o snapshot válido. |
| B4 | Corrigido | `feat/privacy-security` · `084986f`. Política de IA por finalidade e destino, adesão desligada, referências temporárias, projeções e provedor de teste em verify-phase5. |
| B5 | Corrigido | `ea8af9b`, `c13b231`, `cea9ca1`. 91 registros com lacunas, histórico insuficiente com R$ 0 e R$ 1, passivos, custo desconhecido e risco sem base. F07 e F09. |
| A1 | Corrigido | Competência UTC unificada por lançamento, inclusive dia 25 e virada do ano. F03 e Extrato por competência. |
| A2 | Corrigido | Saldos observados separados dos lançamentos. Conta sem observação do Atalhos fica indisponível. `feat/monthly-closing` · `f2bc298`. Duas competências conciliadas. |
| A3 | Corrigido | `refactor/analytics` · `4165cf0`. Meta vencida, simulação com orçamento único, disputa de 70% e 45% e aportes concorrentes com reenvio. Soma final R$ 2,58. |
| A4 | Corrigido | Conteúdo financeiro ocultado no modo discreto, preferência do servidor, recarga e troca de rota no Chrome. |
| A5 | Corrigido | `e991ed6`, `510297d`. Cadastro e login anônimo bloqueados na instância de teste, erro uniforme, UUID exigido com MFA obrigatório. Ensaiados AAL2, perda dos fatores, ações e permissões pela API. Ver [procedimento](docs/seguranca-autenticacao.md). |
| A6 | Corrigido | Mesmo simulador de renda fixa em oito prazos de 180 a 1.095 dias, diferença de líquido inferior a um centavo. |
| A7 | Corrigido | Cobertura separada da qualidade. Duas séries opostas de pesos iguais produziram volatilidade zero e Sharpe indisponível. |
| A8 | Corrigido | Histórico isolado por consulta. Teste com BTC atrasado após troca para ETH e estados de preço indisponível. |
| A9 | Corrigido | CFO do mês anterior e recorrências conferem a versão da base. Reexecução independe do dia 1. Fechamento corrigido gerou v2 com divergência e preservou a v1. |
| A10 | Corrigido | Prévia por intervalo de até 2 mil, sem inferência quadrática de transferências. Medições separadas abaixo. |
| A11 | Corrigido | Extrato em páginas de 15 no banco, exportação de todos os filtrados, consultas limitadas por janela e campos, contagem e categorias na origem, carteira por aba. Renda fixa não solicita radares ou BTC. Parte das somas por competência permanece no servidor TypeScript para usar o mesmo contrato. |
| A12 | Corrigido | Histórico limitado no cliente e servidor. Contexto extenso passou no schema após redução. Reinício e retenção da pergunta em erro. |
| A13 | Corrigido | Schema dos alvos aceitou conjunto completo e rejeitou ausência, classe repetida, 99,99% e mais de duas casas decimais. |
| A14 | Corrigido | Conversão pura fora do classificador. CSV sintético reaberto pelo LibreOffice Calc com seis linhas e nenhuma célula de fórmula. |
| A15 | Corrigido | `chore/quality` · `bdca0ed`, `9285624`. Template vazio `env.example` preserva o arquivo local preexistente. Demonstração separada e CI sem segredos. Instalação limpa e build sem credenciais. |

### Evidência de integração

- [x] `feat/financial-planning` · `1f72b25`. Calendário de 30 dias com fatura estimada e simulação local. Variação de R$ 252 fechou com resíduo de R$ 2. Leitura CSV/OFX e reenvio concorrente de CSV preservaram identidades e ambiguidades.
- [x] PostgreSQL 17 descartável. Antes, seis migrações e registros fictícios com saldo de 1.000 e operação de 52. Após a sétima, valores preservados, origem LEGACY e câmbio e liquidação desconhecidos mantidos nulos. Instalação vazia sem divergência no Prisma. RLS em 16 tabelas e ausência de leitura pública direta. Cópia restaurada em outra instância com mesma assinatura de 3 contas, 26 lançamentos, 1 vínculo, 3 versões mensais, 1 ativo e 1 snapshot.
- [x] `npm ci`, `npx tsc --noEmit`, `npm run lint`, seis suítes de `npm run test:offline`, scripts PostgreSQL, build de produção sem credenciais, revisão do diff e verificação de arquivos sensíveis. Next lint e a configuração Prisma no package.json têm avisos de descontinuação.
- [x] Chrome com autenticação simulada, sem dados externos. 11 telas nos temas claro e escuro em 320×640, 390×844 e 1280×800. Revalidados seletor de moeda, Enter, Escape, retorno do foco, paginação e modo discreto. Sem sessão, página redirecionada ao login e chat recusado com 401.
- [x] Para 2, 4 e 8 mil itens, medianas de nove passagens da classificação em memória de 0,88 / 1,53 / 3,07 ms. Leituras PostgreSQL via Prisma por janelas de 2 mil, primeira passagem de 27,93 / 46,55 / 88,32 ms e medianas das nove seguintes de 22,78 / 44,58 / 87,43 ms. São ensaios locais separados, sem simular cache frio de terceiros.
- [x] A5 no Supabase Auth 2.201.0, PostgREST 18.0 e PostgreSQL 17 locais, com encaminhamento HTTP em loopback e identidades fictícias. `scripts/verify-supabase.ts` aprovado. A consulta de controle confirmou os papéis. Leituras negadas nas 17 tabelas e escritas de teste negadas em Account, inclusive com AAL2. A oitava migração removeu concessões simuladas sobre os metadados do Prisma. Instalação do zero com 17/17 tabelas protegidas e sem divergência de schema.
- [x] Chrome e build de produção isolado. Cadastro de dois autenticadores TOTP simulados, recusa de código errado, UUID divergente e sessões expiradas ou revogadas. As ações de exportar e gravar recusaram solicitações sem sessão, de outra identidade e só com senha. Com AAL2, ambas funcionaram. Após perda dos dois fatores, a exigência de MFA bloqueou a senha isolada. O ensaio administrativo recuperou o acesso e comprovou novo login com fator substituto e MFA obrigatório.
- [x] Tipos, lint, seis suítes offline e build passaram após os ajustes do A5. Serviços de homologação encerrados. Não houve push, deploy, migração real ou alteração de configuração externa.
- Fora da homologação local ficaram o projeto hospedado, Pluggy, Binance, IA, cotações, medições de cache dessas fontes e GitHub Actions remoto.

## Fontes em produção

- [x] A sincronização de homologação em produção renovou as cotações das 13 posições. O câmbio e a leitura do inventário Binance falharam nessa execução.
- [x] Implementar PTAX de venda como fonte alternativa de USD/BRL e preservar a observação cambial quando o snapshot completo estiver pendente. Registrar códigos sanitizados de falha por etapa do inventário Binance. Tipos, lint e testes offline verificados.
- [x] Recuperar os 82 lançamentos legados pelo ID oficial do Pluggy com backup e transação única. O provedor marcou dois como provisórios. Registrar a PTAX de venda anterior para o lançamento legado em USD.
- [x] Validar a PTAX de venda em produção e identificar HTTP 451 nos três endpoints de inventário da Binance. Executar a sincronização em São Paulo (`gru1`). O deployment regional confirmou os dois endpoints do Simple Earn e isolou a falha restante no parser Spot.
- [x] Tratar símbolos históricos fora do formato esperado com saldo livre e bloqueado iguais a zero. Manter a recusa de inventário parcial quando houver um saldo positivo com símbolo inválido.
- [x] Reproduzir o bloqueio do patrimônio com câmbio válido e uma linha LDUSDT sem preço. Conferir saldos positivos da carteira, Spot e Simple Earn. Reconciliar somente com evidência independente e preservar divergências. Os três pares de custódia manual e Pluggy foram confirmados pelo titular como duplicados. O backup anterior à migração confirma cinco custos manuais e respectivas moedas.
- [x] Mostrar o patrimônio parcial identificado quando só parte dos ativos tem cotação e as contas estão completas. Manter o bloqueio de snapshots parciais. Conferir posições na moeda de origem sem câmbio e a precisão de oito casas. Tipos, lint, seis suítes offline, build isolado e inspeção no Chrome com dados sintéticos em 390 e 1280 px aprovados.
- [x] Colocar o patrimônio líquido no topo, exibir a série bruta legada em gráfico e lista próprios e recolher o status da sincronização no fim da página. Validar a ordem, os 21 pontos de teste e o modo discreto.
- [x] Reconsultar provisórios do Pluggy pelos IDs originais de cada conta. Validar paginação, recusar respostas fora dos IDs solicitados e confirmar somente registros existentes com status definitivo. Tipos, lint, suítes offline, PostgreSQL descartável e build isolado verificados.
- [x] Reconciliar o custo de aquisição com movimentações de compra, resgate, imposto e reembolso dos provedores. Exibir custo em USDT com cotação própria e distinguir ativos recebidos sem compra. Preservar avaliação indisponível onde faltar evidência.
