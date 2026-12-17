# DESIGN_SYSTEM.md — Vault Wealth (Guia Oficial de Design & UX)

> **Regra Inegociável (Preservação de Backend e APIs):**  
> Este redesign é **estritamente visual, estrutural (UI/UX) e de navegação**.  
> **NÃO alterar** rotas de API (`/api/*`), Server Actions (`src/actions/*`), motores de cálculo (`src/lib/engines/*`), integrações (`src/lib/integrations/*`), schema do banco (`prisma/schema.prisma`) ou regras de segurança descritas em `AGENTS.md`.

---

## 1. Identidade Visual & Marca

- **Nome da Aplicação (Web):** `Vault Wealth` *(subtítulo: `Private Wealth`)*
- **Nome Curto (PWA / Ícone iPhone):** `Vault`
- **Conceito Estético:** *Private Banking / Luxury Minimalism* inspirado em **Finary**, **Kubera**, **Copilot Money**, **Mercury** e **Linear**.
- **Logo Oficial (SVG):** Monograma geométrico fino em **"V"** (traço `1.5px–1.75px` com linhas de precisão estilo relojoaria/cofre) em **Champagne Gold (`#D8B66B`)** sobre fundo **True Obsidian (`#070708`)**, aplicado em:
  - Sidebar desktop (`Vault Wealth`)
  - Favicon e ícones PWA (`public/icons/icon-192.svg`, `public/icons/icon-512.svg`)
  - `public/manifest.json` (`name: "Vault Wealth"`, `short_name: "Vault"`)

---

## 2. Tokens de Cor, Superfícies & Tipografia

### Paleta Dark-First (True Obsidian & Champagne Gold)
| Token / Camada | Hex / Valor | Uso |
| :--- | :--- | :--- |
| **Canvas (Fundo Base)** | `#070708` | Fundo geral da aplicação (Obsidian neutro profundo, sem tom azulado). |
| **Surface 1 (Cards)** | `#101012` | Cards principais, sidebar e containers. |
| **Surface 2 (Elevado / Hover)** | `#19191C` | Hover de linhas, *segmented controls* e drawers. |
| **Hairline Border** | `rgba(255, 255, 255, 0.08)` | Bordas finas de `1px` substituindo sombras pesadas. |
| **Brand Accent (Ouro Champanhe)** | `#D8B66B` *(Dark)* / `#9A7B3A` *(Light)* | Logo, destaque do card Hero, abas ativas, barras de progresso e **Vault AI**. |
| **Botão Primário (CTA)** | `#F5F4F0` texto `#070708` *(Dark)* / `#111113` texto `#FFF` *(Light)* | Máximo 1 botão primário por seção (estética *quiet luxury* estilo Linear/Apple). |
| **Positivo / Ganho / Receita** | `#34D399` | Esmeralda suave apenas para retornos positivos e entradas. |
| **Negativo / Gasto / Queda** | `#FB7185` | Coral/terracota suave apenas para despesas e quedas. |
| **Neutro / Atenção** | `#F59E0B` | Alertas discretos e pendências (*Especificar*). |

*(O Light Mode continua suportado como alternativa limpa usando off-white `#FAFAFA` + `#FFFFFF` nos cards + acento dourado/grafite.)*

### Tipografia, Números & Micro-Interações
- **Fonte:** `Inter` / `Plus Jakarta Sans` com *tracking* fechado (`-0.02em`) em títulos e valores Hero.
- **Alinhamento Numérico:** classe `tabular-nums` **obrigatória** em todos os saldos, cotações, percentuais e tabelas.
- **Modo Privacidade (`R$ •••••`):** controle global no `CurrencyProvider` (botão de olho no header) mascarando instantaneamente todos os valores sem tocar em APIs.
- **Transições Contidas:** `150ms–200ms` apenas em hover, troca de abas e abertura de Drawer (precisão e velocidade, sem animações lentas).
- **Regra Safari iOS:** todos os `<Input>` devem usar `text-base sm:text-sm` para evitar zoom automático ao tocar no campo no iPhone.

