-- Margem por faixa e custo do capital: a tabela publicada informa a condição de pagamento usada
-- e a lista de condições (só nomes e parcelas). Cotações guardam a condição escolhida.
-- Margens, faixas, piso e taxa de capital ficam só em pricing_config / pricing_published_private.
begin;
create or replace function public.pricing_public_payload(p_payload jsonb)
returns jsonb language plpgsql immutable set search_path = public as $$
declare output jsonb; bands jsonb;
begin
  output := public.pricing_project_json(p_payload, $schema${"tabela": {"geradoEm": "string", "cambio": "number", "fatorCBS": "number", "aliqCBS": "number", "aliqIBS": "number", "condicao": "string", "condicoes": [{"nome": "string", "parcelas": [[{"$scalar": true}]]}], "tamanhos": [{"size": "string", "nome": "string", "medidas": "string", "unCaixa": "number", "specs": ["string"], "extras": [{"nome": "string", "brl": "number"}], "capacidade": {"20'": "number", "40'": "number", "40'HC": "number"}, "linhas": [{"qty": "number", "cols": [{"$nullable": {"artes": "number", "semCBS": "number", "comCBS": "number", "fobUSD": "number", "embarque": "string"}}]}]}]}, "catalogoPublico": {"produtos": [{"size": "string", "nome": "string", "medidas": "string", "unCaixa": "number", "caixaCm": ["number"], "specs": ["string"], "extras": [{"nome": "string", "brl": "number"}]}]}, "premissasPublicas": {"CapLCL": "number", "CapCtn20": "number", "CapCtn40dry": "number", "CapCtn40": "number", "ICMSvenda": "number", "AliqCBS": "number", "AliqIBS": "number"}}$schema$::jsonb);
  if jsonb_typeof(output->'tabela'->'tamanhos') is distinct from 'array'
    or jsonb_typeof(output->'catalogoPublico'->'produtos') is distinct from 'array'
    or jsonb_typeof(output->'premissasPublicas') is distinct from 'object' then
    raise exception 'publicação incompleta' using errcode = '22023';
  end if;
  -- Faixas derivadas somente das quantidades públicas; nunca copiamos o mapa arbitrário do cliente.
  select coalesce(jsonb_object_agg(s->>'size',
    (select coalesce(jsonb_agg(l->'qty'), '[]'::jsonb) from jsonb_array_elements(s->'linhas') l)), '{}'::jsonb)
    into bands from jsonb_array_elements(output->'tabela'->'tamanhos') s;
  return jsonb_set(output, '{catalogoPublico,faixas}', bands);
end $$;
revoke all on function public.pricing_public_payload(jsonb) from public, anon, authenticated;

create or replace function public.pricing_quote_payload(p_payload jsonb)
returns jsonb language sql immutable set search_path = public as $$
  select public.pricing_project_json(p_payload, $schema${"fields": {"q-codigo": "string", "q-validade": "string", "q-cliente": "string", "q-contato": "string", "q-email": "string", "q-cidade": "string", "q-projeto": "string", "q-visao": "string", "q-p1": "string", "q-p2": "string", "q-p3": "string", "q-condicao": "string", "q-cond": "string", "q-fmt": "string"}, "opts": [{"titulo": "string", "embarque": "string", "condicao": "string", "versao": {"$scalar": true}, "itens": [{"size": "string", "descricao": "string", "qty": "number", "artes": "number", "precoSemCBS": "number", "precoComCBS": "number"}]}]}$schema$::jsonb)
$$;
revoke all on function public.pricing_quote_payload(jsonb) from public, anon, authenticated;
commit;
