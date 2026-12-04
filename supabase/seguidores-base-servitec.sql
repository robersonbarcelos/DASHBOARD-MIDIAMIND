-- Ponto de partida de seguidores da Servitec (23/07/2026 = 683), para os relatórios "desde julho".
-- Rodar uma vez no SQL Editor do Supabase. Não duplica se já existir.
insert into analytics_ig_snapshot (cliente, data, seguidores)
select 'servitec', date '2026-07-23', 683
where not exists (
  select 1 from analytics_ig_snapshot where cliente = 'servitec' and data = date '2026-07-23'
);
