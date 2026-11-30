-- Condição de pagamento personalizada na cotação (ex.: 70% no pedido + 30% na entrega).
-- As parcelas ficam como texto JSON no campo q-parcelas; o preço é calculado pelo motor/Edge.
begin;
create or replace function public.pricing_quote_payload(p_payload jsonb)
returns jsonb language sql immutable set search_path = public as $$
  select public.pricing_project_json(p_payload, $schema${"fields": {"q-codigo": "string", "q-validade": "string", "q-cliente": "string", "q-contato": "string", "q-email": "string", "q-cidade": "string", "q-projeto": "string", "q-visao": "string", "q-p1": "string", "q-p2": "string", "q-p3": "string", "q-condicao": "string", "q-parcelas": "string", "q-cond": "string", "q-fmt": "string"}, "opts": [{"titulo": "string", "embarque": "string", "condicao": "string", "versao": {"$scalar": true}, "itens": [{"size": "string", "descricao": "string", "qty": "number", "artes": "number", "precoSemCBS": "number", "precoComCBS": "number"}]}]}$schema$::jsonb)
$$;
revoke all on function public.pricing_quote_payload(jsonb) from public, anon, authenticated;
commit;
