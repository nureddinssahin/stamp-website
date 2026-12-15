-- SipSync: 004'ten sonra bir kez çalıştır. Mevcut kayıtları silmez.
-- Başka bir Supabase projesinde kullanırsan aşağıdaki kick_push içindeki adresi değiştir.
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;

begin;

-- Bildirim imza anahtarı: fonksiyon ilk çalışmada üretir, özel kısmını yalnızca service_role okur
create table public.push_keys (
  id boolean primary key default true check (id),
  public text not null,
  private text not null
);

create table public.push_subs (
  member_id uuid not null references public.members on delete cascade,
  -- Yalnızca gerçek bildirim servisleri: sunucumuz rastgele adreslere istek attırılamasın
  endpoint text not null check (char_length(endpoint) < 1000 and endpoint ~
    '^https://(fcm\.googleapis\.com|jmt17\.google\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)+push\.apple\.com|([a-z0-9-]+\.)+notify\.windows\.com)/'),
  p256dh text not null check (char_length(p256dh) < 200),
  auth text not null check (char_length(auth) < 100),
  every_min int check (every_min in (30, 60, 90, 120)),
  quiet_from time,
  quiet_to time,
  next_at timestamptz,
  primary key (member_id, endpoint)
);

-- Eski dürtmeler gönderilmiş sayılır
alter table public.nudges add column pushed boolean not null default true;
alter table public.nudges alter column pushed set default false;

alter table public.push_keys enable row level security;
alter table public.push_subs enable row level security;
revoke all on public.push_keys, public.push_subs from anon, authenticated;

create function public.is_quiet(p_from time, p_to time, p_tz text) returns boolean
language sql stable set search_path = '' as $$
  select coalesce(case when p_from <= p_to then t >= p_from and t < p_to else t >= p_from or t < p_to end, false)
  from (select (now() at time zone p_tz)::time as t) x
$$;

create function public.push_key() returns text
language sql stable security definer set search_path = '' as $$ select public from public.push_keys $$;

create function public.save_push(p_code text, p_token uuid, p_endpoint text, p_p256dh text, p_auth text,
  p_every int, p_quiet_from time, p_quiet_to time) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.members := public.require_member(p_code, p_token);
begin
  -- Cihaz birkaç odadaysa hatırlatma tek sefer gelsin: son açılan oda geçerli
  update public.push_subs set every_min = null, next_at = null where endpoint = p_endpoint and member_id <> m.id;
  insert into public.push_subs as s
  values (m.id, p_endpoint, p_p256dh, p_auth, p_every, p_quiet_from, p_quiet_to, now() + p_every * interval '1 minute')
  on conflict (member_id, endpoint) do update set
    p256dh = excluded.p256dh, auth = excluded.auth, every_min = excluded.every_min,
    quiet_from = excluded.quiet_from, quiet_to = excluded.quiet_to,
    next_at = case when s.every_min is distinct from excluded.every_min then excluded.next_at else s.next_at end;
  if (select count(*) from public.push_subs where member_id = m.id) > 10 then raise exception 'too_many'; end if;
end $$;

create function public.init_push_keys(p_public text, p_private text) returns jsonb
language plpgsql set search_path = '' as $$
begin
  insert into public.push_keys (public, private) values (p_public, p_private) on conflict do nothing;
  return (select jsonb_build_object('publicKey', k.public, 'privateKey', k.private) from public.push_keys k);
end $$;

-- Gönderilecekleri döndürür ve aynı anda işaretler: aynı bildirim iki kez gitmez
create function public.claim_push() returns table (endpoint text, p256dh text, auth text, title text, body text, code text)
language sql set search_path = '' as $$
  with n as (
    update public.nudges set pushed = true where not pushed returning from_id, to_id, message, created_at
  ), r as (
    update public.push_subs s set next_at = now() + s.every_min * interval '1 minute'
    from public.members m
    where m.id = s.member_id and s.next_at <= now() and not public.is_quiet(s.quiet_from, s.quiet_to, m.tz)
    returning s.endpoint, s.p256dh, s.auth, m.room_code
  )
  select s.endpoint, s.p256dh, s.auth, f.name || ' seni dürttü',
         coalesce(n.message, 'Bir bardak su içmeye ne dersin?'), m.room_code
  from n join public.members f on f.id = n.from_id
  join public.members m on m.id = n.to_id
  join public.push_subs s on s.member_id = m.id
  where n.created_at > now() - interval '10 minutes' and not public.is_quiet(s.quiet_from, s.quiet_to, m.tz)
  union all
  select r.endpoint, r.p256dh, r.auth, 'Su içme zamanı', 'Bir bardak su iç, sonra kaldığın yerden devam et.', r.room_code from r
$$;

create function public.drop_push(p_endpoint text) returns void
language sql set search_path = '' as $$ delete from public.push_subs where endpoint = p_endpoint $$;

create function public.kick_push() returns void
language sql security definer set search_path = '' as $$
  select net.http_post(url := 'https://jlsdvgrgvutyzvrxzwub.supabase.co/functions/v1/bright-responder', timeout_milliseconds := 10000)
$$;

create function public.on_nudge() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.kick_push();
  return null;
end $$;
create trigger on_nudge after insert on public.nudges for each row execute function public.on_nudge();

revoke execute on function public.is_quiet, public.push_key, public.save_push, public.init_push_keys,
  public.claim_push, public.drop_push, public.kick_push, public.on_nudge from public, anon, authenticated;
grant execute on function public.push_key, public.save_push to anon;
grant execute on function public.is_quiet, public.init_push_keys, public.claim_push, public.drop_push to service_role;
grant select, insert, update, delete on public.push_keys, public.push_subs to service_role;
grant select, update on public.nudges to service_role;
grant select on public.members to service_role;

-- Dakikada bir: yalnızca zamanı gelen hatırlatma varsa fonksiyonu çağır
select cron.schedule('sipsync-push', '* * * * *', $$
  select public.kick_push() where exists (
    select 1 from public.push_subs s join public.members m on m.id = s.member_id
    where s.next_at <= now() and not public.is_quiet(s.quiet_from, s.quiet_to, m.tz))
$$);

commit;
