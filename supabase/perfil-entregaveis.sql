-- Entregáveis prometidos por cliente (aba Perfil > Entregáveis)
alter table perfil_cliente add column if not exists entregaveis jsonb not null default '[]';
