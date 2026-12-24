-- Halfino: 025'ten sonra çalıştır. Haftalık turnuva sıralaması. Yalnız yeni tablo ve işlevler ekler, var olan hiçbir kayda dokunmaz.
-- İkinci kez çalıştırmak bir şeyi silmez.
-- Hafta Türkiye saatiyle pazartesi 00.00'da başlar; oyundaki weekKey() ile aynı hesaptır.
begin;

create schema if not exists halfino_private;

-- Her telefon biten turnuva için bir satır yollar. Puan burada tutulmaz, satırlardan hesaplanır:
-- sonradan gelen ve sonucu yalanlayan bildirim de böylece hesaba girer.
create table if not exists halfino_private.cup_reports (
  cup text not null,               -- turnuvanın rastgele kimliği (oyunda q.room)
  player text not null,            -- halfy_players.key ile aynı özet
  week integer not null,
  seat smallint not null,          -- bildiren telefonun yeri, 0-3
  champ smallint not null,         -- şampiyonun yeri
  final smallint not null,         -- finalistin yeri
  a smallint not null, b smallint not null, n smallint not null, hero smallint not null,
  at timestamptz not null default now(),
  primary key (cup, player)
);
create index if not exists cup_reports_week on halfino_private.cup_reports (week);
create index if not exists cup_reports_player on halfino_private.cup_reports (player, at);
alter table halfino_private.cup_reports enable row level security;
revoke all on halfino_private.cup_reports from public, anon, authenticated;

create or replace function halfino_private.cup_day(p timestamptz) returns integer
language sql immutable set search_path = '' as $$
  select floor((extract(epoch from p) + 10800) / 86400)::integer
$$;

-- Biten turnuvayı bildirir. true: yazıldı. Yanlış hafta, bozuk değer ve ikinci bildirim false döner.
create or replace function public.halfy_cup(p_secret text, p_week int, p_cup text, p_seat int, p_champ int, p_final int, p_a int, p_b int, p_n int, p_hero int)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  me text;
  this_week integer := (halfino_private.cup_day(now()) + 3) / 7;
  first halfino_private.cup_reports;
begin
  if num_nulls(p_secret, p_week, p_cup, p_seat, p_champ, p_final, p_a, p_b, p_n, p_hero) > 0
    or p_secret !~ '^[a-f0-9]{32}$' or p_cup !~ '^[a-f0-9]{16}$' or p_week <> this_week
    or p_seat not between 0 and 3 or p_champ not between 0 and 3 or p_final not between 0 and 3
    or p_champ / 2 = p_final / 2 -- finalde iki ayrı yarı finalin galibi oynar
    or p_a not between 0 and 23 or p_b not between 0 and 23 or p_n not between 1 and 99 or p_hero not between 0 and 99 then
    return false;
  end if;
  me := encode(sha256(convert_to(p_secret, 'UTF8')), 'hex');
  perform pg_advisory_xact_lock(hashtextextended(p_cup, 2));
  delete from halfino_private.cup_reports where week < this_week - 1;
  select * into first from halfino_private.cup_reports where cup = p_cup order by at limit 1;
  if first.at < now() - interval '1 hour'
    or (select count(*) from halfino_private.cup_reports where cup = p_cup) >= 8
    or (select count(*) from halfino_private.cup_reports where player = me and at > now() - interval '1 day') >= 40 then
    return false;
  end if;
  -- Gece yarısını aşan turnuvada herkes ilk bildirimin haftasına yazılır
  insert into halfino_private.cup_reports (cup, player, week, seat, champ, final, a, b, n, hero)
  values (p_cup, me, coalesce(first.week, this_week), p_seat, p_champ, p_final, p_a, p_b, p_n, p_hero)
  on conflict do nothing;
  return found;
end $$;

