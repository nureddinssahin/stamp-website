-- SipSync: 002'den sonra bir kez çalıştır. Mevcut kayıtları silmez.
begin;

alter table public.members add column color text not null default 'mavi'
  check (color in ('mavi', 'turkuaz', 'yesil', 'mor', 'pembe', 'turuncu'));
alter table public.nudges add column message text check (char_length(message) between 1 and 60);

-- O günkü hedef: hedef sonradan değişince geçmiş günler ve seri bozulmasın
alter table public.drinks add column goal_ml int;
update public.drinks d set goal_ml = m.goal_ml from public.members m where m.id = d.member_id;
alter table public.drinks alter column goal_ml set not null;

create function public.hit_days(p_member uuid) returns setof date
language sql stable set search_path = '' as $$
  select day from public.drinks where member_id = p_member
  group by day having sum(ml) >= (array_agg(goal_ml order by id desc))[1]
$$;

-- Bugün veya dün biten kesintisiz gün sayısı: bugün henüz tutmadıysa seri bozulmuş sayılmaz
create function public.streak(p_days date[], p_today date) returns int
language sql immutable set search_path = '' as $$
  select coalesce((
    select count(*)::int from (
      select d, d - (row_number() over (order by d))::int as grp from unnest(p_days) d where d <= p_today) x
    group by grp having max(d) >= p_today - 1), 0)
$$;

create or replace function public.get_room(p_code text, p_token uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'me', me.id,
    'founder', public.is_founder(r.code, me.id),
    'today', (now() at time zone me.tz)::date,
    'members', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', m.id, 'name', m.name, 'goal', m.goal_ml, 'color', m.color,
        'streak', public.streak(array(select public.hit_days(m.id)), (now() at time zone m.tz)::date),
        'total', (select coalesce(sum(d.ml), 0) from public.drinks d
                   where d.member_id = m.id and d.day = (now() at time zone m.tz)::date)
      ) order by m.created_at, m.id), '[]'::jsonb)
      from public.members m where m.room_code = r.code),
    -- Ortak seri: o gün odada olan herkesin (en az iki kişi) hedefini tutturduğu günler
    'streak', public.streak(array(
      select h.day from public.members m cross join lateral public.hit_days(m.id) h(day)
      where m.room_code = r.code
      group by h.day having count(*) >= 2 and count(*) = (
        select count(*) from public.members x
        where x.room_code = r.code and (x.created_at at time zone x.tz)::date <= h.day)
    ), (now() at time zone me.tz)::date),
    'feed', (
      select coalesce(jsonb_agg(jsonb_build_object('name', f.name, 'ml', f.ml, 'at', f.created_at)
        order by f.id desc), '[]'::jsonb)
      from (
        select d.id, m.name, d.ml, d.created_at
        from public.drinks d join public.members m on m.id = d.member_id
        where m.room_code = r.code and me.id is not null and d.day = (now() at time zone m.tz)::date
        order by d.id desc limit 20) f),
    -- shortcut: son 30 gün gösterilir (hepsi saklanır); daha eskisi istenirse sayfalama ekle.
    'days', (
      select coalesce(jsonb_agg(jsonb_build_object('day', p.day, 'members', (
        select jsonb_agg(jsonb_build_object('name', m.name, 'goal', coalesce(t.goal, m.goal_ml), 'total', coalesce(t.total, 0))
          order by m.created_at, m.id)
        from public.members m
        cross join lateral (
          select sum(d.ml) as total, (array_agg(d.goal_ml order by d.id desc))[1] as goal
          from public.drinks d where d.member_id = m.id and d.day = p.day) t
        where m.room_code = r.code and (m.created_at at time zone m.tz)::date <= p.day
      )) order by p.day desc), '[]'::jsonb)
      from (
        select distinct d.day from public.drinks d join public.members m on m.id = d.member_id
        where m.room_code = r.code and d.day < (now() at time zone me.tz)::date
        order by d.day desc limit 30) p),
    'nudge', (
      select jsonb_build_object('id', n.id, 'from', f.name, 'message', n.message)
      from public.nudges n join public.members f on f.id = n.from_id
      where n.to_id = me.id and n.created_at > now() - interval '1 hour'
      order by n.id desc limit 1))
  from public.rooms r
  left join public.members me on me.room_code = r.code and me.token_hash = public.hash_token(p_token)
  where r.code = p_code
$$;

create or replace function public.add_water(p_code text, p_token uuid, p_ml int) returns void
language plpgsql security definer set search_path = '' as $$
declare
  m public.members := public.require_member(p_code, p_token);
  today date := (now() at time zone m.tz)::date;
begin
  if (select coalesce(sum(ml), 0) from public.drinks where member_id = m.id and day = today) + p_ml > 20000
    then raise exception 'daily_limit'; end if;
  insert into public.drinks (member_id, ml, day, goal_ml) values (m.id, p_ml, today, m.goal_ml);
end $$;

create function public.update_member(p_code text, p_token uuid, p_name text, p_goal int, p_color text) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.members := public.require_member(p_code, p_token);
begin
  update public.members set name = btrim(p_name), goal_ml = p_goal, color = p_color where id = m.id;
  update public.drinks set goal_ml = p_goal where member_id = m.id and day = (now() at time zone m.tz)::date;
end $$;

-- p_message varsayılanlı: siteyi yenilememiş kişilerin eski çağrısı da çalışır
drop function public.send_nudge(text, uuid, uuid);
create function public.send_nudge(p_code text, p_token uuid, p_to uuid, p_message text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.members := public.require_member(p_code, p_token);
begin
  if p_to = m.id or not exists (select 1 from public.members where id = p_to and room_code = p_code)
    then raise exception 'bad_target'; end if;
  if exists (select 1 from public.nudges where from_id = m.id and to_id = p_to
              and created_at > now() - interval '1 minute')
    then raise exception 'too_fast'; end if;
  insert into public.nudges (from_id, to_id, message) values (m.id, p_to, nullif(btrim(p_message), ''));
end $$;

revoke execute on function public.hit_days, public.streak, public.update_member, public.send_nudge
  from public, anon, authenticated;
grant execute on function public.update_member, public.send_nudge to anon;

commit;
