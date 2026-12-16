-- SipSync: 007'den sonra bir kez çalıştır. Mevcut kayıtları silmez.
-- Mevcut her cihaz kimliği, kullanıcı adı olmayan bir hesaba dönüşür; kişi kullanıcı adı ve şifre belirleyince
-- hesap onun olur. Su artık odaya değil hesaba yazılır, bütün odalarda ortaktır.
create extension if not exists pgcrypto with schema extensions;

begin;

-- Büyük/küçük harf ve ı/i farkı ayrı kullanıcı adı sayılmaz
create function public.user_key(p_name text) returns text
language sql immutable set search_path = '' as $$
  select translate(normalize(btrim(p_name), NFC),
    'ABCDEFGHIJKLMNOPQRSTUVWXYZÇĞİÖŞÜı', 'abcdefghijklmnopqrstuvwxyzçğiöşüi')
$$;

create table public.accounts (
  id uuid primary key default gen_random_uuid(),
  username text check (username ~ '^[a-zA-Z0-9çğıöşüÇĞİÖŞÜ_.]{3,20}$'),
  old_name text, -- hesap sistemi gelmeden önceki ad, kullanıcı adı belirlenene kadar görünür
  pass_hash text,
  recovery_hash bytea,
  goal_ml int not null default 2500 check (goal_ml between 250 and 10000),
  color text not null default 'mavi' check (color in ('mavi', 'turkuaz', 'yesil', 'mor', 'pembe', 'turuncu')),
  tz text not null,
  fails int not null default 0,
  failed_at timestamptz,
  created_at timestamptz not null default now(),
  check ((username is null) = (pass_hash is null))
);
create unique index accounts_username on public.accounts (public.user_key(username));

create table public.sessions (
  token_hash bytea primary key,
  account_id uuid not null references public.accounts on delete cascade,
  created_at timestamptz not null default now()
);
create index on public.sessions (account_id);

alter table public.accounts enable row level security;
alter table public.sessions enable row level security;
revoke all on public.accounts, public.sessions from anon, authenticated;

-- ---------- Mevcut kayıtları taşı ----------

with t as materialized (
  select distinct on (token_hash) gen_random_uuid() as id, token_hash, name, goal_ml, color, tz
  from public.members order by token_hash, created_at desc
), a as (
  insert into public.accounts (id, old_name, goal_ml, color, tz) select id, name, goal_ml, color, tz from t
)
insert into public.sessions (token_hash, account_id) select token_hash, id from t;

alter table public.members add column account_id uuid references public.accounts on delete cascade;
update public.members m set account_id = s.account_id from public.sessions s where s.token_hash = m.token_hash;
alter table public.members alter column account_id set not null;

alter table public.drinks add column account_id uuid references public.accounts on delete cascade;
update public.drinks d set account_id = m.account_id from public.members m where m.id = d.member_id;
alter table public.drinks alter column account_id set not null;
alter table public.drinks drop column member_id;
create index on public.drinks (account_id, day);

alter table public.push_subs add column account_id uuid references public.accounts on delete cascade;
update public.push_subs p set account_id = m.account_id from public.members m where m.id = p.member_id;
delete from public.push_subs a using public.push_subs b
 where a.account_id = b.account_id and a.endpoint = b.endpoint
   and (b.every_min is not null, b.member_id) > (a.every_min is not null, a.member_id);
alter table public.push_subs drop column member_id;
alter table public.push_subs add primary key (account_id, endpoint);

alter table public.members drop column token_hash, drop column name, drop column goal_ml, drop column color, drop column tz;
alter table public.members add unique (room_code, account_id);

-- ---------- Giriş ----------

-- Şifreyi kaydeder, yeni kurtarma kodu üretip döndürür (kodun yalnızca özeti saklanır)
create function public.set_password(p_account uuid, p_password text) returns text
language plpgsql set search_path = '' as $$
declare raw text := encode(extensions.gen_random_bytes(8), 'hex');
begin
  -- bcrypt 72 bayttan sonrasını yok sayar
  if p_password is null or char_length(p_password) < 8 or octet_length(p_password) > 72 then raise exception 'bad_password'; end if;
  update public.accounts set pass_hash = extensions.crypt(p_password, extensions.gen_salt('bf', 10)),
    recovery_hash = sha256(convert_to(raw, 'UTF8')), fails = 0, failed_at = null
  where id = p_account;
  return substr(raw, 1, 4) || '-' || substr(raw, 5, 4) || '-' || substr(raw, 9, 4) || '-' || substr(raw, 13, 4);
