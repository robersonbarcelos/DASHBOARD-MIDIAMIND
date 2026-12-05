-- ============================================================================
-- Migração: login + RLS restrito (branch seguranca/login-rls)
-- ============================================================================
-- O QUE MUDA
--   Hoje quase todas as tabelas têm policies públicas ("public select/insert/
--   update ... using (true)"), ou seja: qualquer pessoa com a chave
--   publicável — que está no HTML público do site — pode ler E escrever no
--   banco. As tabelas itens_trabalho, perfil_cliente, pagamentos_historico e
--   kpis_manuais nem sequer têm RLS ligado no repositório, então o acesso
--   anônimo a elas hoje é irrestrito.
--
--   Esta migração troca tudo por policies só para o papel "authenticated"
--   (usuário logado via Supabase Auth na tela login.html). O papel "anon"
--   fica sem nenhuma policy — sem acesso. A service_role continua passando
--   por cima do RLS por desenho do Supabase, então as Vercel Functions
--   (sync-analytics, check-alerts, check-vencimentos, aprovar, relatorio)
--   e a integração do Muse continuam funcionando sem mudança.
--
-- ORDEM DE APLICAÇÃO — LEIA ANTES DE RODAR
--   1. Faça merge deste PR e aguarde o deploy do Vercel.
--   2. Crie o usuário administrador no Supabase (ver SEGURANCA.md):
--      Authentication > Add user > roberson.barcelos@gmail.com.
--   3. Confirme que o login funciona em dashboard-midiamind.vercel.app/login.html.
--   4. SÓ ENTÃO rode este arquivo no SQL Editor do Supabase
--      (Dashboard > SQL Editor > New query > cole tudo > Run).
--   Rodar este SQL antes do passo 3 tranca TODO MUNDO para fora do painel,
--   inclusive você — o único acesso que restaria seria pela service_role.
--
-- COMO APLICAR
--   Cole o arquivo inteiro no SQL Editor e clique em Run. O script é
--   idempotente: pode rodar mais de uma vez sem erro.
--
-- ROLLBACK (se algo der errado)
--   Rode o bloco "ROLLBACK" no final deste arquivo no SQL Editor. Ele
--   restaura as policies públicas antigas. Atenção: o rollback reabre o
--   banco para escrita pública — use só como emergência, corrija o login
--   e reaplique esta migração em seguida.
--
-- NÃO COBERTO POR ESTA MIGRAÇÃO
--   - Storage (bucket "contratos"): as policies do bucket não foram
--     alteradas aqui. Revise em Storage > Policies separadamente.
--   - A página pública de aprovação (aprovar.html) e o relatório público
--     (/r/:cliente) continuam públicos por desenho, mas agora passam pelo
--     servidor: aprovar.html lê o item via /api/aprovar (com token HMAC de
--     7 dias) e relatorio.html via /api/relatorio — nenhuma das duas lê o
--     banco direto com a chave publicável.
-- ============================================================================

-- Tabelas cobertas: clientes, itens_trabalho, perfil_cliente,
-- pagamentos_historico, rotinas, plano_excecoes, metas, alertas,
-- analytics_ig_snapshot, analytics_posts, analytics_ads_summary,
-- perfil_documentos, kpis_manuais.

-- ---------------------------------------------------------------------------
-- 1) Liga o RLS em todas as tabelas (nada muda para a service_role).
-- ---------------------------------------------------------------------------
alter table if exists clientes enable row level security;
alter table if exists itens_trabalho enable row level security;
alter table if exists perfil_cliente enable row level security;
alter table if exists pagamentos_historico enable row level security;
alter table if exists rotinas enable row level security;
alter table if exists plano_excecoes enable row level security;
alter table if exists metas enable row level security;
alter table if exists alertas enable row level security;
alter table if exists analytics_ig_snapshot enable row level security;
alter table if exists analytics_posts enable row level security;
alter table if exists analytics_ads_summary enable row level security;
alter table if exists perfil_documentos enable row level security;
alter table if exists kpis_manuais enable row level security;

-- ---------------------------------------------------------------------------
-- 2) Remove as policies públicas antigas (se existirem).
-- ---------------------------------------------------------------------------
drop policy if exists "public select clientes" on clientes;
drop policy if exists "public insert clientes" on clientes;
drop policy if exists "public update clientes" on clientes;
drop policy if exists "public select rotinas" on rotinas;
drop policy if exists "public insert rotinas" on rotinas;
drop policy if exists "public update rotinas" on rotinas;
drop policy if exists "public select plano_excecoes" on plano_excecoes;
drop policy if exists "public insert plano_excecoes" on plano_excecoes;
drop policy if exists "public update plano_excecoes" on plano_excecoes;
drop policy if exists "public select analytics_ig_snapshot" on analytics_ig_snapshot;
drop policy if exists "public insert analytics_ig_snapshot" on analytics_ig_snapshot;
drop policy if exists "public update analytics_ig_snapshot" on analytics_ig_snapshot;
drop policy if exists "public select analytics_posts" on analytics_posts;
drop policy if exists "public insert analytics_posts" on analytics_posts;
drop policy if exists "public update analytics_posts" on analytics_posts;
drop policy if exists "public select analytics_ads_summary" on analytics_ads_summary;
drop policy if exists "public insert analytics_ads_summary" on analytics_ads_summary;
drop policy if exists "public update analytics_ads_summary" on analytics_ads_summary;
drop policy if exists "public select perfil_documentos" on perfil_documentos;
drop policy if exists "public insert perfil_documentos" on perfil_documentos;
drop policy if exists "public update perfil_documentos" on perfil_documentos;

