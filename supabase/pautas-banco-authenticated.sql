-- MIDIAMIND — policies de pautas_banco para o papel authenticated.
-- Diagnostico (24/12/2026): as policies atuais de pautas_banco sao so para
-- o papel anon. Com a chave publishable (anon) o SELECT retorna as pautas;
-- com o JWT do usuario logado (authenticated) o SELECT retorna [] e o
-- PATCH atualiza 0 linhas, sem erro — o Banco aparecia zerado no painel.
-- Rodar no SQL Editor do Supabase. Depois disso, o codigo pode voltar a
-- usar so a sessao; o fallback anon continua inofensivo.
-- Passo seguinte recomendado (separado): remover as policies anon de
-- escrita e deixar anon apenas com SELECT/INSERT do botao Salvar no Radar,
-- ou migrar esse botao para a sessao e fechar anon por completo.

alter table public.pautas_banco enable row level security;

drop policy if exists "pautas_banco_select_authenticated" on public.pautas_banco;
create policy "pautas_banco_select_authenticated"
  on public.pautas_banco for select
  to authenticated
  using (true);

drop policy if exists "pautas_banco_insert_authenticated" on public.pautas_banco;
create policy "pautas_banco_insert_authenticated"
  on public.pautas_banco for insert
  to authenticated
  with check (true);

drop policy if exists "pautas_banco_update_authenticated" on public.pautas_banco;
create policy "pautas_banco_update_authenticated"
  on public.pautas_banco for update
  to authenticated
  using (true)
  with check (true);
