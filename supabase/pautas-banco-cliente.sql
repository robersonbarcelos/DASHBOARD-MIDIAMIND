-- Banco de pautas por cliente (13/12/2026)
-- Adiciona a coluna `cliente` em pautas_banco para o Radar | Banco dos demais
-- clientes (BNB Connect, Moto Fácil, CTG Sentinela, Mônaco/LaBelle, Servitec).
-- As fichas atuais são do Intus Hub e ganham o default 'intus-hub'.
-- Rodar no SQL Editor do Supabase (projeto MIDIAMIND). Idempotente.

alter table public.pautas_banco
  add column if not exists cliente text not null default 'intus-hub';

create index if not exists pautas_banco_cliente_idx
  on public.pautas_banco (cliente, criado_em desc);
