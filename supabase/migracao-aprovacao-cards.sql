-- ============================================================================
-- Migração: aprovação por card (branch aprovacao/cards-em-lote)
--
-- Rode no SQL Editor do Supabase ANTES de usar a nova página de aprovação.
-- Idempotente: pode rodar mais de uma vez sem erro.
--
-- O que faz: cria a coluna aprovacao_cards em itens_trabalho, onde ficam as
-- decisões do cliente card por card (aprovação em lote ou individual, com
-- comentário no card que precisa mudar).
-- ============================================================================

alter table itens_trabalho
  add column if not exists aprovacao_cards jsonb not null default '[]'::jsonb;

comment on column itens_trabalho.aprovacao_cards is
  'Avaliação do cliente por card (aprovação em lote ou por card). Array JSON de objetos {indice, rotulo, aprovado, comentario, atualizado_em}, onde indice é a posição do card na lista imagens do item (0 = primeiro card). Regra de status derivada na API: todos os cards da lista imagens aprovados E sem comentários => status "aprovado"; qualquer card com comentário ou não aprovado => status "ajustes".';

-- Verificação (rode e confira que a coluna existe):
-- select column_name, data_type, column_default
-- from information_schema.columns
-- where table_schema = 'public'
--   and table_name = 'itens_trabalho'
--   and column_name = 'aprovacao_cards';