-- ---------------------------------------------------------------------------
-- 3) Policies novas: só usuário autenticado (login). Uma de cada operação
--    por tabela. O anon não tem policy em nenhuma tabela.
--    (O bloco DO ... EXECUTE existe para o script não falhar caso alguma
--    tabela ainda não exista no projeto.)
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
  op text;
begin
  foreach t in array array[
    'clientes', 'itens_trabalho', 'perfil_cliente', 'pagamentos_historico',
    'rotinas', 'plano_excecoes', 'metas', 'alertas',
    'analytics_ig_snapshot', 'analytics_posts', 'analytics_ads_summary',
    'perfil_documentos', 'kpis_manuais'
  ] loop
    if to_regclass('public.' || t) is null then
      raise notice 'Tabela % não existe — pulando.', t;
      continue;
    end if;
    foreach op in array array['select', 'insert', 'update', 'delete'] loop
      execute format(
        'drop policy if exists %I on %I',
        'auth ' || op || ' ' || t, t
      );
      execute format(
        'create policy %I on %I for %s to authenticated using (true) with check (true)',
        'auth ' || op || ' ' || t, t, op
      );
    end loop;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 4) Verificação — rode após o Run e confira o resultado.
--    Esperado: só policies "auth ..." com roles = {authenticated} e
--    nenhuma policy "public ..." restante. Se alguma policy pública
--    aparecer, o passo 2 não pegou aquela tabela: rode o DROP dela
--    manualmente.
-- ---------------------------------------------------------------------------
select schemaname, tablename, policyname, roles, cmd
from pg_policies
where schemaname = 'public'
order by tablename, policyname;

-- ============================================================================
-- ROLLBACK (emergência — reabre o banco para escrita pública)
-- Rode SOMENTE se o login quebrar e você precisar voltar atrás rápido.
-- Depois de corrigir o login, reaplique a migração acima.
-- ============================================================================
-- drop policy if exists "auth select clientes" on clientes;
-- drop policy if exists "auth insert clientes" on clientes;
-- drop policy if exists "auth update clientes" on clientes;
-- drop policy if exists "auth delete clientes" on clientes;
-- drop policy if exists "auth select itens_trabalho" on itens_trabalho;
-- drop policy if exists "auth insert itens_trabalho" on itens_trabalho;
-- drop policy if exists "auth update itens_trabalho" on itens_trabalho;
-- drop policy if exists "auth delete itens_trabalho" on itens_trabalho;
-- drop policy if exists "auth select perfil_cliente" on perfil_cliente;
-- drop policy if exists "auth insert perfil_cliente" on perfil_cliente;
-- drop policy if exists "auth update perfil_cliente" on perfil_cliente;
-- drop policy if exists "auth delete perfil_cliente" on perfil_cliente;
-- drop policy if exists "auth select pagamentos_historico" on pagamentos_historico;
-- drop policy if exists "auth insert pagamentos_historico" on pagamentos_historico;
-- drop policy if exists "auth update pagamentos_historico" on pagamentos_historico;
-- drop policy if exists "auth delete pagamentos_historico" on pagamentos_historico;
-- drop policy if exists "auth select rotinas" on rotinas;
-- drop policy if exists "auth insert rotinas" on rotinas;
-- drop policy if exists "auth update rotinas" on rotinas;
-- drop policy if exists "auth delete rotinas" on rotinas;
-- drop policy if exists "auth select plano_excecoes" on plano_excecoes;
-- drop policy if exists "auth insert plano_excecoes" on plano_excecoes;
-- drop policy if exists "auth update plano_excecoes" on plano_excecoes;
-- drop policy if exists "auth delete plano_excecoes" on plano_excecoes;
-- create policy "public select clientes" on clientes for select using (true);
-- create policy "public insert clientes" on clientes for insert with check (true);
-- create policy "public update clientes" on clientes for update using (true);
-- create policy "public select rotinas" on rotinas for select using (true);
-- create policy "public insert rotinas" on rotinas for insert with check (true);
-- create policy "public update rotinas" on rotinas for update using (true);
-- create policy "public select plano_excecoes" on plano_excecoes for select using (true);
-- create policy "public insert plano_excecoes" on plano_excecoes for insert with check (true);
-- create policy "public update plano_excecoes" on plano_excecoes for update using (true);
-- create policy "public select analytics_ig_snapshot" on analytics_ig_snapshot for select using (true);
-- create policy "public insert analytics_ig_snapshot" on analytics_ig_snapshot for insert with check (true);
-- create policy "public update analytics_ig_snapshot" on analytics_ig_snapshot for update using (true);
-- create policy "public select analytics_posts" on analytics_posts for select using (true);
-- create policy "public insert analytics_posts" on analytics_posts for insert with check (true);
-- create policy "public update analytics_posts" on analytics_posts for update using (true);
-- create policy "public select analytics_ads_summary" on analytics_ads_summary for select using (true);
-- create policy "public insert analytics_ads_summary" on analytics_ads_summary for insert with check (true);
-- create policy "public update analytics_ads_summary" on analytics_ads_summary for update using (true);
-- create policy "public select perfil_documentos" on perfil_documentos for select using (true);
-- create policy "public insert perfil_documentos" on perfil_documentos for insert with check (true);
-- create policy "public update perfil_documentos" on perfil_documentos for update using (true);
