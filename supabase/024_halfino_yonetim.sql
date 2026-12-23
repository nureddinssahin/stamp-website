-- Halfino: 023'ten sonra çalıştır. Yönetici paneli ve isimsiz sayaçlar. Hiçbir kaydı silmez.
-- Sayaçlarda yalnız gün, olay adı ve adet durur; kimin oynadığı tutulmaz.
-- Paneli açacak cihazı bir kez sen eklersin: panel sayfası gereken satırı hazır verir.
begin;

create table if not exists public.halfy_stats (
  day date not null default (now() at time zone 'Europe/Istanbul')::date,
  name text not null,
  n int not null default 1,
  primary key (day, name)
);
create table if not exists public.halfy_admins (
  key text primary key check (key ~ '^[a-f0-9]{64}$'), -- panel anahtarının özeti, anahtarın kendisi değil
  at timestamptz not null default now()
);
alter table public.halfy_stats enable row level security;
alter table public.halfy_admins enable row level security;
revoke all on public.halfy_stats, public.halfy_admins from anon, authenticated;

-- shortcut: dışarıdan şişirilebilir (kimlik yok). Sayılar anlamsızlaşırsa bağlantı başına sınır koy.
create or replace function public.halfy_stat(p_name text) returns void
language sql security definer set search_path = '' as $$
  insert into public.halfy_stats as s (name)
  select p_name where p_name in ('ac_ios', 'ac_web', 'yeni', 'don_1', 'don_7', 'don_30',
    'm_macera', 'm_miras', 'm_ikili', 'm_gunluk', 'm_meydan', 'm_canli', 'm_tarti', 'm_turnuva', 'mac_rakip', 'mac_oda', 'mac_bilgisayar')
  on conflict (day, name) do update set n = s.n + 1 where s.n < 1000000
$$;

create or replace function public.halfy_is_admin(p_key text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(p_key, '') ~ '^[a-f0-9]{64}$'
    and exists (select 1 from public.halfy_admins where key = encode(sha256(convert_to(p_key, 'UTF8')), 'hex'))
$$;

-- Yetkisi olmayana null. Telefon anahtarları ve özetleri hiç dönmez.
create or replace function public.halfy_panel(p_key text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare today date := (now() at time zone 'Europe/Istanbul')::date;
begin
  if not public.halfy_is_admin(p_key) then return null; end if;
  return jsonb_build_object(
    'since', (select min(day) from public.halfy_stats),
    'days', (select jsonb_agg(jsonb_build_object('day', d::date,
        'active', (select coalesce(sum(n), 0) from public.halfy_stats where day = d::date and name in ('ac_ios', 'ac_web')),
        'new', (select coalesce(sum(n), 0) from public.halfy_stats where day = d::date and name = 'yeni')) order by d)
      from generate_series(today - 29, today, interval '1 day') d),
    'counts', (select coalesce(jsonb_object_agg(name, n), '{}'::jsonb) from
      (select name, sum(n) n from public.halfy_stats where day > today - 30 group by name) c),
    -- Başından beri: en az w gün önce başlayanların kaçı w gün sonra ya da daha geç yeniden açtı
    'back', (select jsonb_agg(jsonb_build_object('n', w,
        'all', (select coalesce(sum(n), 0) from public.halfy_stats where name = 'yeni' and day <= today - w),
        'back', (select coalesce(sum(n), 0) from public.halfy_stats where name = 'don_' || w)) order by w) from unnest(array[1, 7, 30]) w),
    'players', (select count(*) from public.halfy_players),
    'wins', (select coalesce(sum(wins), 0) from public.halfy_players),
    'names', (select count(*) from public.halfy_names where owner is not null and not hidden),
    'flagged', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'count', c, 'last', last) order by c desc, last desc), '[]'::jsonb) from
      (select n.name, count(*) c, max(f.at) last from public.halfy_flags f join public.halfy_names n using (slug)
        where not n.hidden group by n.name order by 2 desc limit 100) x),
    'hidden', (select coalesce(jsonb_agg(name order by name), '[]'::jsonb) from (select name from public.halfy_names where hidden order by day desc limit 200) x),
    'recent', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'day', day) order by day desc, name), '[]'::jsonb) from
      (select name, day from public.halfy_names where owner is not null and not hidden order by day desc, name limit 100) x));
end $$;

-- gizle: ad herkesten gizlenir, sahibi başka ad seçer. ac: gizleme kalkar. temiz: bildirimler silinir, ad görünür kalır.
create or replace function public.halfy_panel_name(p_key text, p_name text, p_act text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare s text := public.halfy_slug(p_name);
begin
  if not public.halfy_is_admin(p_key) or p_act is null or p_act not in ('gizle', 'ac', 'temiz') then return false; end if;
  if not exists (select 1 from public.halfy_names where slug = s) then return false; end if;
  if p_act = 'gizle' then
    update public.halfy_names set hidden = true where slug = s;
  else
    delete from public.halfy_flags where slug = s;
    if p_act = 'ac' then
      delete from public.halfy_names where slug = s and owner is null; -- sahibi başka ad aldıysa ad boşa çıkar
      update public.halfy_names set hidden = false where slug = s;
    end if;
  end if;
  return true;
end $$;

revoke all on function public.halfy_stat(text), public.halfy_is_admin(text), public.halfy_panel(text),
  public.halfy_panel_name(text, text, text) from public, anon, authenticated;
grant execute on function public.halfy_stat(text), public.halfy_panel(text), public.halfy_panel_name(text, text, text) to anon, authenticated;

commit;
