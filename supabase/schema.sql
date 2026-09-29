-- ============================================================================
-- Dashboard de Ads & Social Media — Schema: Indicador -> Meta -> Alerta
-- ============================================================================
-- Rode este arquivo inteiro no SQL Editor do Supabase (Dashboard > SQL Editor
-- > New query > cole tudo > Run). Projeto: pgqpdjtandledmrgmych.
-- ============================================================================

create extension if not exists "pgcrypto";

-- 1 linha = 1 meta cadastrada pra um cliente + KPI
create table if not exists metas (
  id          uuid primary key default gen_random_uuid(),
  cliente     text not null,           -- slug, igual ao contas.yaml (ex: "servitec")
  kpi_key     text not null,           -- cpl | cpa | roas | cpm | ctr | cpc | frequency | cost_per_msg | cost_per_install
  kpi_label   text not null,           -- rótulo pra exibir (ex: "Custo por mensagem")
  target      numeric not null,        -- valor-alvo do indicador
  scale_at    numeric not null default 0.8,  -- multiplicador pra disparar SCALE
  kill_at     numeric not null default 1.5,  -- multiplicador pra disparar KILL
  ativo       boolean not null default true,
  criado_em   timestamptz not null default now()
);

-- histórico de checagens/alertas — 1 linha por vez que o robô checou uma meta
create table if not exists alertas (
  id            uuid primary key default gen_random_uuid(),
  meta_id       uuid references metas(id) on delete cascade,
  cliente       text not null,
  kpi_key       text not null,
  valor_atual   numeric,
  spend         numeric,
  status        text not null,         -- SCALE | KILL | KEEP | SEM_DADO
  notificado    boolean not null default false,
  criado_em     timestamptz not null default now()
);

create index if not exists idx_alertas_meta_id on alertas(meta_id);
create index if not exists idx_alertas_criado_em on alertas(criado_em desc);
create index if not exists idx_metas_cliente on metas(cliente);

-- RLS ligado, sem policies públicas ainda — só a service_role (nossa Vercel
-- Function, via SUPABASE_SECRET_KEY) consegue ler/escrever por enquanto.
-- Quando formos construir o "Mapa de Clientes" público, adicionamos uma
-- policy de SELECT liberada pro anon key nessa altura, não antes.
alter table metas enable row level security;
alter table alertas enable row level security;

-- --------------------------------------------------------------------------
-- Nenhuma meta pré-cadastrada de propósito — o "target" é decisão de
-- negócio (combinar com o cliente), não algo pra eu chutar. Depois que
-- vocês definirem o número, cadastre assim:
--
-- insert into metas (cliente, kpi_key, kpi_label, target, scale_at, kill_at)
-- values ('servitec', 'cost_per_msg', 'Custo por mensagem', <VALOR_COMBINADO>, 0.8, 1.5);