---

## 3. Arquitetura Separada: Web (Desktop) vs. Mobile (iPhone PWA)

### A. Experiência Web (`lg+` / Desktop)
1. **Sidebar Fixa Esquerda (`240px`):**
   - Topo: Monograma **Vault** + `Vault Wealth / Private Wealth`.
   - Navegação principal (6 rotas): **Início**, **Fluxo & Orçamento**, **Extrato**, **Carteira**, **Metas & Projetos**, **Configurações**.
   - Rodapé discreto: e-mail, dólar de referência, último sync, versão (`package.json`) e botão Sair.
2. **Header Superior:** título contextual ou barra discreta com seletor `BRL / USD`, tema, `+ Lançamento`, `Sincronizar` e botão do **Vault AI** (painel lateral direito).
3. **Bento Grid & Tabelas Limpas:**
   - Cards com `gap-5` e bastante respiro interno.
   - Tabelas minimalistas (sem excesso de badges/botões por linha); **clicar em uma linha abre um Side Sheet (Drawer lateral)** com edição, criação de regra e detalhes.
4. **Gráficos:** área com degradê suave, linhas finas (`1.5px–2px`), grade quase invisível (`opacity: 0.08`) e tooltip fosco elegante.

### B. Experiência Mobile (`< lg` / iPhone PWA)
1. **Viewport & Barra de Status iOS:**
   - Manter `statusBarStyle: "black"` sem `viewportFit: "cover"` no `layout.tsx`, garantindo barra superior sólida sem blur do sistema por cima do conteúdo.
   - `overscroll-behavior-y: none` e `-webkit-tap-highlight-color: transparent`.
2. **Header Mobile Enxuto (App Bancário):**
   - Esquerda: Menu + monograma `Vault` + título curto da página.
   - Direita: **Modo Privacidade (olho)**, `BRL/USD`, `+` (Lançar) e ícone **Vault AI** *(no topo, sem botão flutuante por cima dos cards)*.
   - **Sincronização rápida & Ajustes no mobile:** faixa sutil no topo da Home (`Atualizado: ... • Ajustes • Sincronizar`) para 1 toque rápido sem poluir o header.
   - Ações secundárias (Configurações, Tema, Sair) no menu lateral (hambúrguer) + atalho `Ajustes` na Home.
3. **Bottom Tab Bar Nativa:**
   - 5 itens fixos na base (`Início`, `Fluxo`, `Extrato`, `Carteira`, `Metas`) com `pb-[max(1.375rem,env(safe-area-inset-bottom))]` e feedback tátil (`active:scale-95`). `/regras` (Configurações) fica no menu lateral e no atalho `Ajustes` da Home.
4. **Listas Nativas + Bottom Sheets (Zero Scroll Horizontal):**
   - **Nunca** renderizar `<Table>` larga no mobile (`hidden md:block` para tabela; `md:hidden` para lista nativa).
   - Listas mobile mostram no máximo **2 linhas por item** (Esquerda: Título + Subtítulo; Direita: Valor + Categoria/Variação).
   - **Toque no item:** abre um **Bottom Sheet / Modal** com explicação completa e botões de ação (*Especificar*, *Editar*, *Criar Regra*, *Excluir*).
5. **Controles Segmentados & Gráficos Mobile:**
   - Menos gráficos empilhados ao mesmo tempo: priorizar 1 gráfico principal por card + troca por abas/pílulas quando houver múltiplas visões.
   - Menus com 4 opções (ex.: abas de Investimentos e filtro de Titularidade) usam grade `grid-cols-2` limpa no mobile para nada cortar nem sobrepor.

---

## 4. Mapeamento das 5 Telas

1. **`/` — Início (Executive Summary)**
   - **Hero:** Patrimônio Consolidado + Gráfico de Evolução (`7D | 30D | 90D | Tudo`).
   - **Resumo do Mês:** 3 blocos limpos (*Entrou · Saiu · Sobrou*) + Alocação por Classe.
   - **Contas & Cartões:** lista limpa com `min-w-0` e `grid-cols-1` no mobile (sem corte à direita).
   - **Central CFO (IA):** resumo executivo recolhível ao final da página.