end $$;

-- Cihazı hesaba bağlar. Cihazda kullanıcı adı olmayan eski bir hesap varsa kayıtlarını bu hesaba katar.
create function public.open_session(p_account uuid, p_token uuid) returns void
language plpgsql set search_path = '' as $$
declare old uuid;
begin
  select a.id into old from public.sessions s join public.accounts a on a.id = s.account_id
   where s.token_hash = public.hash_token(p_token) and a.username is null and a.id <> p_account for update of a;
  if old is not null then
    update public.drinks set account_id = p_account where account_id = old;
    update public.members m set account_id = p_account where m.account_id = old
      and not exists (select 1 from public.members x where x.room_code = m.room_code and x.account_id = p_account);
    delete from public.accounts where id = old;
  end if;
  insert into public.sessions (token_hash, account_id) values (public.hash_token(p_token), p_account)
  on conflict (token_hash) do update set account_id = excluded.account_id;
end $$;

create function public.register(p_username text, p_password text, p_tz text, p_token uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  acc public.accounts;
  uname text := normalize(btrim(p_username), NFC);
  recovery text;
begin
  perform now() at time zone p_tz; -- geçersiz saat dilimi burada hata verir
  if uname is null or uname !~ '^[a-zA-Z0-9çğıöşüÇĞİÖŞÜ_.]{3,20}$' then raise exception 'bad_username'; end if;
  if exists (select 1 from public.accounts where public.user_key(username) = public.user_key(uname)) then raise exception 'taken'; end if;
  select a.* into acc from public.sessions s join public.accounts a on a.id = s.account_id
   where s.token_hash = public.hash_token(p_token) for update of a;
  if acc.username is not null then raise exception 'already'; end if;
  if acc.id is null then
    insert into public.accounts (tz) values (p_tz) returning * into acc;
    perform public.open_session(acc.id, p_token);
  end if;
  -- Kullanıcı adı ile şifre birlikte yazılmalı (tablo kuralı); gerçek şifreyi hemen ardından set_password yazar
  update public.accounts set username = uname, pass_hash = '', tz = p_tz where id = acc.id;
  recovery := public.set_password(acc.id, p_password);
  return recovery;
exception when unique_violation then raise exception 'taken'; -- aynı anda iki kayıt
end $$;

-- Yanlış denemede hata FIRLATMAZ: fırlatsa deneme sayacı da geri alınırdı
create function public.login(p_username text, p_password text, p_tz text, p_token uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare acc public.accounts;
begin
  perform now() at time zone p_tz;
  if p_token is null then raise exception 'no_session'; end if;
  select * into acc from public.accounts where public.user_key(username) = public.user_key(p_username) for update;
  if not found then return 'bad'; end if;
  if acc.fails >= 10 and acc.failed_at > now() - interval '15 minutes' then return 'locked'; end if;
  if acc.pass_hash is distinct from extensions.crypt(p_password, acc.pass_hash) then
    update public.accounts set failed_at = now(),
      fails = case when failed_at > now() - interval '15 minutes' then fails + 1 else 1 end where id = acc.id;
    return 'bad';
  end if;
  update public.accounts set fails = 0, failed_at = null, tz = p_tz where id = acc.id;
  perform public.open_session(acc.id, p_token);
  return 'ok';
end $$;

-- Kurtarma koduyla yeni şifre: diğer bütün cihazlardan çıkar, yeni kod verir
create function public.reset_password(p_username text, p_code text, p_password text, p_token uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare acc public.accounts; recovery text;
begin
  if p_token is null then raise exception 'no_session'; end if;
  select * into acc from public.accounts where public.user_key(username) = public.user_key(p_username) for update;
  if not found then return '{"status": "bad"}'; end if;
  if acc.fails >= 10 and acc.failed_at > now() - interval '15 minutes' then return '{"status": "locked"}'; end if;
  if acc.recovery_hash is distinct from
     sha256(convert_to(regexp_replace(lower(p_code), '[^0-9a-f]', '', 'g'), 'UTF8')) then
    update public.accounts set failed_at = now(),
      fails = case when failed_at > now() - interval '15 minutes' then fails + 1 else 1 end where id = acc.id;
    return '{"status": "bad"}';
  end if;
  recovery := public.set_password(acc.id, p_password);
  delete from public.sessions where account_id = acc.id;
  delete from public.push_subs where account_id = acc.id;
  perform public.open_session(acc.id, p_token);
  return jsonb_build_object('status', 'ok', 'recovery', recovery);
end $$;

-- Token bir hesaba ait değilse hata verir
create function public.require_account(p_token uuid) returns public.accounts
language plpgsql set search_path = '' as $$
declare acc public.accounts;
begin
  select a.* into acc from public.sessions s join public.accounts a on a.id = s.account_id
   where s.token_hash = public.hash_token(p_token) and a.username is not null for update of a;
  if not found then raise exception 'no_session'; end if;
  return acc;
end $$;

create function public.change_password(p_password text, p_token uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare acc public.accounts := public.require_account(p_token);
begin
  delete from public.sessions where account_id = acc.id and token_hash <> public.hash_token(p_token);
  delete from public.push_subs where account_id = acc.id; -- bu cihaz odaya girince yeniden kaydolur
  return public.set_password(acc.id, p_password);
end $$;

create function public.logout(p_endpoint text, p_token uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare acc public.accounts := public.require_account(p_token);
begin
  delete from public.push_subs where account_id = acc.id and endpoint = p_endpoint;
  delete from public.sessions where token_hash = public.hash_token(p_token);
end $$;

-- ---------- Seri ve rozet (artık hesaba ait) ----------

drop function public.badges(text, uuid);
drop function public.hit_days(uuid);
create function public.hit_days(p_account uuid) returns setof date
language sql stable set search_path = '' as $$
  select day from public.drinks where account_id = p_account
  group by day having sum(ml) >= (array_agg(goal_ml order by id desc))[1]
$$;

-- shortcut: ayrılıp dönen kişi, yokken geçen günlerde de odada sayılır; üç kişilik odada altın rozet
-- kaybettirirse giriş-çıkış dönemlerini ayrı tabloda tut.
create or replace function public.room_hit_days(p_code text) returns setof date
language sql stable set search_path = '' as $$
  with p as (
    select m.account_id, (m.created_at at time zone a.tz)::date as since,
      coalesce((m.left_at at time zone a.tz)::date, 'infinity') as until
    from public.members m join public.accounts a on a.id = m.account_id where m.room_code = p_code)
  select h.day from p cross join lateral public.hit_days(p.account_id) h(day)
  where p.since <= h.day and h.day < p.until
  group by h.day having count(*) >= 2 and count(*) = (
    select count(*) from p x where x.since <= h.day and h.day < x.until)
$$;

create function public.badges(p_account uuid) returns jsonb
language sql stable set search_path = '' as $$
  with gold as (
    select distinct g.day from public.members m join public.accounts a on a.id = m.account_id
    cross join lateral public.room_hit_days(m.room_code) g(day)
    where m.account_id = p_account and (m.created_at at time zone a.tz)::date <= g.day
      and (m.left_at is null or g.day < (m.left_at at time zone a.tz)::date))
  select coalesce(jsonb_object_agg(dow, jsonb_build_object('n', n, 'gold', golds)), '{}'::jsonb) from (
    select extract(dow from h.day)::int as dow, count(*) as n, count(g.day) as golds
    from public.hit_days(p_account) h(day) left join gold g on g.day = h.day group by 1) x
$$;

-- ---------- Profil ----------

-- Oturum yoksa null. username null ise kişi henüz hesabını oluşturmamış eski kullanıcıdır.
create function public.get_profile(p_token uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'username', a.username, 'oldName', a.old_name, 'goal', a.goal_ml, 'color', a.color,
    'streak', public.streak(array(select public.hit_days(a.id)), (now() at time zone a.tz)::date),
    'best', public.best_streak(array(select public.hit_days(a.id))),
    'badges', public.badges(a.id),
    'rooms', (
      select coalesce(jsonb_agg(jsonb_build_object('code', m.room_code, 'names', array(
        select coalesce(x.username, x.old_name) from public.members o join public.accounts x on x.id = o.account_id
        where o.room_code = m.room_code and o.left_at is null and x.id <> a.id order by o.created_at)
      ) order by m.created_at), '[]'::jsonb)
      from public.members m where m.account_id = a.id and m.left_at is null))
  from public.sessions s join public.accounts a on a.id = s.account_id
  where s.token_hash = public.hash_token(p_token)
$$;

create function public.update_profile(p_goal int, p_color text, p_token uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare acc public.accounts := public.require_account(p_token);
begin
  update public.accounts set goal_ml = p_goal, color = p_color where id = acc.id;
  update public.drinks set goal_ml = p_goal where account_id = acc.id and day = (now() at time zone acc.tz)::date;
end $$;
drop function public.update_member(text, uuid, text, int, text);

-- ---------- Oda ----------

create or replace function public.require_member(p_code text, p_token uuid) returns public.members
language plpgsql set search_path = '' as $$
declare m public.members;
begin
  select x.* into m from public.sessions s join public.accounts a on a.id = s.account_id
    join public.members x on x.account_id = a.id
   where s.token_hash = public.hash_token(p_token) and x.room_code = p_code and x.left_at is null for update of a, x;
  if not found then raise exception 'not_member'; end if;
  return m;
end $$;

drop function public.join_room(text, text, int, text, uuid);
create function public.join_room(p_code text, p_token uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare acc public.accounts := public.require_account(p_token);
begin
  perform 1 from public.rooms where code = p_code for update;
  if not found then raise exception 'no_room'; end if;
  if (select count(*) from public.members where room_code = p_code and left_at is null) >= 20
    then raise exception 'room_full'; end if;
  insert into public.members (room_code, account_id) values (p_code, acc.id)
  on conflict (room_code, account_id) do update set left_at = null; -- ayrılmışsa eski kaydıyla döner
end $$;

drop function public.create_room(text, int, text, uuid);
create function public.create_room(p_token uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare c text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 12); -- 48 bit: tahmin edilemez
begin
  c := substr(c, 1, 4) || '-' || substr(c, 5, 4) || '-' || substr(c, 9, 4);
  insert into public.rooms (code) values (c);
  perform public.join_room(c, p_token);
  return c;
end $$;

create or replace function public.leave_room(p_code text, p_token uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.members := public.require_member(p_code, p_token);
begin
  update public.members set left_at = now() where id = m.id;
end $$;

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
    'founder', public.is_founder(r.code, me.id),
    'today', me.today,
    'members', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name, 'goal', p.goal_ml, 'color', p.color,
        'streak', public.streak(array(select public.hit_days(p.account_id)), p.today),
        'total', (select coalesce(sum(d.ml), 0) from public.drinks d where d.account_id = p.account_id and d.day = p.today)
      ) order by p.created_at, p.id), '[]'::jsonb)
      from p where p.left_at is null),
    'streak', public.streak(array(select public.room_hit_days(r.code)), me.today),
    'feed', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', f.id, 'name', f.name, 'ml', f.ml, 'at', f.created_at, 'mine', f.member_id = me.id,
        'cheers', array(
          select x.name from public.cheers c join p x on x.id = c.member_id
          where c.drink_id = f.id order by c.created_at, c.member_id),
        'cheered', exists (select 1 from public.cheers c where c.drink_id = f.id and c.member_id = me.id)
      ) order by f.id desc), '[]'::jsonb)
      from (
        select d.id, p.id as member_id, p.name, d.ml, d.created_at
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
      where n.to_id = me.id and n.created_at > now() - interval '1 hour'
      order by n.id desc limit 1))
  from public.rooms r left join me on true
  where r.code = p_code
