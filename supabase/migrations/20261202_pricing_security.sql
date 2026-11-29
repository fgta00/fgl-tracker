-- Fechamento de segurança: projeção tipada NO BANCO, sem nova Edge Function.
-- Executar após as duas migrations anteriores; também cobre instalação já existente.
create or replace function public.pricing_project_json(p_value jsonb, p_schema jsonb)
returns jsonb language plpgsql immutable set search_path = public as $$
declare output jsonb; key text; sub jsonb; val jsonb;
begin
  if jsonb_typeof(p_schema) = 'object' and p_schema ? '$nullable' then
    if p_value = 'null'::jsonb then return p_value; end if;
    return public.pricing_project_json(p_value, p_schema->'$nullable');
  end if;
  if jsonb_typeof(p_schema) = 'object' and p_schema ? '$scalar' then
    if jsonb_typeof(p_value) not in ('string', 'number') then
      raise exception 'valor comercial inválido' using errcode = '22023';
    end if;
    return p_value;
  end if;
  if jsonb_typeof(p_schema) = 'string' then
    if jsonb_typeof(p_value) is distinct from (p_schema #>> '{}') then
      raise exception 'tipo comercial inválido' using errcode = '22023';
    end if;
    return p_value;
  end if;
  if jsonb_typeof(p_schema) = 'array' then
    if jsonb_typeof(p_value) is distinct from 'array' then
      raise exception 'lista comercial inválida' using errcode = '22023';
    end if;
    output := '[]'::jsonb;
    for val in select value from jsonb_array_elements(p_value) loop
      output := output || jsonb_build_array(public.pricing_project_json(val, p_schema->0));
    end loop;
    return output;
  end if;
  if jsonb_typeof(p_value) is distinct from 'object' then
    raise exception 'objeto comercial inválido' using errcode = '22023';
  end if;
  output := '{}'::jsonb;
  for key, sub in select * from jsonb_each(p_schema) loop
    if p_value ? key then
      output := output || jsonb_build_object(key, public.pricing_project_json(p_value->key, sub));
    end if;
  end loop;
  return output;
end $$;
revoke all on function public.pricing_project_json(jsonb,jsonb) from public, anon, authenticated;

create or replace function public.pricing_public_payload(p_payload jsonb)
returns jsonb language plpgsql immutable set search_path = public as $$
declare output jsonb; bands jsonb;
begin
  output := public.pricing_project_json(p_payload, $schema${"tabela": {"geradoEm": "string", "cambio": "number", "fatorCBS": "number", "aliqCBS": "number", "aliqIBS": "number", "tamanhos": [{"size": "string", "nome": "string", "medidas": "string", "unCaixa": "number", "specs": ["string"], "extras": [{"nome": "string", "brl": "number"}], "capacidade": {"20'": "number", "40'": "number", "40'HC": "number"}, "linhas": [{"qty": "number", "cols": [{"$nullable": {"artes": "number", "semCBS": "number", "comCBS": "number", "fobUSD": "number", "embarque": "string"}}]}]}]}, "catalogoPublico": {"produtos": [{"size": "string", "nome": "string", "medidas": "string", "unCaixa": "number", "caixaCm": ["number"], "specs": ["string"], "extras": [{"nome": "string", "brl": "number"}]}]}, "premissasPublicas": {"CapLCL": "number", "CapCtn20": "number", "CapCtn40dry": "number", "CapCtn40": "number", "ICMSvenda": "number", "AliqCBS": "number", "AliqIBS": "number"}}$schema$::jsonb);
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
  select public.pricing_project_json(p_payload, $schema${"fields": {"q-codigo": "string", "q-validade": "string", "q-cliente": "string", "q-contato": "string", "q-email": "string", "q-cidade": "string", "q-projeto": "string", "q-visao": "string", "q-p1": "string", "q-p2": "string", "q-p3": "string", "q-cond": "string", "q-fmt": "string"}, "opts": [{"titulo": "string", "embarque": "string", "versao": {"$scalar": true}, "itens": [{"size": "string", "descricao": "string", "qty": "number", "artes": "number", "precoSemCBS": "number", "precoComCBS": "number"}]}]}$schema$::jsonb)
$$;
revoke all on function public.pricing_quote_payload(jsonb) from public, anon, authenticated;

create or replace function public.pricing_publish(p_public jsonb, p_private jsonb)
returns table(versao bigint, published_at timestamptz)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare v bigint; t timestamptz;
begin
  if not public.pricing_is_fred() then raise exception 'sem permissão para publicar' using errcode = '42501'; end if;
  if p_public is null or p_private is null or jsonb_typeof(p_public) <> 'object' or jsonb_typeof(p_private) <> 'object'
     or not (p_public ? 'tabela') or not (p_private ? 'premissas') or not (p_private ? 'catalogo') then
    raise exception 'payload inválido' using errcode = '22023';
  end if;
  insert into public.pricing_published(payload, published_by) values (public.pricing_public_payload(p_public), auth.uid())
    returning pricing_published.versao, pricing_published.published_at into v, t;
  insert into public.pricing_published_private(versao, payload) values (v, p_private);
  return query select v, t;
end $$;
revoke all on function public.pricing_publish(jsonb, jsonb) from public, anon;
grant execute on function public.pricing_publish(jsonb, jsonb) to authenticated;


create or replace function public.pricing_save_quote(p_id uuid, p_revision integer, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare result_revision integer; result_time timestamptz; quote_title text;
begin
  if not public.pricing_is_member() then
    raise exception 'sem acesso às cotações' using errcode = '42501';
  end if;
  if p_id is null or p_revision is null or p_revision < 0 or p_payload is null
    or jsonb_typeof(p_payload) <> 'object'
    or jsonb_typeof(p_payload->'fields') is distinct from 'object'
    or jsonb_typeof(p_payload->'opts') is distinct from 'array'
    or octet_length(p_payload::text) > 524288 then
    raise exception 'cotação inválida' using errcode = '22023';
  end if;
  p_payload := public.pricing_quote_payload(p_payload);
  quote_title := left(concat_ws(' · ', nullif(p_payload->'fields'->>'q-codigo', ''),
    nullif(p_payload->'fields'->>'q-cliente', ''), nullif(p_payload->'fields'->>'q-projeto', '')), 240);
  if p_revision = 0 then
    insert into public.pricing_quotes(id, user_id, title, payload)
      values (p_id, auth.uid(), quote_title, p_payload)
      on conflict (id) do nothing
      returning revision, updated_at into result_revision, result_time;
  else
    update public.pricing_quotes set payload = p_payload, title = quote_title,
      revision = revision + 1, updated_at = clock_timestamp()
      where id = p_id and user_id = auth.uid() and revision = p_revision
      returning revision, updated_at into result_revision, result_time;
  end if;
  if result_revision is null then
    raise exception 'cotação alterada em outro dispositivo; recarregue' using errcode = '40001';
  end if;
  return jsonb_build_object('revision', result_revision, 'updated_at', result_time);
end $$;
revoke all on function public.pricing_save_quote(uuid, integer, jsonb) from public, anon;
grant execute on function public.pricing_save_quote(uuid, integer, jsonb) to authenticated;

-- Sanitiza registros anteriores; novas versões seguem imutáveis para usuários.
update public.pricing_published set payload = public.pricing_public_payload(payload);
update public.pricing_quotes set payload = public.pricing_quote_payload(payload);
