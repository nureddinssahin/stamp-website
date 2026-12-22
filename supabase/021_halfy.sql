-- Halfy: 020'den sonra çalıştır. Yalnız halfy_ ile başlayan yeni tablolar ekler, GluBlu'nun hiçbir tablosuna dokunmaz.
-- İkinci kez çalıştırmak bir şeyi silmez.
-- Çevrimiçi maç galibiyetleri ve dünya sıralaması. Hesap yok: telefon rastgele bir anahtar üretir, burada yalnız özeti durur.
-- Takma ad serbest yazılmaz; oyundaki listeden sayı olarak gelir.
begin;

create table if not exists public.halfy_players (
  key text primary key,
  a smallint not null, b smallint not null, n smallint not null, hero smallint not null,
  wins int not null default 0,
  losses int not null default 0,
  streak int not null default 0,
  best int not null default 0,
  seen timestamptz not null default now()
);
create index if not exists halfy_players_rank on public.halfy_players (wins desc, losses, key);

create table if not exists public.halfy_reports (
  match text not null,
  player text not null,
  won boolean not null,
  a smallint not null, b smallint not null, n smallint not null, hero smallint not null,
  rival text,
  at timestamptz not null default now(),
  primary key (match, player)
);
create index if not exists halfy_reports_at on public.halfy_reports (at);
create index if not exists halfy_reports_pair on public.halfy_reports (player, rival, at);

alter table public.halfy_players enable row level security;
alter table public.halfy_reports enable row level security;
revoke all on public.halfy_players, public.halfy_reports from anon, authenticated;

-- Galibiyet, iki telefon da aynı maçı ters sonuçla bildirince yazılır. Aynı iki kişi arasında günde en çok 5 maç sayılır.
-- shortcut: iki telefonu olan biri kendine galibiyet yazabilir (hesap yok). Ödüllü sıralama yapılırsa kesimleri sunucuda doğrula.
create or replace function public.halfy_report(p_secret text, p_match text, p_won boolean, p_a int, p_b int, p_n int, p_hero int)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  me text;
  other public.halfy_reports;
begin
  if p_secret !~ '^[a-f0-9]{32}$' or p_match !~ '^[a-f0-9]{16}-[a-f0-9]{16}$' or p_won is null
    or p_a not between 0 and 23 or p_b not between 0 and 23 or p_n not between 1 and 99 or p_hero not between 0 and 9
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

-- İlk 50 ve soran oyuncunun kendi yeri. Anahtarlar dışarı verilmez.
create or replace function public.halfy_top(p_secret text) returns jsonb
language sql stable security definer set search_path = '' as $$
  with me as (
    select * from public.halfy_players where key = encode(sha256(convert_to(coalesce(p_secret, ''), 'UTF8')), 'hex')
  ), top as (
    select * from public.halfy_players where wins > 0 order by wins desc, losses, key limit 50
  )
  select jsonb_build_object(
    'top', coalesce((select jsonb_agg(jsonb_build_object('a', a, 'b', b, 'n', n, 'hero', hero, 'wins', wins, 'losses', losses,
      'me', key in (select key from me)) order by wins desc, losses, key) from top), '[]'::jsonb),
    'me', (select jsonb_build_object('wins', wins, 'losses', losses, 'streak', streak, 'best', best,
      'rank', case when wins > 0 then 1 + (select count(*) from public.halfy_players p
        where p.wins > me.wins or p.wins = me.wins and (p.losses < me.losses or p.losses = me.losses and p.key < me.key)) end) from me))
$$;

revoke all on function public.halfy_report(text, text, boolean, int, int, int, int), public.halfy_top(text) from public;
grant execute on function public.halfy_report(text, text, boolean, int, int, int, int), public.halfy_top(text) to anon, authenticated;

commit;