2. **`/gastos` — Fluxo & Orçamento**
   - Filtros compactos de Período + **Titularidade** (`Tudo | Meu Dinheiro | Benefícios | Terceiros`) + **Remuneração (`Salário + Renda Extra` com regra dia 25+)**.
   - **Gráfico Principal:** Receita vs. Despesa Mensal.
   - **Análise Alternável (1 card com abas internas no mobile):** *Por Categoria | Fixos vs. Variáveis | Top Estabelecimentos*.
   - **Faturas de Cartão** e **Extrato do Recorte** (cards no mobile / tabela no desktop).

3. **`/transacoes` — Extrato**
   - Agrupamento visual por data (*Hoje*, *Ontem*, *DD/MM/YYYY*).
   - Busca + filtros recolhíveis no mobile.
   - Lista limpa de 2 linhas por lançamento; **clicar/tocar abre Drawer de Detalhes & Ações**.

4. **`/investimentos` — Carteira (4 Abas)**
   - Sub-abas em *segmented control*: **Visão Geral · Renda Fixa · Bolsa & FIIs · Cripto**.
   - Lista minimalista estilo Kubera/Finary + **Drawer ao clicar no ativo** (Preço Médio, Atual, Qtd, Peso, Editar/Excluir).
   - Ferramentas intactas por aba (Simulador de Aporte, Comparador Líquido + Tesouro Direto, Scoring Ações/ETFs + Notícias + Radar, Análise Cripto + Ciclo).

5. **`/metas` — Metas & Projetos (Goal-Based Investing `v0.13.0`)**
   - Painel de Viabilidade (Acumulado · Aporte Mensal vs. Sobra Real · Patrimônio Carimbado vs. Livre).
   - Cards por projeto (*Viagem*, *Carro*, *Imóvel com Entrada %*, *Reserva*, *USD*) com barra Champagne Gold + cálculo de juros compostos líquidos de IR e correção IPCA opcional.
   - Drawer de detalhes com recomendação pelo prazo (*Curto / Médio / Longo*), comparação LCI/LCA vs CDB, alerta de *Glide Path*, simulador interativo *"E se?"* e vinculação híbrida de ativos reais da Carteira.

6. **`/regras` — Configurações**
   - Renomeado para **Configurações** na interface, organizado em sub-abas:
     - *Contas & Titularidade* · *Orçamentos* · *Regras Automáticas* · *Integrações & Sistema* (Tema, Sync, Apple Pay, Exportar).

7. **`/login` — Acesso Privado**
   - Fundo True Obsidian (`#070708`) com brilho sutil, monograma **Vault Wealth** em Champagne Gold e card central minimalista.

---

## 5. Cronograma de Implementação (Branch `dev` → Preview → `main`)

- **Fase 1 (`v0.10.0` — Identidade, Tokens, Shell, Login & Início):**
  - Marca **Vault Wealth**, logo SVG + ícones iOS, paleta *Obsidian & Champagne Gold* (`globals.css`), Modo Privacidade (`CurrencyProvider`), novo `DashboardShell` (Sidebar + Header mobile com Vault AI no topo + faixa de Sync + Bottom Bar), `/login` e Home Executiva (`/`).
- **Fase 2 (`v0.11.0` — Extrato & Fluxo):**
  - Extrato (`/transacoes`) agrupado por dia + Drawer de detalhes/ações; Fluxo & Orçamento (`/gastos`) enxuto com gráficos alternáveis e mobile cards.
- **Fase 3 (`v1.0.0` — Carteira, Configurações & Lançamento Oficial):**
  - Carteira (`/investimentos`) minimalista com Drawer por ativo + Configurações (`/regras`) em abas organizadas + validação final Web e iPhone para lançamento da **v1.0.0** na `main`.
