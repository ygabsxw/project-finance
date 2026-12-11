# SPEC.md — Personal Finance & Wealth Hub

## 1. Problema e Objetivo
Consolidar, em uma única interface web responsiva (PWA), todas as movimentações bancárias, faturas de cartão de crédito e posições de investimento (Renda Fixa, Ações BR, Exterior e Criptomoedas), operando sem custo mensal de infraestrutura ou APIs.

Além de exibir saldos e extratos, o sistema deve **explicar automaticamente a origem e natureza de cada movimentação** com base em regras e padrões recorrentes, organizar gastos em uma tabela filtrável e fornecer **recomendações práticas** sobre onde aportar e como ajustar o orçamento.

## 2. Público-Alvo e Modelo de Acesso
- **Usuário:** Uso estritamente pessoal (single-tenant privado).
- **Acesso:** Web desktop e mobile (instalável como PWA), protegido por autenticação restrita a um único e-mail autorizado (cadastro público desabilitado).

## 3. Escopo Fechado do MVP (5 Fluxos Principais)

### Fluxo 1: Autenticação Privada e Dashboard Consolidado
- Login autenticado via Supabase Auth bloqueado para usuários não autorizados.
- Exibição dos indicadores principais: Patrimônio Total Consolidado (com alternância entre **BRL** e **USD**), Saldo em Conta Corrente, Total Investido, Receitas do Mês, Despesas do Mês e Taxa de Poupança (%).
- **Termômetro da Reserva de Emergência:** Cálculo automático de quantos meses de despesas médias estão cobertos por ativos de liquidez diária.
- **Gráficos de Alocação e Evolução:**
  - Distribuição do capital por Classe de Ativo (Renda Fixa, Ações BR, Exterior, Cripto, Caixa), por Instituição e por Moeda (BRL vs. USD).
  - Evolução histórica do patrimônio líquido (baseada em snapshots diários) e comparativo mensal de Receitas vs. Despesas.

### Fluxo 2: Sincronização e Explicação Automática de Transações
- Importação periódica automática (a cada 6 horas) e botão de sincronização manual sob demanda.
- **Deduplicação de Fluxo:** Identificação automática de transferências entre contas próprias e pagamentos de fatura de cartão de crédito (`isInternalTransfer = true`), excluindo-os dos cálculos de receita/despesa real para evitar contagem dupla.
- **Motor de Regras e Explicação (`explanation`):** Classificação automática combinando instituição, palavras-chave, faixa de valor e janela de dias do mês.
  - *Caso de referência:* Entradas mensais entre R$ 1.550,00 e R$ 1.650,00 no Itaú são classificadas como `Salário` (`MONTHLY_FIXED`) e recebem automaticamente a explicação legível: *"Salário mensal recorrente identificado pelo padrão de valor e instituição (Itaú)"*.

### Fluxo 3: Tabela Completa de Gastos, Receitas e Orçamentos
- Tabela interativa com busca textual e filtros combinados (Conta/Banco, Tipo, Categoria, Recorrência e Período).
- Edição rápida inline de categoria, recorrência e texto explicativo (`explanation`).
- Ação **"Criar regra a partir desta transação"** para automatizar lançamentos futuros semelhantes.
- Cadastro de tetos de gastos mensais por categoria com barra de progresso visual.

### Fluxo 4: Carteira de Investimentos e Metas de Alocação
- Visualização consolidada e abas dedicadas: **Visão Geral | Renda Fixa | Ações & FIIs | Exterior | Cripto**.
- Atualização de preços de mercado e cotação USD/BRL via APIs gratuitas, exibindo quantidade, preço médio, preço atual, rentabilidade (R$ e %) e peso atual na carteira.
- Tela de definição de **Metas de Alocação** (percentuais-alvo por classe somando 100%).

### Fluxo 5: Central de Recomendações ("O que fazer agora")
- Motor determinístico que analisa a carteira e o fluxo de caixa atual e exibe cards acionáveis:
  - **Rebalanceamento:** Indica qual classe de ativo está mais abaixo da meta definida e sugere direcionar o próximo aporte para ela.
  - **Otimização de Caixa:** Alerta quando o saldo parado em conta corrente sem rendimento ultrapassa um limite configurável.
  - **Alertas de Orçamento:** Notifica quando uma categoria atinge 80% ou ultrapassa 100% do teto mensal.

## 4. Restrições Operacionais e Segurança
- **Custo Zero:** Toda a arquitetura deve operar dentro dos limites gratuitos (Free Tier) de hospedagem, banco de dados, agendador e APIs financeiras.
- **Dados Iniciais Seguros:** O `seed` deve usar exclusivamente valores e identificadores fictícios, permitindo testar o sistema antes da inserção das chaves reais no `.env` local.
- **Blindagem de Dados Financeiros:** Como o sistema centraliza saldos, extratos e investimentos reais, o acesso deve ser restrito a um único e-mail autorizado, com RLS ativo no banco, chaves de corretoras restritas a permissão de leitura (*Read-Only*) e proteção estrita contra vazamento de credenciais no repositório Git.

