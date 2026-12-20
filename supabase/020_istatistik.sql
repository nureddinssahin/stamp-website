-- SipSync: 019'dan sonra çalıştır. Hiçbir kaydı silmez, ikinci kez çalıştırmak bir şeyi değiştirmez. Eski sürümler aynen çalışır.
-- Kullanım istatistikleri. Sayaçlar isimsizdir: gün, olay adı ve adet. Kim, hangi oda, ne yazdı ya da kaç ml tutulmaz.
-- Paneli açacak hesabı bir kez sen eklersin (dosyanın sonundaki örnek).
begin;

create table if not exists public.stat_days (
  day date not null default (now() at time zone 'Europe/Istanbul')::date,
  name text not null,
  n int not null default 1,
  primary key (day, name)
);
-- admin: paneli görebilir. hidden: deneme hesabı, sayılara girmez
create table if not exists public.stat_people (
  account_id uuid primary key references public.accounts on delete cascade,
  admin boolean not null default false,
  hidden boolean not null default false
);
alter table public.stat_days enable row level security;
alter table public.stat_people enable row level security;
revoke all on public.stat_days, public.stat_people from anon, authenticated;

create or replace function public.count_stat(p_name text) returns void
language sql security definer set search_path = '' as $$
  insert into public.stat_days (name) values (p_name)
  on conflict (day, name) do update set n = public.stat_days.n + 1 where public.stat_days.n < 1000000
$$;

