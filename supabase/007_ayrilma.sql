-- SipSync: 006'dan sonra bir kez çalıştır. Mevcut kayıtları silmez.
-- Ayrılan üye silinmez, işaretlenir: kalanların geçmişi ve altın rozetleri bozulmasın.
begin;

alter table public.members add column left_at timestamptz;

create or replace function public.require_member(p_code text, p_token uuid) returns public.members
language plpgsql set search_path = '' as $$
declare m public.members;
begin
  select * into m from public.members
   where room_code = p_code and token_hash = public.hash_token(p_token) and left_at is null for update;
  if not found then raise exception 'not_member'; end if;
  return m;
end $$;

-- Kurucu = odadaki en eski üye: kurucu ayrılırsa kuruculuk sıradakine geçer
create or replace function public.is_founder(p_code text, p_member uuid) returns boolean
language sql stable set search_path = '' as $$
  select coalesce(p_member = (
    select id from public.members where room_code = p_code and left_at is null order by created_at, id limit 1), false)
$$;

-- Ayrılmış biri aynı cihazdan katılırsa eski kaydıyla döner
create or replace function public.join_room(p_code text, p_name text, p_goal int, p_tz text, p_token uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare back uuid;
begin
  perform 1 from public.rooms where code = p_code for update;
  if not found then raise exception 'no_room'; end if;
  perform now() at time zone p_tz; -- geçersiz saat dilimi burada hata verir
  if (select count(*) from public.members where room_code = p_code and left_at is null) >= 20
    then raise exception 'room_full'; end if;
  update public.members set left_at = null, name = btrim(p_name), goal_ml = p_goal, tz = p_tz
   where room_code = p_code and token_hash = public.hash_token(p_token) and left_at is not null returning id into back;
  if back is not null then
    update public.drinks set goal_ml = p_goal where member_id = back and day = (now() at time zone p_tz)::date;
    return;
  end if;
  insert into public.members (room_code, token_hash, name, goal_ml, tz)
  values (p_code, public.hash_token(p_token), btrim(p_name), p_goal, p_tz)
  on conflict (room_code, token_hash) do nothing;
end $$;

create function public.leave_room(p_code text, p_token uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.members := public.require_member(p_code, p_token);
begin
  delete from public.push_subs where member_id = m.id;
  update public.members set left_at = now() where id = m.id;
end $$;

-- shortcut: ayrılıp dönen kişi, yokken geçen günlerde de odada sayılır; üç kişilik odada altın rozet
-- kaybettirirse giriş-çıkış dönemlerini ayrı tabloda tut.
create or replace function public.room_hit_days(p_code text) returns setof date
language sql stable set search_path = '' as $$
  with p as (
    select id, (created_at at time zone tz)::date as since, coalesce((left_at at time zone tz)::date, 'infinity') as until
    from public.members where room_code = p_code)
  select h.day from p cross join lateral public.hit_days(p.id) h(day)
  where h.day < p.until
  group by h.day having count(*) >= 2 and count(*) = (
    select count(*) from p x where x.since <= h.day and h.day < x.until)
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
      from public.members m where m.room_code = r.code and m.left_at is null),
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
        where m.room_code = r.code and m.left_at is null and me.id is not null and d.day = (now() at time zone m.tz)::date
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
          where m.room_code = r.code and (m.created_at at time zone m.tz)::date <= p.day
            and (m.left_at is null or (m.left_at at time zone m.tz)::date >= p.day))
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
  left join public.members me on me.room_code = r.code and me.token_hash = public.hash_token(p_token) and me.left_at is null
  where r.code = p_code
$$;

create or replace function public.send_nudge(p_code text, p_token uuid, p_to uuid, p_message text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.members := public.require_member(p_code, p_token);
begin
  if p_to = m.id or not exists (
    select 1 from public.members where id = p_to and room_code = p_code and left_at is null)
    then raise exception 'bad_target'; end if;
  if exists (select 1 from public.nudges where from_id = m.id and to_id = p_to
              and created_at > now() - interval '1 minute')
    then raise exception 'too_fast'; end if;
  insert into public.nudges (from_id, to_id, message) values (m.id, p_to, nullif(btrim(p_message), ''));
end $$;

revoke execute on function public.leave_room from public, anon, authenticated;
grant execute on function public.leave_room to anon;

commit;