$$;

-- ---------- Su ----------

create or replace function public.add_water(p_code text, p_token uuid, p_ml int) returns void
language plpgsql security definer set search_path = '' as $$
declare
  m public.members := public.require_member(p_code, p_token);
  acc public.accounts;
  today date;
begin
  select * into acc from public.accounts where id = m.account_id;
  today := (now() at time zone acc.tz)::date;
  if (select coalesce(sum(ml), 0) from public.drinks where account_id = acc.id and day = today) + p_ml > 20000
    then raise exception 'daily_limit'; end if;
  insert into public.drinks (account_id, ml, day, goal_ml) values (acc.id, p_ml, today, acc.goal_ml);
  update public.push_subs set next_at = now() + every_min * interval '1 minute' where account_id = acc.id;
end $$;

create or replace function public.undo_water(p_code text, p_token uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.members := public.require_member(p_code, p_token);
begin
  delete from public.drinks where id = (
    select max(d.id) from public.drinks d join public.accounts a on a.id = d.account_id
     where a.id = m.account_id and d.day = (now() at time zone a.tz)::date);
end $$;

create or replace function public.send_cheer(p_code text, p_token uuid, p_drink bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.members := public.require_member(p_code, p_token);
begin
  if not exists (
    select 1 from public.drinks d join public.members o on o.account_id = d.account_id
    where d.id = p_drink and o.room_code = p_code and o.left_at is null and o.id <> m.id)
    then raise exception 'bad_target'; end if;
  insert into public.cheers (drink_id, member_id) values (p_drink, m.id) on conflict do nothing;
end $$;

-- ---------- Bildirim ----------

create or replace function public.save_push(p_code text, p_token uuid, p_endpoint text, p_p256dh text, p_auth text,
  p_every int, p_quiet_from time, p_quiet_to time) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.members := public.require_member(p_code, p_token);
begin
  delete from public.push_subs where endpoint = p_endpoint and account_id <> m.account_id; -- cihazda hesap değişmiş
  insert into public.push_subs as s (account_id, endpoint, p256dh, auth, every_min, quiet_from, quiet_to, next_at)
  values (m.account_id, p_endpoint, p_p256dh, p_auth, p_every, p_quiet_from, p_quiet_to, now() + p_every * interval '1 minute')
  on conflict (account_id, endpoint) do update set
    p256dh = excluded.p256dh, auth = excluded.auth, every_min = excluded.every_min,
    quiet_from = excluded.quiet_from, quiet_to = excluded.quiet_to,
    next_at = case when s.every_min is distinct from excluded.every_min then excluded.next_at else s.next_at end;
  if (select count(*) from public.push_subs where account_id = m.account_id) > 10 then raise exception 'too_many'; end if;
end $$;

create or replace function public.claim_push() returns table (endpoint text, p256dh text, auth text, title text, body text, code text)
language sql set search_path = '' as $$
  with n as (
    update public.nudges set pushed = true where not pushed returning from_id, to_id, message, created_at
  ), r as (
    -- Hedef dolduysa da sayaç ilerler: yoksa hatırlatma gece yarısı birikmiş olarak gelirdi
    update public.push_subs s set next_at = now() + s.every_min * interval '1 minute'
    from public.accounts a
    where a.id = s.account_id and s.next_at <= now() and not public.is_quiet(s.quiet_from, s.quiet_to, a.tz)
    returning s.endpoint, s.p256dh, s.auth, a.goal_ml > (
      select coalesce(sum(d.ml), 0) from public.drinks d
      where d.account_id = a.id and d.day = (now() at time zone a.tz)::date) as thirsty
  )
  select s.endpoint, s.p256dh, s.auth, coalesce(fa.username, fa.old_name) || ' seni dürttü',
         coalesce(n.message, 'Bir bardak su içmeye ne dersin?'), t.room_code
  from n join public.members f on f.id = n.from_id join public.accounts fa on fa.id = f.account_id
  join public.members t on t.id = n.to_id join public.accounts ta on ta.id = t.account_id
  join public.push_subs s on s.account_id = ta.id
  where n.created_at > now() - interval '10 minutes' and not public.is_quiet(s.quiet_from, s.quiet_to, ta.tz)
  union all
  select r.endpoint, r.p256dh, r.auth, 'Su içme zamanı', 'Bir bardak su iç, sonra kaldığın yerden devam et.', null
  from r where r.thirsty
$$;

select cron.schedule('sipsync-push', '* * * * *', $$
  select public.kick_push() where exists (
    select 1 from public.push_subs s join public.accounts a on a.id = s.account_id
    where s.next_at <= now() and not public.is_quiet(s.quiet_from, s.quiet_to, a.tz))
$$);

revoke execute on function public.user_key, public.set_password, public.open_session, public.register, public.login,
  public.reset_password, public.require_account, public.change_password, public.logout, public.hit_days, public.badges,
  public.get_profile, public.update_profile, public.join_room, public.create_room from public, anon, authenticated;
grant execute on function public.register, public.login, public.reset_password, public.change_password, public.logout,
  public.get_profile, public.update_profile, public.join_room, public.create_room to anon;
grant select on public.accounts to service_role;

commit;
