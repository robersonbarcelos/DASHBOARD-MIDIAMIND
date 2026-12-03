-- Métricas separadas por post (curtidas, comentários, salvamentos, compartilhamentos).
-- Rodar uma vez no SQL Editor do Supabase. O sync funciona com ou sem estas colunas
-- (sem elas grava no formato antigo e avisa em "colunas_novas": false).
alter table analytics_posts add column if not exists curtidas integer;
alter table analytics_posts add column if not exists comentarios integer;
alter table analytics_posts add column if not exists salvamentos integer;
alter table analytics_posts add column if not exists compartilhamentos integer;
