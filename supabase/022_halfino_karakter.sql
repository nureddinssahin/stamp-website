-- Halfino: 021'den sonra çalıştır. Sıralamada yeni karakterler (10 ve sonrası) da görünsün diye tek sınır değişir, veri silinmez.
create or replace function public.halfy_report(p_secret text, p_match text, p_won boolean, p_a int, p_b int, p_n int, p_hero int)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  me text;
  other public.halfy_reports;
begin
  if p_secret !~ '^[a-f0-9]{32}$' or p_match !~ '^[a-f0-9]{16}-[a-f0-9]{16}$' or p_won is null
    or p_a not between 0 and 23 or p_b not between 0 and 23 or p_n not between 1 and 99 or p_hero not between 0 and 99
    or num_nulls(p_secret, p_match, p_a, p_b, p_n, p_hero) > 0 then
    return false;
  end if;
  me := encode(sha256(convert_to(p_secret, 'UTF8')), 'hex');
  perform pg_advisory_xact_lock(hashtextextended(p_match, 0));
  delete from public.halfy_reports where at < now() - interval '2 days';
  if (select count(*) from public.halfy_reports where match = p_match) >= 2 then return false; end if;
  insert into public.halfy_reports (match, player, won, a, b, n, hero) values (p_match, me, p_won, p_a, p_b, p_n, p_hero)
  on conflict do nothing;
  if not found then return false; end if;

  select * into other from public.halfy_reports
  where match = p_match and player <> me and won <> p_won and at > now() - interval '10 minutes';
  if not found then return false; end if;
  if (select count(*) from public.halfy_reports where player = me and rival = other.player and at > now() - interval '1 day') >= 5 then
    return false;
  end if;
  update public.halfy_reports set rival = case when player = me then other.player else me end where match = p_match;

  -- Anahtar sırasıyla yazılır; iki maç aynı anda bitince satırlar birbirini kilitlemesin
  insert into public.halfy_players as p (key, a, b, n, hero, wins, losses, streak, best)
  select r.player, r.a, r.b, r.n, r.hero, r.won::int, (not r.won)::int, r.won::int, r.won::int
  from public.halfy_reports r where r.match = p_match order by r.player
  on conflict (key) do update set
    a = excluded.a, b = excluded.b, n = excluded.n, hero = excluded.hero, seen = now(),
    wins = p.wins + excluded.wins, losses = p.losses + excluded.losses,
    streak = case when excluded.wins = 1 then p.streak + 1 else 0 end,
    best = greatest(p.best, case when excluded.wins = 1 then p.streak + 1 else 0 end);
  return true;
end $$;
