# Acesso do titular e IA externa

## Configuração do projeto de autenticação

Use um projeto descartável e um titular fictício para ensaiar o acesso. No Supabase Auth, desative **Allow new users to sign up** e **Allow anonymous sign-ins**. Cadastre o titular pelo painel administrativo. Defina no servidor `ALLOWED_USER_EMAIL` e o UUID da conta em `ALLOWED_USER_ID`. Uma mudança de e-mail exige atualizar a configuração da instância após verificação administrativa. [Configuração do Supabase Auth](https://supabase.com/docs/guides/auth/general-configuration)

A aplicação exige sessão válida e o e-mail autorizado nas páginas, rotas privadas e ações. Se configurado, o UUID também é obrigatório. Verifique as políticas RLS com os papéis `anon` e `authenticated` no projeto descartável. O processo do aplicativo usa sua conexão Prisma separada da API pública.

## Segundo fator e recuperação

1. Verifique o acesso do titular ao painel administrativo e ao ambiente de configuração. Proteja a conta administrativa com segundo fator separado e guarde o procedimento de recuperação desse ambiente.
2. Em ambiente descartável, mantenha `AUTH_REQUIRE_MFA` desligado. Com o UUID configurado e autenticação TOTP disponível no Supabase, defina `AUTH_ALLOW_MFA_SETUP=1`. Abra **Segurança e IA**, prepare e confirme um autenticador. Em seguida, repita com outro dispositivo ou guarde a chave TOTP em armazenamento offline protegido. [MFA por aplicativo autenticador](https://supabase.com/docs/guides/auth/auth-mfa/totp)
3. Teste o login em sessão nova com cada dispositivo, um código incorreto, uma sessão expirada, um titular não autorizado e acesso direto a páginas, APIs e ações com apenas senha. Terminado o preparo dos fatores, retire `AUTH_ALLOW_MFA_SETUP`. Só configure `AUTH_REQUIRE_MFA=1` após comprovar o segundo fator e a recuperação.
4. Ensaie a perda do dispositivo principal entrando com o fator de reserva. Para a perda de todos os fatores, use o controle administrativo já verificado do projeto para validar a identidade do titular, revogar as sessões e remover os fatores perdidos. Desative temporariamente a exigência na instância isolada, recupere o acesso, cadastre novos fatores e repita o teste antes de reativar a exigência. O aplicativo não contém uma credencial administrativa nem uma rota que dispense o fator. [Gerenciamento administrativo de fatores](https://supabase.com/docs/reference/javascript/auth-admin-mfa-deletefactor)

O cadastro e a verificação ficam a cargo do Supabase Auth. Nenhuma configuração real de autenticação é alterada pela aplicação automaticamente.

## Autorização de IA externa

Os valores de `AI_ALLOWED_*` são listas separadas por vírgulas. Os identificadores aceitos são `google`, `groq` e `openrouter`, sujeitos às rotas disponíveis para a finalidade. Um campo vazio desabilita envios. Cada destino habilitado também precisa da sua chave no servidor. OpenRouter roteia a solicitação ao modelo escolhido pelo serviço conforme a política e as condições da conta.

| Variável | Dados utilizados no envio |
|---|---|
| `AI_ALLOWED_CHAT` | Texto e contexto recente da conversa. As ferramentas retornam totais, percentuais, rótulos padronizados e indicadores públicos para o provedor escolhido. |
| `AI_ALLOWED_CFO_REPORT` | Totais mensais de receita e despesa, contagens e categorias padronizadas. |
| `AI_ALLOWED_BATCH_CLASSIFY` | Referências temporárias do lote e pistas fixas para classificação. |
| `AI_ALLOWED_LEAK_AUDIT` | Tipos de achado e estimativas de impacto financeiro. |
| `AI_ALLOWED_NEWS_SENTIMENT` | Manchetes públicas selecionadas e referências temporárias. Envie somente se concordar com a possível associação das notícias ao contexto da carteira. |
| `AI_ALLOWED_PORTFOLIO_ALLOCATION` | Perfil de risco, percentuais por classe e indicadores públicos de mercado. |

Retire a finalidade ou o provedor do ambiente para revogar envios futuros. No modo discreto, as páginas financeiras e o chat ficam ocultos na interface. A sessão autenticada permanece ativa.
