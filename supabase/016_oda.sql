-- SipSync: 015'ten sonra, 019'dan önce çalıştır. Hiçbir kaydı silmez, ikinci kez çalıştırmak bir şeyi değiştirmez.
-- Eski sayfa ve App Store'daki iPhone sürümü aynen çalışır. 015 yeniden çalıştırılırsa bu dosya da ardından çalışmalı.
begin;

-- Yeni katılanın beklenmediği ilk gün, tek satır. sleep_rule gibi ertesi günden: geçmiş günler sonradan altın olmasın.
create table if not exists public.join_rule (
  id boolean primary key default true check (id),
  since date not null
);
alter table public.join_rule enable row level security;
revoke all on public.join_rule from anon, authenticated;
insert into public.join_rule (since) values ((now() at time zone 'Europe/Istanbul')::date + 1) on conflict do nothing;

-- Odanın günleri: 'total' o gün sayılan kişi (beklenenler ve hedefini tutturanlar), 'done' tutturan, 'gold' altın oldu mu.
-- p_day boşsa en az bir kişinin tutturduğu bütün günler, doluysa yalnızca o gün (tutturan olmasa da gelir).
-- Altın kuralı 015'teki gibi: uyanık olan herkes ve en az iki kişi. Uyuyan: o günden önceki üç gün de odadaydı, üçünde de su eklemedi;
-- gün başladıktan sonra düne eklenen su o gün için uyandırmaz. Yeni: o gün katılan da beklenmez, ama tutturursa kazanır.
-- shortcut: ayrılıp dönen kişi ilk katıldığı günden beri odada sayılır, döndüğü gün beklenir; altın kaybettirirse
-- giriş-çıkış dönemlerini ayrı tabloda tut.
create or replace function public.room_days(p_code text, p_day date) returns table (day date, total int, done int, gold boolean)
language sql stable set search_path = '' as $$
  with p as (
    select m.account_id, a.tz, (m.created_at at time zone a.tz)::date as since,
      coalesce((m.left_at at time zone a.tz)::date, 'infinity') as until
    from public.members m join public.accounts a on a.id = m.account_id where m.room_code = p_code
  ), h as (
    select u.day, coalesce(array_agg(u.account_id) filter (where u.account_id is not null), '{}') as ids from (
      select d.day, p.account_id from p cross join lateral public.hit_days(p.account_id) d(day)
      where p.since <= d.day and d.day < p.until and (p_day is null or d.day = p_day)
      union all select p_day, null where p_day is not null) u
    group by u.day
  )
  -- awake boşsa herkes uyuyor: o zaman hepsi beklenir
  select h.day, case when r.awake is null then r.n else r.counted end, cardinality(h.ids),
    r.n >= 2 and cardinality(h.ids) >= 2 and (r.everyone or coalesce(r.awake, false))
  from h cross join lateral (
    select count(*)::int as n, bool_and(y.hit or y.fresh) as everyone, bool_and(y.hit or y.fresh) filter (where y.up) as awake,
      (count(*) filter (where y.hit or y.up and not y.fresh))::int as counted
    from (
      select x.account_id = any(h.ids) as hit, x.since = h.day and h.day >= (select since from public.join_rule) as fresh,
        h.day < (select since from public.sleep_rule) or x.since > h.day - 3 or exists (
          select 1 from public.drinks d where d.account_id = x.account_id and d.day between h.day - 3 and h.day - 1
            and (d.created_at at time zone x.tz)::date < h.day) as up
      from p x where x.since <= h.day and h.day < x.until) y) r
$$;
revoke execute on function public.room_days from public, anon, authenticated;

create or replace function public.room_hit_days(p_code text) returns setof date
language sql stable set search_path = '' as $$ select d.day from public.room_days(p_code, null) d where d.gold $$;

-- Günlere 'gold' eklendi (o gün kendi hedefim de tuttu, odalarımdan biri altın oldu), kalanı 013'teki gibi
create or replace function public.get_history(p_from date, p_to date, p_token uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare acc uuid;
begin
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then raise exception 'bad_range'; end if;
  select a.id into acc from public.sessions s join public.accounts a on a.id = s.account_id
   where s.token_hash = public.hash_token(p_token) and a.username is not null;
  if acc is null then return null; end if;
  return jsonb_build_object(
    'first', (select min(d.day) from public.drinks d where d.account_id = acc),
    'days', (
      with gold as materialized (
        select g.day from public.members m join public.accounts a on a.id = m.account_id
        cross join lateral public.room_hit_days(m.room_code) g(day)
        where m.account_id = acc and (m.created_at at time zone a.tz)::date <= g.day
          and (m.left_at is null or g.day < (m.left_at at time zone a.tz)::date))
      select coalesce(jsonb_agg(jsonb_build_object('day', x.day, 'total', x.total, 'goal', x.goal,
        'gold', x.total >= x.goal and x.day in (select g.day from gold g)) order by x.day), '[]'::jsonb)
      from (
        -- hedef: o günün son kaydındaki hedef, seri ve rozetlerle aynı (hit_days)
        select d.day, sum(d.ml) as total, (array_agg(d.goal_ml order by d.id desc))[1] as goal
        from public.drinks d where d.account_id = acc and d.day between p_from and p_to group by d.day) x));
end $$;

commit;
