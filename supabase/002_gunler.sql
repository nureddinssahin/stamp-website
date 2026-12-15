-- SipSync: schema.sql'den sonra bir kez çalıştır. Mevcut veriye dokunmaz.
-- get_room'a bugünün tarihi, önceki günler ve kurucu bilgisi eklenir; kurucu odayı silebilir.

-- shortcut: kurucu = odaya ilk giren üye; "odadan çık" eklenirse rooms'a owner sütunu gerekir.
create function public.is_founder(p_code text, p_member uuid) returns boolean
language sql stable set search_path = '' as $$
  select coalesce(p_member = (
    select id from public.members where room_code = p_code order by created_at, id limit 1), false)
$$;

create or replace function public.get_room(p_code text, p_token uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'me', me.id,
    'founder', public.is_founder(r.code, me.id),
    'today', (now() at time zone me.tz)::date,
    'members', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', m.id, 'name', m.name, 'goal', m.goal_ml,
        'total', (select coalesce(sum(d.ml), 0) from public.drinks d
                   where d.member_id = m.id and d.day = (now() at time zone m.tz)::date)
      ) order by m.created_at, m.id), '[]'::jsonb)
      from public.members m where m.room_code = r.code),
    -- shortcut: son 30 gün gösterilir (hepsi saklanır); daha eskisi istenirse sayfalama ekle.
    'days', (
      select coalesce(jsonb_agg(jsonb_build_object('day', p.day, 'members', (
        select jsonb_agg(jsonb_build_object(
          'name', m.name, 'goal', m.goal_ml,
          'total', (select coalesce(sum(d.ml), 0) from public.drinks d where d.member_id = m.id and d.day = p.day)
        ) order by m.created_at, m.id)
        from public.members m
        where m.room_code = r.code and (m.created_at at time zone m.tz)::date <= p.day
      )) order by p.day desc), '[]'::jsonb)
      from (
        select distinct d.day from public.drinks d join public.members m on m.id = d.member_id
        where m.room_code = r.code and d.day < (now() at time zone me.tz)::date
        order by d.day desc limit 30) p),
    'nudge', (
      select jsonb_build_object('id', n.id, 'from', f.name)
      from public.nudges n join public.members f on f.id = n.from_id
      where n.to_id = me.id and n.created_at > now() - interval '1 hour'
      order by n.id desc limit 1))
  from public.rooms r
  left join public.members me on me.room_code = r.code and me.token_hash = public.hash_token(p_token)
  where r.code = p_code
$$;

create function public.delete_room(p_code text, p_token uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.members := public.require_member(p_code, p_token);
begin
  if not public.is_founder(p_code, m.id) then raise exception 'not_founder'; end if;
  delete from public.rooms where code = p_code; -- üyeler, içilenler ve dürtmeler de silinir
end $$;

revoke execute on function public.is_founder, public.delete_room from public, anon, authenticated;
grant execute on function public.delete_room to anon;
