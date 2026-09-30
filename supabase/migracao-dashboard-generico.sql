-- ============================================================================
-- Migração: dashboard genérico por cliente (config-driven)
-- Rodar no SQL Editor do Supabase.
-- ============================================================================

-- Tabela de clientes — fonte única de config (substitui CLIENTES_COM_PAINEL
-- hardcoded no index.html e os arquivos dashboard-<cliente>.html duplicados)
create table if not exists clientes (
  slug text primary key,
  nome text not null,
  cor text not null default 'var(--blue)',
  conta_anuncio text,
  page_id text,
  instagram_id text,
  instagram_username text,
  ativo boolean not null default true,
  criado_em timestamptz not null default now()
);
alter table clientes enable row level security;
create policy "public select clientes" on clientes for select using (true);
create policy "public insert clientes" on clientes for insert with check (true);
create policy "public update clientes" on clientes for update using (true);

-- Snapshot diário de conta do Instagram (KPIs + gráfico de tendência)
create table if not exists analytics_ig_snapshot (
  id uuid primary key default gen_random_uuid(),
  cliente text not null,
  data date not null,
  seguidores integer,
  alcance_7d integer,
  views_24h integer,
  interacoes_7d integer,
  criado_em timestamptz not null default now(),
  unique (cliente, data)
);
alter table analytics_ig_snapshot enable row level security;
create policy "public select analytics_ig_snapshot" on analytics_ig_snapshot for select using (true);
create policy "public insert analytics_ig_snapshot" on analytics_ig_snapshot for insert with check (true);
create policy "public update analytics_ig_snapshot" on analytics_ig_snapshot for update using (true);

-- Posts recentes (Painel de Posts + Top 10)
create table if not exists analytics_posts (
  id uuid primary key default gen_random_uuid(),
  cliente text not null,
  post_id text not null,
  permalink text,
  caption text,
  tipo text,
  formato text,
  data_publicacao timestamptz,
  alcance integer,
  views integer,
  interacoes integer,
  seguidores_atribuidos integer,
  atualizado_em timestamptz not null default now(),
  unique (cliente, post_id)
);
alter table analytics_posts enable row level security;
create policy "public select analytics_posts" on analytics_posts for select using (true);
create policy "public insert analytics_posts" on analytics_posts for insert with check (true);
create policy "public update analytics_posts" on analytics_posts for update using (true);

-- Resumo diário de Meta Ads (aba Meta Ads)
create table if not exists analytics_ads_summary (
  id uuid primary key default gen_random_uuid(),
  cliente text not null,
  data date not null,
  spend numeric,
  impressions integer,
  clicks integer,
  reach integer,
  leads integer,
  messages integer,
  purchases integer,
  criado_em timestamptz not null default now(),
  unique (cliente, data)
);
alter table analytics_ads_summary enable row level security;
create policy "public select analytics_ads_summary" on analytics_ads_summary for select using (true);
create policy "public insert analytics_ads_summary" on analytics_ads_summary for insert with check (true);
create policy "public update analytics_ads_summary" on analytics_ads_summary for update using (true);

-- Seed dos clientes confirmados em 30/09/2026
insert into clientes (slug, nome, cor, conta_anuncio, page_id, instagram_id, instagram_username, ativo) values
  ('servitec', 'Servitec Locações', 'var(--orange)', 'act_430869703682396', '106407959046698', '17841459267854037', '@servitec_comercial', true),
  ('motofacil', 'Moto Fácil Sertãozinho', 'var(--blue)', 'act_941504555088725', '1113138375208358', null, '@motoo_facil', true),
  ('carol', 'Caroline Horvath Staggemeier', 'var(--purple)', 'act_983751842724818', '1535795359973851', null, null, true)
on conflict (slug) do nothing;
