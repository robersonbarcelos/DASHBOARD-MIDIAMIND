-- Calendário v2: colunas novas em itens_trabalho, rotinas (tarefas recorrentes) e exceções do planejado.
-- Substitui calendario-colunas.sql (inclui tudo que havia lá). Pode rodar mais de uma vez.
-- Rodar no SQL Editor do Supabase.

-- 1) itens_trabalho: campos ricos do calendário editorial, área (categoria macro) e origem
alter table itens_trabalho
  add column if not exists linha text,
  add column if not exists objetivo text,
  add column if not exists pontos jsonb not null default '[]',
  add column if not exists nota text,
  add column if not exists link_ref text,
  add column if not exists link_original text,
  add column if not exists texto_base text,
  add column if not exists imagens jsonb not null default '[]',
  add column if not exists origem_id text,
  add column if not exists formato text,
  add column if not exists area text,
  add column if not exists roteiro text,
  add column if not exists pendencias jsonb not null default '[]';

create unique index if not exists itens_trabalho_origem_idx on itens_trabalho (cliente, origem_id);

-- 2) rotinas: o calendário gera sozinho os itens dos próximos 14 dias
create table if not exists rotinas (
  id uuid primary key default gen_random_uuid(),
  cliente text not null,
  area text not null,
  categoria text,
  titulo text not null,
  descricao text,
  responsavel text,
  frequencia text not null check (frequencia in ('diaria', 'semanal', 'mensal')),
  dias_semana integer[],
  dia_mes integer,
  inicio date,
  fim date,
  ativo boolean not null default true,
  criado_em timestamptz not null default now()
);
alter table rotinas enable row level security;
drop policy if exists "public select rotinas" on rotinas;
drop policy if exists "public insert rotinas" on rotinas;
drop policy if exists "public update rotinas" on rotinas;
create policy "public select rotinas" on rotinas for select using (true);
create policy "public insert rotinas" on rotinas for insert with check (true);
create policy "public update rotinas" on rotinas for update using (true);

-- 3) plano_excecoes: "pular este espaço" do planejado (semana ou mês sem aquele entregável)
create table if not exists plano_excecoes (
  id uuid primary key default gen_random_uuid(),
  cliente text not null,
  entregavel_id text not null,
  periodo text not null,
  criado_em timestamptz not null default now(),
  unique (cliente, entregavel_id, periodo)
);
alter table plano_excecoes enable row level security;
drop policy if exists "public select plano_excecoes" on plano_excecoes;
drop policy if exists "public insert plano_excecoes" on plano_excecoes;
drop policy if exists "public update plano_excecoes" on plano_excecoes;
create policy "public select plano_excecoes" on plano_excecoes for select using (true);
create policy "public insert plano_excecoes" on plano_excecoes for insert with check (true);
create policy "public update plano_excecoes" on plano_excecoes for update using (true);
