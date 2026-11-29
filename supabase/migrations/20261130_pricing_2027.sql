-- Módulo Preços 2027 · tabelas, RLS e publicação transacional
-- Acesso por associação explícita (pricing_team), nunca por e-mail no JWT.
-- Ninguém se concede acesso: pricing_team só é alterada por SQL (service role / SQL Editor).
-- Não toca em app_vault / precificacao_shared_vault (vault 'main' intocado).

-- ── Equipe ─────────────────────────────────────────────────────────────────────
create table if not exists public.pricing_team (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('fred','vendedor')),
  added_at timestamptz not null default now()
);
alter table public.pricing_team enable row level security;
-- cada usuário só enxerga o próprio papel; sem policies de escrita (só SQL/service role)
create policy pricing_team_self_read on public.pricing_team for select to authenticated using (user_id = auth.uid());

-- UID do usuário do Meta App Review (mesmo de META_REVIEWER_UID em assets/tracker.js): nunca tem acesso
create or replace function public.pricing_role() returns text
language sql stable security definer set search_path = public as $$
  select t.role from public.pricing_team t
  where t.user_id = auth.uid() and auth.uid() <> '522a36fb-5716-4292-8b90-a455dfa6341b'::uuid
$$;
create or replace function public.pricing_is_fred() returns boolean
language sql stable security definer set search_path = public as $$ select coalesce(public.pricing_role() = 'fred', false) $$;
create or replace function public.pricing_is_member() returns boolean
language sql stable security definer set search_path = public as $$ select public.pricing_role() is not null $$;
revoke all on function public.pricing_role(), public.pricing_is_fred(), public.pricing_is_member() from public, anon;
grant execute on function public.pricing_role(), public.pricing_is_fred(), public.pricing_is_member() to authenticated;

-- ── Rascunho de premissas e cotações (custos) — só Fred ─────────────────────────
create table if not exists public.pricing_config (
  id text primary key,
  payload jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);
alter table public.pricing_config enable row level security;
create policy pricing_config_fred_all on public.pricing_config for all to authenticated
  using (public.pricing_is_fred()) with check (public.pricing_is_fred());

-- ── Tabela publicada (só preços) — leitura do time; escrita só pela função de publicação ──
create table if not exists public.pricing_published (
  versao bigint generated always as identity primary key,
  payload jsonb not null,
  published_at timestamptz not null default now(),
  published_by uuid not null
);
alter table public.pricing_published enable row level security;
create policy pricing_published_read on public.pricing_published for select to authenticated using (public.pricing_is_member());
-- sem policies de insert/update/delete: versões são imutáveis e criadas só por pricing_publish()

-- ── Premissas congeladas de cada versão (custos) — leitura só Fred; imutável ──────
create table if not exists public.pricing_published_private (
  versao bigint primary key references public.pricing_published(versao),
  payload jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.pricing_published_private enable row level security;
create policy pricing_private_fred_read on public.pricing_published_private for select to authenticated using (public.pricing_is_fred());

-- ── Publicação atômica: as duas linhas entram juntas ou nenhuma entra ─────────────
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
  insert into public.pricing_published(payload, published_by) values (p_public, auth.uid())
    returning pricing_published.versao, pricing_published.published_at into v, t;
  insert into public.pricing_published_private(versao, payload) values (v, p_private);
  return query select v, t;
end $$;
revoke all on function public.pricing_publish(jsonb, jsonb) from public, anon;
grant execute on function public.pricing_publish(jsonb, jsonb) to authenticated;

-- ── Membros (rodar e ajustar os e-mails do time) ─────────────────────────────────
insert into public.pricing_team(user_id, role)
  select id, 'fred' from auth.users where lower(email) = 'fred@animaverde.com.br'
  on conflict (user_id) do update set role = excluded.role;
-- Exemplo para cada vendedor:
-- insert into public.pricing_team(user_id, role) select id, 'vendedor' from auth.users where lower(email) = 'nome@animaverde.com.br' on conflict do nothing;
