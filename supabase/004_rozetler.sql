-- SipSync: 003'ten sonra bir kez çalıştır. Mevcut kayıtları silmez.
-- Rozetler ayrıca saklanmaz: hedefin tutturulduğu günlerden hesaplanır, eski günler de sayılır.
begin;

create table public.cheers (
  drink_id bigint not null references public.drinks on delete cascade,
  member_id uuid not null references public.members on delete cascade,
  created_at timestamptz not null default now(),
  primary key (drink_id, member_id)
);
alter table public.cheers enable row level security;
revoke all on public.cheers from anon, authenticated;

-- O gün odada olan herkesin (en az iki kişi) hedefini tutturduğu günler: ortak seri ve altın rozet
create function public.room_hit_days(p_code text) returns setof date
language sql stable set search_path = '' as $$
  select h.day from public.members m cross join lateral public.hit_days(m.id) h(day)
  where m.room_code = p_code
  group by h.day having count(*) >= 2 and count(*) = (
    select count(*) from public.members x
    where x.room_code = p_code and (x.created_at at time zone x.tz)::date <= h.day)
$$;

create function public.best_streak(p_days date[]) returns int
language sql immutable set search_path = '' as $$
  select coalesce(max(n), 0)::int from (
    select count(*) as n from (
      select d - (row_number() over (order by d))::int as grp from unnest(p_days) d) x
    group by grp) y
$$;

-- {"1": {"n": 4, "gold": 2}}: haftanın gününe (0 = Pazar) göre rozet sayısı
create function public.badges(p_code text, p_member uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_object_agg(dow, jsonb_build_object('n', n, 'gold', gold)), '{}'::jsonb) from (
    select extract(dow from h.day)::int as dow, count(*) as n, count(g.day) as gold
    from public.hit_days(p_member) h(day)
    left join public.room_hit_days(p_code) g(day) on g.day = h.day
    group by 1) x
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
    'streak', public.streak(array(select public.room_hit_days(r.code)), (now() at time zone me.tz)::date),
    'best', public.best_streak(array(select public.hit_days(me.id))),
    'badges', public.badges(r.code, me.id),
    'feed', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', f.id, 'name', f.name, 'ml', f.ml, 'at', f.created_at, 'mine', f.member_id = me.id,
        'cheers', array(
          select x.name from public.cheers c join public.members x on x.id = c.member_id
          where c.drink_id = f.id order by c.created_at, c.member_id),
        'cheered', exists (select 1 from public.cheers c where c.drink_id = f.id and c.member_id = me.id)
      ) order by f.id desc), '[]'::jsonb)
      from (
        select d.id, d.member_id, m.name, d.ml, d.created_at
        from public.drinks d join public.members m on m.id = d.member_id
        where m.room_code = r.code and me.id is not null and d.day = (now() at time zone m.tz)::date
        order by d.id desc limit 20) f),
    -- shortcut: son 30 gün gösterilir (hepsi saklanır); daha eskisi istenirse sayfalama ekle.
    'days', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'day', p.day,
        'gold', p.day in (select public.room_hit_days(r.code)),
        'members', (
          select jsonb_agg(jsonb_build_object('name', m.name, 'color', m.color,
            'goal', coalesce(t.goal, m.goal_ml), 'total', coalesce(t.total, 0)) order by m.created_at, m.id)
          from public.members m
          cross join lateral (
            select sum(d.ml) as total, (array_agg(d.goal_ml order by d.id desc))[1] as goal
            from public.drinks d where d.member_id = m.id and d.day = p.day) t
          where m.room_code = r.code and (m.created_at at time zone m.tz)::date <= p.day)
      ) order by p.day desc), '[]'::jsonb)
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

create function public.send_cheer(p_code text, p_token uuid, p_drink bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.members := public.require_member(p_code, p_token);
begin
  if not exists (
    select 1 from public.drinks d join public.members o on o.id = d.member_id
    where d.id = p_drink and o.room_code = p_code and o.id <> m.id)
    then raise exception 'bad_target'; end if;
  insert into public.cheers (drink_id, member_id) values (p_drink, m.id) on conflict do nothing;
end $$;

revoke execute on function public.room_hit_days, public.best_streak, public.badges, public.send_cheer
  from public, anon, authenticated;
grant execute on function public.send_cheer to anon;

commit;