-- Bir haftanın puanları: şampiyon 3, finalist 1.
-- Sayılan turnuva: ayrı yerlerde oturan en az iki telefon aynı sonucu söylemiş ve başka hiçbir sonuç o kadar destek almamış.
-- Aynı iki kişinin birlikte oynadığı günde ilk 3 turnuva, kişi başına günde ilk 10 turnuva sayılır.
-- shortcut: iki telefonu olan ya da anahtar uyduran biri kendine puan yazabilir (hesap yok), günde en çok 30. Ödüllü sıralama yapılırsa maçları sunucuda doğrula.
-- shortcut: puan her açılışta yeniden hesaplanır; haftada on binlerce turnuva olursa ayrı bir puan tablosu tut.
create or replace function halfino_private.cup_table(p_week integer)
returns table (player text, points integer, wins integer, finals integer, pos bigint, name text, a smallint, b smallint, n smallint, hero smallint)
language sql stable set search_path = '' as $$
  with reports as (
    select * from halfino_private.cup_reports where week = p_week
  ), votes as (
    select r.cup, r.champ, r.final, count(distinct r.seat) as c from reports r group by 1, 2, 3
  ), good as (
    select r.*, min(r.at) over (partition by r.cup) as began,
      count(*) over (partition by r.cup, r.seat) as claims -- bir yere iki kişi sahip çıkarsa o yer puan almaz
    from reports r join votes v on v.cup = r.cup and v.champ = r.champ and v.final = r.final
    where v.c >= 2 and not exists (select 1 from votes o where o.cup = v.cup and (o.champ, o.final) <> (v.champ, v.final) and o.c >= v.c)
  ), pairs as (
    select g.player, g.cup, row_number() over (partition by g.player, o.player, halfino_private.cup_day(g.began) order by g.began, g.cup) as nth
    from good g join good o on o.cup = g.cup and o.player <> g.player
  ), fair as (
    select g.*, row_number() over (partition by g.player, halfino_private.cup_day(g.began) order by g.began, g.cup) as nth
    from good g where exists (select 1 from pairs p where p.player = g.player and p.cup = g.cup and p.nth <= 3)
  ), sums as (
    select f.player, sum(case f.seat when f.champ then 3 when f.final then 1 else 0 end)::integer as points,
      count(*) filter (where f.seat = f.champ)::integer as wins, count(*) filter (where f.seat = f.final)::integer as finals
    from fair f where f.nth <= 10 and f.claims = 1 group by f.player
  ), looks as (
    select distinct on (r.player) r.player, r.a, r.b, r.n, r.hero from reports r order by r.player, r.at desc
  )
  select s.player, s.points, s.wins, s.finals, rank() over (order by s.points desc, s.wins desc), h.name, l.a, l.b, l.n, l.hero
  from sums s join looks l on l.player = s.player left join public.halfy_names h on h.owner = s.player and not h.hidden
  where s.points > 0
$$;

-- İlk 50, soranın kendi yeri, arkadaşları ve geçen haftanın birincisi. Anahtarlar dışarı verilmez.
-- p_friends: arkadaşların yalnız bu liste için üretilen özetleri; anahtar da kullanıcı adı da bundan geri bulunamaz.
create or replace function public.halfy_cup_week(p_secret text, p_friends text[] default '{}'::text[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me text := encode(sha256(convert_to(coalesce(p_secret, ''), 'UTF8')), 'hex');
  this_week integer := (halfino_private.cup_day(now()) + 3) / 7;
  answer jsonb;
begin
  if coalesce(cardinality(p_friends), 0) > 100 then return null; end if;
  with now_table as (
    select t.*, t.player = me as mine from halfino_private.cup_table(this_week) t
  ), pals as (
    select * from now_table where mine or encode(sha256(convert_to('halfino-cup-' || player, 'UTF8')), 'hex') = any (p_friends)
  )
  select jsonb_build_object(
    'week', this_week,
    'total', (select count(*) from now_table),
    'me', (select to_jsonb(t) - 'player' from now_table t where mine),
    'top', coalesce((select jsonb_agg(to_jsonb(t) - 'player' order by pos, player) from (select * from now_table order by pos, player limit 50) t), '[]'::jsonb),
    'friends', coalesce((select jsonb_agg(to_jsonb(t) - 'player' order by pos, player) from pals t), '[]'::jsonb),
    'last', coalesce((select jsonb_agg(to_jsonb(t) - 'player') from (select l.*, l.player = me as mine from halfino_private.cup_table(this_week - 1) l where l.pos = 1 order by l.player limit 3) t), '[]'::jsonb))
  into answer;
  return answer;
end $$;

revoke all on function halfino_private.cup_day(timestamptz), halfino_private.cup_table(integer),
  public.halfy_cup(text, int, text, int, int, int, int, int, int, int), public.halfy_cup_week(text, text[]) from public, anon, authenticated;
grant execute on function public.halfy_cup(text, int, text, int, int, int, int, int, int, int), public.halfy_cup_week(text, text[]) to anon, authenticated;

commit;
