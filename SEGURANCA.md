# Segurança — login e RLS (branch `seguranca/login-rls`)

## O que estava errado

- Quase todas as tabelas tinham policies públicas (`using (true)`): qualquer
  pessoa com a chave publicável — que está no HTML público do site — podia
  ler **e escrever** no banco.
- `itens_trabalho`, `perfil_cliente`, `pagamentos_historico` e
  `kpis_manuais` nem sequer tinham RLS ligado no repositório.
- Não existia login em lugar nenhum do sistema.
- A página pública de aprovação (`aprovar.html`) aceitava qualquer UUID de
  item, sem token nem autenticação.

## O que este PR faz

1. **Tela de login (`login.html`)** — Supabase Auth, e-mail + senha, no
   mesmo tema escuro do painel. Inclui mostrar/ocultar senha, estado de
   carregamento, "esqueci minha senha" (link por e-mail) e troca de senha
   após o link de recuperação.
2. **Guarda de autenticação (`auth-guard.js`)** — incluído em todas as
   páginas protegidas (`index.html`, `dashboard-cliente.html`,
   `dashboard-ads.html`, `metas.html`, `roadmap.html`). Sem sessão, o
   usuário é redirecionado para `/login.html` antes de qualquer dado
   carregar. O JWT do usuário passa a ser o `Authorization: Bearer` de
   todas as chamadas ao Supabase (antes era a chave publicável). Botão
   "Sair" no trilho lateral do painel e do painel do cliente.
3. **RLS restrito (`supabase/migracao-rls-login.sql`)** — remove as policies
   públicas e cria policies só para o papel `authenticated` (select/insert/
   update/delete) nas 13 tabelas. O `anon` fica sem acesso. A `service_role`
   passa por cima do RLS por desenho, então as Vercel Functions e a
   integração do Muse continuam funcionando.
4. **Aprovação com token (`api/aprovar.js` + `api/gerar-link-aprovacao.js`
   + `aprovar.html`)** — o link de aprovação passa a ser assinado
   (HMAC-SHA256, 7 dias de validade). O botão "copiar link de aprovação"
   do calendário agora pede o link assinado ao servidor. A página de
   aprovação carrega o item via `/api/aprovar` (servidor), não mais direto
   do banco pelo navegador.
5. **Relatório público (`relatorio.html`)** — sem mudança: já passava pelo
   servidor (`/api/relatorio`) e continua público por desenho.

## Passo a passo para colocar no ar (ordem importa)

1. **Revisar e fazer merge deste PR.** Aguardar o deploy do Vercel.
2. **Criar o usuário administrador no Supabase:**
   Dashboard do Supabase > Authentication > Users > Add user >
   e-mail `roberson.barcelos@gmail.com`, senha forte, marque
   "Auto Confirm User" (ou confirme pelo e-mail). É o único login inicial;
   novos usuários só devem ser criados por você, pelo mesmo caminho.
   Alternativa via API: com a `service_role` (nunca no navegador),
   `POST https://pgqpdjtandledmrgmych.supabase.co/auth/v1/admin/users`
   com `{ "email": "roberson.barcelos@gmail.com", "password": "<senha>",
   "email_confirm": true }`.
3. **Testar o login** em `https://dashboard-midiamind.vercel.app/login.html`
   e navegar pelo painel. Se algo falhar aqui, NÃO siga para o passo 4.
4. **Configurar `APPROVAL_SECRET` no Vercel:**
   Vercel > projeto > Settings > Environment Variables > Add:
   nome `APPROVAL_SECRET`, valor gerado com
   `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
   Marque Production (e Preview, se quiser testar em preview). Faça
   redeploy depois de salvar. Sem este segredo, a aprovação continua no
   modo legado (links só com `?id=` funcionam) — veja abaixo.
5. **Aplicar a migração RLS no Supabase:**
   Dashboard do Supabase > SQL Editor > New query > cole o conteúdo de
   `supabase/migracao-rls-login.sql` > Run. Confira o resultado da
   consulta de verificação no final do arquivo: só policies `auth ...`
   com `roles = {authenticated}`, nenhuma `public ...`.
6. **Testar de novo logado** (painel, painel do cliente, metas, calendário)
   e **testar um link de aprovação novo** (copiado do calendário) em
   aba anônima.

## Fallback da aprovação (modo legado)

Enquanto `APPROVAL_SECRET` não estiver configurado, `/api/aprovar`
continua aceitando os links antigos (só `?id=`), para não quebrar os links
já enviados aos clientes. A resposta traz `"modo": "legado"` e o servidor
registra um aviso no log. Assim que o segredo for configurado, o token
passa a ser obrigatório e os links sem token (ou expirados, 7 dias) são
rejeitados com 403. Gere novos links pelo calendário depois disso.

## Rollback

- **RLS:** rode o bloco `ROLLBACK` no final de
  `supabase/migracao-rls-login.sql` no SQL Editor. Ele restaura as policies
  públicas. É emergência: reabre o banco para escrita pública — corrija o
  login e reaplique a migração em seguida.
- **Código:** reverta o merge (GitHub > PR > Revert) e faça redeploy.
  Atenção: reverter o código sem reverter o RLS deixa o painel sem acesso
  (as páginas antigas usam a chave publicável, que não terá mais acesso).

## O que NÃO mudou (e fica para depois)

- **Storage (bucket `contratos`):** as policies do bucket não foram
  alteradas. O upload/leitura de contratos continua como antes — revise
  em Storage > Policies separadamente.
- **Chaves legadas do Supabase:** continuam em uso e aposentam no início
  de 2027. A migração para as chaves novas (`sb_publishable_` /
  `sb_secret_`) é outro trabalho e depende do Supabase aceitar a chave
  nova como Bearer no PostgREST.
- **`dashboard-ads.html`** é uma página estática sem chamadas ao banco;
  recebeu só a guarda de autenticação (sem botão "Sair" próprio — use o
  do painel principal).
- O login é único para a agência. Login por cliente (Fase 4 do roadmap)
  continua pendente.