-- Sayfanın bildirdikleri. Oturum anahtarı gönderilmez, kimin olduğu bilinmez.
-- shortcut: dışarıdan şişirilebilir (kimlik yok). Sayılar anlamsızlaşırsa bağlantı başına sınır koy.
create or replace function public.stat(p_name text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_name in ('ac_ios', 'ac_android', 'ac_web', 'davet_ac', 'hatira_paylas', 'altin_paylas') then
    perform public.count_stat(p_name);
  end if;
end $$;

-- Dürtmeler iki gün sonra silinir, adetleri kalsın
create or replace function public.on_stat() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.count_stat(tg_argv[0]);
  return null;
end $$;
drop trigger if exists stat_nudge on public.nudges;
create trigger stat_nudge after insert on public.nudges for each row when (not new.goal) execute function public.on_stat('durtme');
drop trigger if exists stat_worked on public.nudge_drinks;
create trigger stat_worked after insert on public.nudge_drinks for each row execute function public.on_stat('durtme_ise');

-- Birlikte su molası (017): yarım kalanlar iki gün sonra silinir. Engellenenin daveti kimseye ulaşmadığı için sayılmaz.
drop trigger if exists stat_break on public.breaks;
create trigger stat_break after insert on public.breaks for each row when (new.declined_at is null) execute function public.on_stat('mola');
drop trigger if exists stat_break_yes on public.breaks;
create trigger stat_break_yes after update on public.breaks for each row
  when (old.accepted_at is null and new.accepted_at is not null) execute function public.on_stat('mola_kabul');
drop trigger if exists stat_break_done on public.breaks;
create trigger stat_break_done after update on public.breaks for each row
  when (old.done_at is null and new.done_at is not null) execute function public.on_stat('mola_tamam');

-- Panel: yalnızca toplamlar döner. Yetkisi olmayana null.
-- Aktif: o gün su ekleyen. Dönüş: kayıttan n gün sonra ya da daha geç su ekleyen; yalnızca üstünden n gün geçmiş hesaplar sayılır.
-- Arkadaşlı: kayıttan sonraki ilk gün içinde odasında başka biri vardı.
create or replace function public.get_stats(p_token uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare today date := (now() at time zone 'Europe/Istanbul')::date;
begin
  if not exists (select 1 from public.sessions s join public.stat_people p on p.account_id = s.account_id
    where s.token_hash = public.hash_token(p_token) and p.admin) then return null; end if;
  return (
    with u as materialized (
      select a.id, (a.created_at at time zone 'Europe/Istanbul')::date as joined, exists (
        select 1 from public.members m join public.members o on o.room_code = m.room_code and o.account_id <> m.account_id
        where m.account_id = a.id and greatest(m.created_at, o.created_at) < a.created_at + interval '1 day'
          and (o.left_at is null or o.left_at > greatest(m.created_at, a.created_at))) as friends
      from public.accounts a where a.username is not null and a.username <> 'glublu_review'
        and not exists (select 1 from public.stat_people p where p.account_id = a.id and p.hidden)
    ), act as materialized (
      select distinct u.id, u.joined, u.friends, (d.created_at at time zone 'Europe/Istanbul')::date as day
      from u join public.drinks d on d.account_id = u.id
    ), days as (select g::date as day from generate_series(today - 29, today, interval '1 day') g
    ), cnt as materialized (select s.day, s.name, s.n from public.stat_days s where s.day > today - 30
    ), r as (
      select r.code, count(*) filter (where m.left_at is null) as size
      from public.rooms r join public.members m on m.room_code = r.code join u on u.id = m.account_id group by r.code
    )
    select jsonb_build_object(
      'today', today,
      'users', (select count(*) from u),
      'drank', (select count(distinct act.id) from act),
      'dau', (select count(*) from act where act.day = today),
      'wau', (select count(distinct act.id) from act where act.day > today - 7),
      'mau', (select count(distinct act.id) from act where act.day > today - 30),
      'days', (select jsonb_agg(jsonb_build_object('day', x.day, 'active', (select count(*) from act where act.day = x.day),
        'new', (select count(*) from u where u.joined = x.day)) order by x.day) from days x),
      'back', (select jsonb_agg(jsonb_build_object('n', w.n,
          'all', (select count(*) from u where u.joined <= today - w.n),
          'all_back', (select count(distinct act.id) from act where act.joined <= today - w.n and act.day >= act.joined + w.n),
          'friends', (select count(*) from u where u.joined <= today - w.n and u.friends),
          'friends_back', (select count(distinct act.id) from act where act.joined <= today - w.n and act.day >= act.joined + w.n and act.friends)) order by w.n)
        from unnest(array[1, 7, 14, 30]) w(n)),
      'rooms', (select count(*) from r),
      'rooms_new', (select count(*) from public.rooms x join r on r.code = x.code where (x.created_at at time zone 'Europe/Istanbul')::date > today - 30),
      'room_size', (select round(avg(r.size), 1) from r where r.size > 0),
      'rooms_solo', (select count(*) from r where r.size = 1),
      -- Davetle katılan: odaya ilk giren (kuran) dışındakiler, davet sayacı başladığından beri
      'joined', (select count(*) from public.members m join u on u.id = m.account_id
        where (m.created_at at time zone 'Europe/Istanbul')::date > today - 30
          and (m.created_at at time zone 'Europe/Istanbul')::date >= (select min(s.day) from public.stat_days s where s.name = 'davet_ac')
          and exists (select 1 from public.members f where f.room_code = m.room_code and f.created_at < m.created_at)),
      'counts', (select coalesce(jsonb_object_agg(c.name, c.n), '{}'::jsonb) from (select cnt.name, sum(cnt.n) as n from cnt group by cnt.name) c),
      'since', (select min(s.day) from public.stat_days s)));
end $$;

revoke execute on function public.count_stat, public.stat, public.on_stat, public.get_stats from public, anon, authenticated;
grant execute on function public.stat, public.get_stats to anon;

commit;

-- Paneli açacak hesap (KULLANICI_ADIN yerine kendi kullanıcı adın):
-- insert into public.stat_people (account_id, admin) select id, true from public.accounts where username = 'KULLANICI_ADIN' on conflict (account_id) do update set admin = true;
-- Deneme hesabını sayılardan çıkarmak için:
-- insert into public.stat_people (account_id, hidden) select id, true from public.accounts where username = 'DENEME_HESABI' on conflict (account_id) do update set hidden = true;
