-- Fred vê (somente leitura) as cotações de todo o time comercial.
-- Vendedores continuam vendo só as próprias. Gravação continua só pela RPC pricing_save_quote (dono da cotação).
begin;
drop policy if exists pricing_quotes_fred_read on public.pricing_quotes;
create policy pricing_quotes_fred_read on public.pricing_quotes for select to authenticated
  using (public.pricing_is_fred());

-- Lista para o Fred com o e-mail de quem fez (auth.users não é legível pelo navegador).
create or replace function public.pricing_team_quotes()
returns table(id uuid, title text, updated_at timestamptz, owner_email text, mine boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.pricing_is_fred() then
    raise exception 'somente o Fred vê as cotações do time' using errcode = '42501';
  end if;
  return query
    select q.id, q.title, q.updated_at, coalesce(u.email::text, '(conta removida)'), q.user_id = auth.uid()
    from public.pricing_quotes q left join auth.users u on u.id = q.user_id
    order by q.updated_at desc limit 300;
end $$;
revoke all on function public.pricing_team_quotes() from public, anon;
grant execute on function public.pricing_team_quotes() to authenticated;
commit;
