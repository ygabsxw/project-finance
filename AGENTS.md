# AGENTS.md — Regras de Engenharia, Segurança e Workspace

## 1. Regras Gerais de Código
- Use **TypeScript estrito** (`strict: true`) e valide toda entrada externa (APIs, webhooks, formulários e Server Actions) com **Zod**.
- Não instale bibliotecas externas fora do escopo definido em `ARCHITECTURE.md` sem perguntar antes.
- Atualize o arquivo `TASKS.md` marcando `[x]` a cada subtarefa concluída e valide `npx tsc --noEmit` ao final de cada fase.

## 2. Segurança Obrigatória no Git (Prevenção de Vazamentos)
- **Antes de qualquer commit ou criação de arquivo**, garanta que o `.gitignore` bloqueie: `.env`, `.env.*` (exceto `.env.example`), `*.pem`, `*.key`, `*.sqlite`, `*.sql`, `*.dump` e pastas locais de IDE/logs.
- **Zero segredos versionados:** Nunca escreva chaves de API, tokens, senhas, URLs de banco com senha, e-mails pessoais reais ou números de conta/CPF dentro do código, do `prisma/seed.ts`, do `README.md` ou dos workflows. Use sempre `process.env.*` e dados fictícios no seed.
- **GitHub Actions:** Em `.github/workflows/sync.yml`, referencie exclusivamente `${{ secrets.CRON_SECRET }}` e `${{ secrets.APP_URL }}` — nunca valores em texto plano.
- **Checklist pré-push:** Antes de sugerir ou executar `git push`, revise `git status` e `git diff --staged` para confirmar que nenhum arquivo `.env` ou credencial foi incluído.

## 3. Segurança Obrigatória da Aplicação (Site e APIs)
- **Isolamento de Variáveis (`NEXT_PUBLIC_`):** Nunca prefixe segredos com `NEXT_PUBLIC_`. Apenas `NEXT_PUBLIC_SUPABASE_URL` e `NEXT_PUBLIC_SUPABASE_ANON_KEY` podem ir para o cliente. Chaves como `PLUGGY_CLIENT_SECRET`, `BINANCE_API_KEY`, `BINANCE_API_SECRET`, `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET` e `WEBHOOK_SECRET` devem rodar estritamente no servidor.
- **Controle de Acesso Single-Tenant:**
  - Bloqueie novos cadastros no Supabase Auth.
  - Valide tanto no `middleware.ts` quanto dentro das **Server Actions** se o usuário está autenticado **e** se `session.user.email === process.env.ALLOWED_USER_EMAIL`.
  - Mantenha **Row Level Security (RLS)** ativado em todas as tabelas do PostgreSQL/Supabase para impedir leitura ou escrita anônima via API pública do Supabase.
- **Proteção de Endpoints Externos (`/api/cron/sync` e `/api/webhook/shortcut`):**
  - Exija `Authorization: Bearer <TOKEN>` validado com comparação em tempo constante (`crypto.timingSafeEqual`).
  - Rejeite payloads inválidos retornando HTTP `401` ou `400` sem expor stack traces internos.
- **Logs Sanitizados:** Nunca imprima `process.env`, headers `Authorization`, tokens ou chaves de API em `console.log` ou `console.error`.