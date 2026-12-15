-- SipSync: 005'ten sonra bir kez çalıştır. Mevcut kayıtları silmez.
begin;

-- Su eklenince hatırlatma sayacı baştan başlar
create or replace function public.add_water(p_code text, p_token uuid, p_ml int) returns void
language plpgsql security definer set search_path = '' as $$
declare
  m public.members := public.require_member(p_code, p_token);
  today date := (now() at time zone m.tz)::date;
begin
  if (select coalesce(sum(ml), 0) from public.drinks where member_id = m.id and day = today) + p_ml > 20000
    then raise exception 'daily_limit'; end if;
  insert into public.drinks (member_id, ml, day, goal_ml) values (m.id, p_ml, today, m.goal_ml);
  update public.push_subs set next_at = now() + every_min * interval '1 minute' where member_id = m.id;
end $$;

create or replace function public.claim_push() returns table (endpoint text, p256dh text, auth text, title text, body text, code text)
language sql set search_path = '' as $$
  with n as (
    update public.nudges set pushed = true where not pushed returning from_id, to_id, message, created_at
  ), r as (
    -- Hedef dolduysa da sayaç ilerler: yoksa hatırlatma gece yarısı birikmiş olarak gelirdi
    update public.push_subs s set next_at = now() + s.every_min * interval '1 minute'
    from public.members m
    where m.id = s.member_id and s.next_at <= now() and not public.is_quiet(s.quiet_from, s.quiet_to, m.tz)
    returning s.endpoint, s.p256dh, s.auth, m.room_code, m.goal_ml > (
      select coalesce(sum(d.ml), 0) from public.drinks d
      where d.member_id = m.id and d.day = (now() at time zone m.tz)::date) as thirsty
  )
  select s.endpoint, s.p256dh, s.auth, f.name || ' seni dürttü',
         coalesce(n.message, 'Bir bardak su içmeye ne dersin?'), m.room_code
  from n join public.members f on f.id = n.from_id
  join public.members m on m.id = n.to_id
  join public.push_subs s on s.member_id = m.id
  where n.created_at > now() - interval '10 minutes' and not public.is_quiet(s.quiet_from, s.quiet_to, m.tz)
  union all
  select r.endpoint, r.p256dh, r.auth, 'Su içme zamanı', 'Bir bardak su iç, sonra kaldığın yerden devam et.', r.room_code
  from r where r.thirsty
$$;

grant select on public.drinks to service_role;

commit;
