-- Cotações comerciais pessoais: acessíveis em qualquer computador após login.
-- Executar depois de 20261130_pricing_2027.sql. Não contém custos nem altera o motor.
create table if not exists public.pricing_quotes (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null default '',
  payload jsonb not null,
  revision integer not null default 1 check (revision > 0),
  updated_at timestamptz not null default now(),
  constraint pricing_quotes_payload check (
    jsonb_typeof(payload) = 'object'
    and jsonb_typeof(payload->'fields') = 'object'
    and jsonb_typeof(payload->'opts') = 'array'
    and octet_length(payload::text) <= 524288
  )
);
create index if not exists pricing_quotes_owner_date on public.pricing_quotes(user_id, updated_at desc);
alter table public.pricing_quotes enable row level security;
revoke all on public.pricing_quotes from anon, authenticated;
grant select on public.pricing_quotes to authenticated;
drop policy if exists pricing_quotes_owner_read on public.pricing_quotes;
create policy pricing_quotes_owner_read on public.pricing_quotes for select to authenticated
  using (user_id = auth.uid() and public.pricing_is_member());
-- Escrita apenas pela RPC: autor, revisão e data não são escolhidos pelo navegador.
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
