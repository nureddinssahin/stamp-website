-- SipSync: 015'ten sonra, 019'dan önce çalıştır. Hiçbir kaydı silmez, ikinci kez çalıştırmak bir şeyi değiştirmez.
-- Eski sayfa ve App Store'daki iPhone sürümü aynen çalışır; sayfa bu dosyadan önce yayınlanırsa hatıra kartı görünmez.
begin;

-- ---------- Haftanın hatırası ----------

-- Dürtmeler iki gün sonra silinir, o yüzden yalnızca haftalık sayısı saklanır: kim kimi dürttü ve mesajı burada yoktur.
create table if not exists public.room_weeks (
  room_code text not null references public.rooms on delete cascade,
  week date not null, -- haftanın Pazartesi'si
  nudges int not null default 0,
  primary key (room_code, week)
);
alter table public.room_weeks enable row level security;
revoke all on public.room_weeks from anon, authenticated;

-- İşe yarayan dürtme: "Dürtmen işe yaradı" bildirimiyle aynı sayı, art arda dürten bir kez sayılır (pushed). Gün, içen kişinin günüdür.
-- Sıralı yazılır: aynı anda içen iki kişi odaları ters sırada kilitleyip birbirini beklemesin
create or replace function public.count_nudges() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.room_weeks (room_code, week, nudges)
  select t.room_code, date_trunc('week', d.created_at at time zone a.tz)::date as week, count(*)
  from added d join public.nudges n on n.id = d.nudge_id
  join public.members t on t.id = n.to_id join public.accounts a on a.id = t.account_id
  where not d.pushed group by 1, 2 order by 1, 2
  on conflict (room_code, week) do update set nudges = room_weeks.nudges + excluded.nudges;
  return null;
end $$;
drop trigger if exists count_nudges on public.nudge_drinks;
create trigger count_nudges after insert on public.nudge_drinks referencing new table as added
  for each statement execute function public.count_nudges();

-- Biten haftanın hatırası, yalnızca o hafta odada olmuş üyeye. Ad, ml ve kişi başı sayı yoktur.
-- Eşik: en az iki kişinin birden su eklediği en az üç gün. Daha azı birlikte geçmiş bir hafta değildir, null döner.
create or replace function public.get_week(p_code text, p_token uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with me as (
    select m.account_id, w.week from public.sessions s join public.accounts a on a.id = s.account_id
    join public.members m on m.account_id = a.id and m.room_code = p_code and m.left_at is null
    cross join lateral (select date_trunc('week', now() at time zone a.tz)::date - 7 as week) w
    where s.token_hash = public.hash_token(p_token) and (m.created_at at time zone a.tz)::date <= w.week + 6
  ), p as (
    select m.id, m.account_id, (m.created_at at time zone a.tz)::date as since, (m.left_at at time zone a.tz)::date as until
    from me join public.members m on m.room_code = p_code join public.accounts a on a.id = m.account_id
    where not exists (select 1 from public.blocks b where b.account_id = me.account_id and b.blocked_id = m.account_id)
  ), d as (
    select d.id, d.account_id, d.day from me cross join p join public.drinks d on d.account_id = p.account_id
    where d.day between me.week and me.week + 6 and p.since <= d.day and (p.until is null or p.until >= d.day)
  ), days as (
    select d.day, count(distinct d.account_id) as people, count(distinct d.id) as drinks, count(c.member_id) as hearts
    from d left join (public.cheers c join p on p.id = c.member_id) on c.drink_id = d.id group by d.day
  )
  select jsonb_build_object(
    'week', me.week,
    'days', (select jsonb_agg(day order by day) from days),
    'gold', to_jsonb(array(select g from public.room_hit_days(p_code) g where g between me.week and me.week + 6 order by g)),
    'hearts', (select sum(hearts) from days),
    -- sayı adsızdır ama iki kişilik odada engellenen kişiyi ele verir: engeli olana hiç söylenmez
    'nudges', (select w.nudges from public.room_weeks w where w.room_code = p_code and w.week = me.week
      and not exists (select 1 from public.blocks b join public.members m on m.account_id = b.blocked_id
        where b.account_id = me.account_id and m.room_code = p_code)),
    'best', (select day from days order by drinks + hearts desc, people desc, day limit 1))
  from me where (select count(*) from days where people >= 2) >= 3
$$;

-- ---------- Hesaptan önceki ilk bardak ----------

-- Tanıtımda eklenen 200 ml, hesap açılıp oda kurulunca yazılır. Hesapta hiç su yoksa yazar: cevabı kaybolan istek
-- tekrarlansa da bir bardak kalır (require_member hesabı kilitler, istekler sırayla geçer). p_day: içildiği gün; dünden eskisi yazılmaz.
create or replace function public.first_glass(p_code text, p_token uuid, p_day date) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  m public.members := public.require_member(p_code, p_token);
  today date;
begin
  select (now() at time zone tz)::date into today from public.accounts where id = m.account_id;
  if p_day is null or p_day not in (today, today - 1) or exists (select 1 from public.drinks where account_id = m.account_id) then return false; end if;
  perform public.add_water(p_code => p_code, p_token => p_token, p_ml => 200, p_yesterday => p_day < today);
  return true;
end $$;

revoke execute on function public.count_nudges, public.get_week, public.first_glass from public, anon, authenticated;
grant execute on function public.get_week, public.first_glass to anon;

commit;
