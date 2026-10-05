-- Documentos de perfil por cliente (posicionamento, identidade, voz, linhas editoriais)
-- Alimentada por tools/sync-perfil-docs.js a partir de clients/<cliente>/ no Master Social Design System.
-- Rodar no SQL Editor do Supabase.

create table if not exists perfil_documentos (
  id uuid primary key default gen_random_uuid(),
  cliente text not null,
  arquivo text not null,
  titulo text not null,
  categoria text not null,
  ordem integer not null default 0,
  conteudo text not null,
  atualizado_em timestamptz not null default now(),
  unique (cliente, arquivo)
);

alter table perfil_documentos enable row level security;
create policy "public select perfil_documentos" on perfil_documentos for select using (true);
create policy "public insert perfil_documentos" on perfil_documentos for insert with check (true);
create policy "public update perfil_documentos" on perfil_documentos for update using (true);
