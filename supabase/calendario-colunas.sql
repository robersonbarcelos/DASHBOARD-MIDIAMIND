-- Colunas novas em itens_trabalho para o calendário editorial compartilhado (calendario.js).
-- Só adiciona colunas e um índice; não altera permissões. Rodar no SQL Editor do Supabase.

alter table itens_trabalho
  add column if not exists linha text,
  add column if not exists objetivo text,
  add column if not exists pontos jsonb not null default '[]',
  add column if not exists nota text,
  add column if not exists link_ref text,
  add column if not exists link_original text,
  add column if not exists texto_base text,
  add column if not exists imagens jsonb not null default '[]',
  add column if not exists origem_id text;

create unique index if not exists itens_trabalho_origem_idx on itens_trabalho (cliente, origem_id);