## 5. Escopo v0.2 — Inteligência Artificial & Motores Quantitativos (Free Tier)

Seguindo a regra central **TypeScript calcula, IA explica**: 100% dos cálculos financeiros, consultas ao banco e métricas quantitativas rodam em TypeScript determinístico; os modelos de IA recebem exclusivamente dados estruturados e anonimizados.

### Fluxo 6: Camada de IA & Privacidade (Finanças Pessoais)
- **Sanitizador Obrigatório (`sanitizer.ts`):** Remove CPF, números de conta/agência, chaves Pix, e-mail do titular e nomes de pessoas físicas antes de enviar qualquer payload a provedores externos de IA.
- **Fechamento Mensal ("CFO Pessoal" — `MonthlyInsight`):** Diagnóstico mensal automático (todo dia 1º ou sob demanda) salvo em banco com 3 blocos: *O que foi bem*, *Pontos de atenção* e *Plano de ação para o próximo mês*.
- **Classificador Inteligente de Fallback:** Classificação em lote (JSON + Zod) de transações desconhecidas que não casaram com nenhuma `ClassificationRule`, preenchendo `category` e `explanation` e permitindo transformar em regra com 1 clique.
- **Caçador de Vazamentos Silenciosos:** Auditoria semanal sobre gastos recorrentes (`isRecurring = true` nos últimos 90 dias) detectando aumentos silenciosos, assinaturas duplicadas e gastos pequenos de alto impacto anual.
- **Chat com a Sua Carteira (Tool Calling):** Painel lateral conectado a ferramentas de leitura (`getSpendingByCategory`, `getPortfolioAllocation`, `searchTransactions`, `getCryptoIndicators`) para responder perguntas com base em consultas reais ao PostgreSQL.

### Fluxo 7: Motor Quantitativo TradFi (Renda Fixa, Ações & FIIs)
- **Rebalanceamento Dinâmico por Aportes (Sem Vendas):** Aponta onde alocar o próximo aporte mensal para corrigir desvios de `AllocationTarget` sem gerar imposto por vendas.
- **Paridade de Risco e Volatilidade Histórica:** Cálculo de desvio-padrão (90–180 dias via `yahoo-finance2`) e Índice de Sharpe da carteira, alertando concentração excessiva de risco.
- **Filtros Fundamentalistas (Scoring Objetivo):** Ranking matemático (ex.: Fórmula Mágica `EV/EBIT + ROIC` e qualidade/dividendos `Dívida Líquida/EBITDA`, lucro consistente e DY) usando dados gratuitos de `brapi.dev` / `yahoo-finance2` (tolerante a campos parciais).
- **Contexto Macroeconômico Oficial (BCB SGS):** Integração às séries oficiais da Taxa Selic (432) e IPCA acumulado 12m (433) para contextualizar o juro real em Renda Fixa.
- **Radar de Notícias da Carteira:** Manchetes filtradas exclusivamente pelos tickers possuídos, com triagem por IA leve.

### Fluxo 8: Motor Quantitativo Cripto
- **Paridade de Volatilidade Inversa:** Pesos ajustados inversamente à volatilidade histórica de 30–90 dias (Binance com fallback `yahoo-finance2`).
- **Rebalanceamento por Bandas (`±5%`) com Reserva em Stablecoin (`USDC`):** Sinais de realização parcial para `USDC` quando o peso exceder `+5 p.p.` da meta e recompra em quedas.
- **Termômetro do Bitcoin:** **Múltiplo de Mayer** (Preço / MM 200d via Binance/Yahoo), **Indicadores On-Chain (MVRV / NUPL via BGeometrics)** com cache e fallback gracioso, e **Crypto Fear & Greed Index** (`api.alternative.me/fng/`).

## 6. Não Fazer Agora (Escopo v3+)
- **Multiusuário / SaaS:** Não implementar criação de contas públicas, múltiplos perfis ou compartilhamento familiar.
- **Transações Ativas:** Não implementar iniciação de Pix, pagamentos ou envio de ordens de compra/venda em corretoras (sistema estritamente de leitura).
- **Aplicativo Nativo:** Não criar projetos paralelos em Flutter ou Swift nesta etapa; utilizar apenas Next.js responsivo com suporte a PWA.
- **Leitura de Documentos / OCR:** Não implementar upload ou parsing de PDFs de notas de corretagem, faturas ou cupons fiscais.
- **Apuração Fiscal:** Não implementar cálculo automático de DARF, imposto de renda ou integração com sistemas da Receita Federal.
- **Mensageria Externa:** Não integrar bots de WhatsApp, Telegram ou envio de e-mails transacionais nesta etapa (alertas ficam centralizados no dashboard).