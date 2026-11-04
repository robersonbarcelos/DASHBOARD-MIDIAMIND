-- Forma de pagamento (pix, boleto, deposito, cripto...) em pagamentos_historico.
-- Rodar no SQL Editor do Supabase. Pode rodar mais de uma vez.
alter table pagamentos_historico add column if not exists forma_pagamento text;
notify pgrst, 'reload schema';
