-- SipSync: 009'dan sonra bir kez çalıştır. Mevcut kayıtları silmez, eski sayfa da çalışmaya devam eder.
begin;

-- Çay ve kahve hayvanı kendi rengiyle doldurur. null: su
alter table public.drinks add column kind text check (kind in ('cay', 'kahve'));

-- p_kind varsayılanlı: siteyi yenilememiş kişilerin eski çağrısı da çalışır
drop function public.add_water(text, uuid, int, boolean);
create function public.add_water(p_code text, p_token uuid, p_ml int, p_yesterday boolean default false, p_kind text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  m public.members := public.require_member(p_code, p_token);
  acc public.accounts;
  today date;
  had int;
  n int;
begin
  select * into acc from public.accounts where id = m.account_id;
  today := (now() at time zone acc.tz)::date;
  select coalesce(sum(ml), 0), count(*) into had, n from public.drinks
   where account_id = acc.id and day = case when p_yesterday then today - 1 else today end;
  -- 200 kayıt: 1 ml'lik binlerce kayıt odayı herkes için yavaşlatırdı
  if had + p_ml > 20000 or n >= 200 then raise exception 'daily_limit'; end if;
  if p_yesterday then
    insert into public.drinks (account_id, ml, kind, day, goal_ml) values (acc.id, p_ml, p_kind, today - 1, coalesce(
      (select goal_ml from public.drinks where account_id = acc.id and day = today - 1 order by id desc limit 1), acc.goal_ml));
    return;
  end if;
  insert into public.drinks (account_id, ml, kind, day, goal_ml) values (acc.id, p_ml, p_kind, today, acc.goal_ml);
  update public.push_subs set next_at = now() + every_min * interval '1 minute' where account_id = acc.id;

  -- Hedef şimdi doldu: hedefi dolmamış arkadaşlara günde bir kez haber ver (ortak oda birden fazlaysa da tek bildirim)
  if had < acc.goal_ml and had + p_ml >= acc.goal_ml and not exists (
    select 1 from public.nudges n join public.members f on f.id = n.from_id
    where f.account_id = acc.id and n.goal and (n.created_at at time zone acc.tz)::date = today)
  then
    insert into public.nudges (from_id, to_id, goal)
    select distinct on (o.account_id) f.id, o.id, true
    from public.members f join public.members o on o.room_code = f.room_code and o.account_id <> f.account_id
    join public.accounts a on a.id = o.account_id
    where f.account_id = acc.id and f.left_at is null and o.left_at is null
      and exists (select 1 from public.push_subs s where s.account_id = a.id)
      and a.goal_ml > (select coalesce(sum(d.ml), 0) from public.drinks d
        where d.account_id = a.id and d.day = (now() at time zone a.tz)::date)
    order by o.account_id, f.room_code = p_code desc;
  end if;
end $$;
revoke execute on function public.add_water from public, anon, authenticated;
grant execute on function public.add_water to anon;

-- Üyelere 'mix' (bugünkü çay ve kahve ml'si), akışa 'kind' eklendi; kalanı 009'daki gibi
create or replace function public.get_room(p_code text, p_token uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with p as (
    select m.id, m.account_id, m.created_at, m.left_at, coalesce(a.username, a.old_name) as name, a.goal_ml, a.color,
      (now() at time zone a.tz)::date as today, (m.created_at at time zone a.tz)::date as since,
      (m.left_at at time zone a.tz)::date as until
    from public.members m join public.accounts a on a.id = m.account_id where m.room_code = p_code
  ), me as (
    select p.* from p join public.sessions s on s.account_id = p.account_id
    where s.token_hash = public.hash_token(p_token) and p.left_at is null
  )
  select jsonb_build_object(
    'me', me.id,
    'name', r.name,
    'undo', (select d.day from public.drinks d where d.id = public.last_drink(me.account_id)),
    'founder', public.is_founder(r.code, me.id),
    'today', me.today,
    'members', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name, 'goal', p.goal_ml, 'color', p.color,
        'streak', public.streak(array(select public.hit_days(p.account_id)), p.today),
        'total', (select coalesce(sum(d.ml), 0) from public.drinks d where d.account_id = p.account_id and d.day = p.today),
        'mix', (select jsonb_object_agg(k.kind, k.ml) from (
          select d.kind, sum(d.ml) as ml from public.drinks d
          where d.account_id = p.account_id and d.day = p.today and d.kind is not null group by d.kind) k)
      ) order by p.created_at, p.id), '[]'::jsonb)
      from p where p.left_at is null),
    'streak', public.streak(array(select public.room_hit_days(r.code)), me.today),
    'feed', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', f.id, 'name', f.name, 'ml', f.ml, 'kind', f.kind, 'at', f.created_at, 'mine', f.member_id = me.id,
        'cheers', array(
          select x.name from public.cheers c join p x on x.id = c.member_id
          where c.drink_id = f.id order by c.created_at, c.member_id),
        'cheered', exists (select 1 from public.cheers c where c.drink_id = f.id and c.member_id = me.id)
      ) order by f.id desc), '[]'::jsonb)
      from (
        select d.id, p.id as member_id, p.name, d.ml, d.kind, d.created_at
        from public.drinks d join p on p.account_id = d.account_id
        where p.left_at is null and me.id is not null and d.day = p.today
        order by d.id desc limit 20) f),
    -- shortcut: son 30 gün gösterilir (hepsi saklanır); daha eskisi istenirse sayfalama ekle.
    'days', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'day', q.day,
        'gold', q.day in (select public.room_hit_days(r.code)),
        'members', (
          select jsonb_agg(jsonb_build_object('name', p.name, 'color', p.color,
            'goal', coalesce(t.goal, p.goal_ml), 'total', coalesce(t.total, 0)) order by p.created_at, p.id)
          from p cross join lateral (
            select sum(d.ml) as total, (array_agg(d.goal_ml order by d.id desc))[1] as goal
            from public.drinks d where d.account_id = p.account_id and d.day = q.day) t
          where p.since <= q.day and (p.until is null or p.until >= q.day))
      ) order by q.day desc), '[]'::jsonb)
      from (
        select distinct d.day from public.drinks d join p on p.account_id = d.account_id
        where d.day < me.today and p.since <= d.day and (p.until is null or p.until >= d.day)
        order by d.day desc limit 30) q),
    'nudge', (
      select jsonb_build_object('id', n.id, 'from', f.name, 'message', n.message)
      from public.nudges n join p f on f.id = n.from_id
      where n.to_id = me.id and not n.goal and n.created_at > now() - interval '1 hour'
      order by n.id desc limit 1))
  from public.rooms r left join me on true
  where r.code = p_code
$$;

commit;
