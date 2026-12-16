-- SipSync: 008'den sonra bir kez çalıştır. Mevcut kayıtları silmez. Siteyi yenilemeden önce de güvenle çalışır,
-- yalnızca eski sayfadaki "Şifre değiştir" sayfa yenilenene kadar hata verir.
begin;

revoke all on all sequences in schema public from anon, authenticated;

alter table public.rooms add column name text check (char_length(name) between 1 and 30);
-- goal: kişi dürtmedi, hedefini tamamladı; yalnızca telefona bildirim olarak gider
alter table public.nudges add column goal boolean not null default false;

-- ---------- Son 14 gün ve arkadaş profili ----------

-- p_since: arkadaş odaya katılmadan önceki günler verilmez
create function public.two_weeks(p_account uuid, p_since date default '-infinity') returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_agg(jsonb_build_object('day', q.day, 'total', coalesce(t.total, 0), 'goal', coalesce(t.goal, a.goal_ml)) order by q.day)
  from public.accounts a
  cross join lateral (select (now() at time zone a.tz)::date - n as day from generate_series(0, 13) n) q
  cross join lateral (
    select sum(d.ml) as total, (array_agg(d.goal_ml order by d.id desc))[1] as goal
    from public.drinks d where d.account_id = a.id and d.day = q.day) t
  where a.id = p_account and q.day >= p_since
$$;

create or replace function public.get_profile(p_token uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'username', a.username, 'oldName', a.old_name, 'goal', a.goal_ml, 'color', a.color,
    'streak', public.streak(array(select public.hit_days(a.id)), (now() at time zone a.tz)::date),
    'best', public.best_streak(array(select public.hit_days(a.id))),
    'badges', public.badges(a.id),
    'week', public.two_weeks(a.id),
    'rooms', (
      select coalesce(jsonb_agg(jsonb_build_object('code', m.room_code,
        'name', (select r.name from public.rooms r where r.code = m.room_code), 'names', array(
        select coalesce(x.username, x.old_name) from public.members o join public.accounts x on x.id = o.account_id
        where o.room_code = m.room_code and o.left_at is null and x.id <> a.id order by o.created_at)
      ) order by m.created_at), '[]'::jsonb)
      from public.members m where m.account_id = a.id and m.left_at is null))
  from public.sessions s join public.accounts a on a.id = s.account_id
  where s.token_hash = public.hash_token(p_token)
$$;

-- Yalnızca aynı odadaki kişiler birbirinin profilini görür
create function public.get_friend(p_code text, p_member uuid, p_token uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  m public.members := public.require_member(p_code, p_token);
  a public.accounts;
  joined timestamptz;
begin
  select x.* into a from public.members o join public.accounts x on x.id = o.account_id
   where o.id = p_member and o.room_code = m.room_code and o.left_at is null;
  if not found then raise exception 'bad_target'; end if;
  select created_at into joined from public.members where id = p_member;
  return jsonb_build_object('name', coalesce(a.username, a.old_name), 'color', a.color,
    'streak', public.streak(array(select public.hit_days(a.id)), (now() at time zone a.tz)::date),
    'best', public.best_streak(array(select public.hit_days(a.id))),
    'badges', public.badges(a.id), 'week', public.two_weeks(a.id, (joined at time zone a.tz)::date));
end $$;

-- ---------- Hesap ----------

-- Postgres 'X-167' gibi uydurma dilimleri de kabul eder, bunlarla sahte gün kazanılırdı
create function public.require_tz(p_tz text) returns void
language plpgsql stable set search_path = '' as $$
begin
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = p_tz) then raise exception 'bad_tz'; end if;
end $$;
update public.accounts set tz = 'Europe/Istanbul' where tz not in (select name from pg_catalog.pg_timezone_names);

-- Yanlış şifrede hata FIRLATMAZ, 'bad' döner: fırlatsa deneme sayacı da geri alınırdı. Satır önceden kilitlenmiş olmalı.
create function public.check_password(acc public.accounts, p_password text) returns text
language plpgsql set search_path = '' as $$
begin
  if acc.fails >= 10 and acc.failed_at > now() - interval '15 minutes' then return 'locked'; end if;
  if acc.pass_hash is distinct from extensions.crypt(p_password, acc.pass_hash) then
    update public.accounts set failed_at = now(),
      fails = case when failed_at > now() - interval '15 minutes' then fails + 1 else 1 end where id = acc.id;
    return 'bad';
  end if;
  return 'ok';
end $$;

-- Cihazı hesaba bağlar. Cihazda kullanıcı adı olmayan eski bir hesap varsa kayıtlarını bu hesaba katar.
-- p_new: sitenin ürettiği yeni oturum anahtarı. Eskisi (p_token) kopyalanmış olabilir, artık geçmez.
-- Siteyi yenilememiş kişi p_new göndermez, onda eski anahtar kalır.
drop function public.open_session(uuid, uuid);
create function public.open_session(p_account uuid, p_token uuid, p_new uuid) returns void
language plpgsql set search_path = '' as $$
declare
  old uuid;
  fresh bytea := public.hash_token(coalesce(p_new, p_token));
begin
  select a.id into old from public.sessions s join public.accounts a on a.id = s.account_id
   where s.token_hash = public.hash_token(p_token) and a.username is null and a.id <> p_account for update of a;
  if old is not null then
    update public.drinks set account_id = p_account where account_id = old;
    -- İkisi de aynı odadaysa tek üyelik kalır: ilk katılma tarihi korunur, biri odadaysa kişi odadadır
    update public.members x set created_at = least(x.created_at, m.created_at),
      left_at = case when x.left_at is not null and m.left_at is not null then greatest(x.left_at, m.left_at) end
    from public.members m where m.account_id = old and x.account_id = p_account and x.room_code = m.room_code;
    update public.members m set account_id = p_account where m.account_id = old
      and not exists (select 1 from public.members x where x.room_code = m.room_code and x.account_id = p_account);
    delete from public.accounts where id = old;
  end if;
  delete from public.sessions where token_hash = public.hash_token(p_token);
  insert into public.sessions (token_hash, account_id) values (fresh, p_account)
  on conflict (token_hash) do update set account_id = excluded.account_id, created_at = now();
  -- En yeni 20 cihaz kalır
  delete from public.sessions where token_hash in (
    select token_hash from public.sessions where account_id = p_account
    order by token_hash = fresh desc, created_at desc offset 20);
end $$;

drop function public.register(text, text, text, uuid);
create function public.register(p_username text, p_password text, p_tz text, p_token uuid, p_new uuid default null) returns text
language plpgsql security definer set search_path = '' as $$
declare
  acc public.accounts;
  uname text := normalize(btrim(p_username), NFC);
begin
  if p_token is null then raise exception 'no_session'; end if;
  perform public.require_tz(p_tz);
  if uname is null or uname !~ '^[a-zA-Z0-9çğıöşüÇĞİÖŞÜ_.]{3,20}$' then raise exception 'bad_username'; end if;
  if exists (select 1 from public.accounts where public.user_key(username) = public.user_key(uname)) then raise exception 'taken'; end if;
  select a.* into acc from public.sessions s join public.accounts a on a.id = s.account_id
   where s.token_hash = public.hash_token(p_token) for update of a;
  if acc.username is not null then raise exception 'already'; end if;
  if acc.id is null then
    insert into public.accounts (tz) values (p_tz) returning * into acc;
  end if;
  perform public.open_session(acc.id, p_token, p_new);
  -- Kullanıcı adı ile şifre birlikte yazılmalı (tablo kuralı); gerçek şifreyi hemen ardından set_password yazar
  update public.accounts set username = uname, pass_hash = '', tz = p_tz where id = acc.id;
  return public.set_password(acc.id, p_password);
exception when unique_violation then raise exception 'taken'; -- aynı anda iki kayıt
end $$;

drop function public.login(text, text, text, uuid);
create function public.login(p_username text, p_password text, p_tz text, p_token uuid, p_new uuid default null) returns text
language plpgsql security definer set search_path = '' as $$
declare
  acc public.accounts;
  status text;
begin
  if p_token is null then raise exception 'no_session'; end if;
  perform public.require_tz(p_tz);
  select * into acc from public.accounts where public.user_key(username) = public.user_key(p_username) for update;
  if not found then return 'bad'; end if;
  status := public.check_password(acc, p_password);
  if status <> 'ok' then return status; end if;
  update public.accounts set fails = 0, failed_at = null, tz = p_tz where id = acc.id;
  perform public.open_session(acc.id, p_token, p_new);
  return 'ok';
end $$;

-- Kurtarma koduyla yeni şifre: diğer bütün cihazlardan çıkar, yeni kod verir.
-- Kod 64 bit rastgele, denenerek bulunamaz. Bu yüzden kilide bakmaz: adını bilen biri hesabı büsbütün kapatamasın.
drop function public.reset_password(text, text, text, uuid);
create function public.reset_password(p_username text, p_code text, p_password text, p_token uuid, p_new uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare acc public.accounts; recovery text;
begin
  if p_token is null then raise exception 'no_session'; end if;
  select * into acc from public.accounts where public.user_key(username) = public.user_key(p_username) for update;
  if not found or acc.recovery_hash is distinct from
     sha256(convert_to(regexp_replace(lower(p_code), '[^0-9a-f]', '', 'g'), 'UTF8')) then
    return '{"status": "bad"}';
  end if;
  recovery := public.set_password(acc.id, p_password);
  delete from public.sessions where account_id = acc.id;
  delete from public.push_subs where account_id = acc.id;
  perform public.open_session(acc.id, p_token, p_new);
  return jsonb_build_object('status', 'ok', 'recovery', recovery);
end $$;

-- Eski şifre şart: açık kalmış telefonu eline alan biri hesabı ele geçiremesin
drop function public.change_password(text, uuid);
create function public.change_password(p_old text, p_password text, p_token uuid, p_new uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  acc public.accounts := public.require_account(p_token);
  status text := public.check_password(acc, p_old);
  recovery text;
begin
  if status <> 'ok' then return jsonb_build_object('status', status); end if;
  recovery := public.set_password(acc.id, p_password);
  delete from public.sessions where account_id = acc.id;
  delete from public.push_subs where account_id = acc.id; -- bu cihaz odaya girince yeniden kaydolur
  perform public.open_session(acc.id, p_token, p_new);
  return jsonb_build_object('status', 'ok', 'recovery', recovery);
end $$;

create function public.change_username(p_username text, p_token uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  acc public.accounts := public.require_account(p_token);
  uname text := normalize(btrim(p_username), NFC);
begin
  if uname is null or uname !~ '^[a-zA-Z0-9çğıöşüÇĞİÖŞÜ_.]{3,20}$' then raise exception 'bad_username'; end if;
  update public.accounts set username = uname where id = acc.id;
  return uname;
exception when unique_violation then raise exception 'taken';
end $$;

create function public.delete_account(p_password text, p_token uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  acc public.accounts := public.require_account(p_token);
  status text := public.check_password(acc, p_password);
  codes text[];
begin
  if status <> 'ok' then return status; end if;
  codes := array(select room_code from public.members where account_id = acc.id);
  perform 1 from public.rooms where code = any(codes) order by code for update; -- o sırada katılan olursa oda silinmesin
  delete from public.accounts where id = acc.id; -- su, üyelik, oturum, dürtme ve bildirim kayıtları da silinir
  delete from public.rooms r where r.code = any(codes)
    and not exists (select 1 from public.members m where m.room_code = r.code);
  return 'ok';
end $$;

-- ---------- Kurucunun yetkileri ----------

create function public.rename_room(p_code text, p_name text, p_token uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.members := public.require_member(p_code, p_token);
begin
  if not public.is_founder(p_code, m.id) then raise exception 'not_founder'; end if;
  update public.rooms set name = nullif(btrim(p_name), '') where code = p_code;
end $$;

-- Ayrılma gibi işler: geçmişi odada kalır, davet linkiyle geri dönebilir
create function public.remove_member(p_code text, p_member uuid, p_token uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.members := public.require_member(p_code, p_token);
begin
  if not public.is_founder(p_code, m.id) then raise exception 'not_founder'; end if;
  update public.members set left_at = now()
   where id = p_member and room_code = p_code and left_at is null and id <> m.id;
  if not found then raise exception 'bad_target'; end if;
end $$;

create or replace function public.join_room(p_code text, p_token uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare acc public.accounts := public.require_account(p_token);
begin
  perform 1 from public.rooms where code = p_code for update;
  if not found then raise exception 'no_room'; end if;
  -- Çift dokunuş ya da cevabı kaybolan istek: zaten odada
  if exists (select 1 from public.members where room_code = p_code and account_id = acc.id and left_at is null) then return; end if;
  if (select count(*) from public.members where room_code = p_code and left_at is null) >= 20
    then raise exception 'room_full'; end if;
  -- Bugün girilip çıkılanlar da sayılır, yoksa kur-ayrıl döngüsüyle sınırsız oda açılırdı
  if (select count(*) from public.members where account_id = acc.id and room_code <> p_code
      and (left_at is null or created_at > now() - interval '1 day')) >= 30
    then raise exception 'too_many_rooms'; end if;
  insert into public.members (room_code, account_id) values (p_code, acc.id)
  on conflict (room_code, account_id) do update set left_at = null; -- ayrılmışsa eski kaydıyla döner
end $$;

-- ---------- Su ----------

-- "Geri al"ın sileceği kayıt: bugünün suyu ya da bugün düne eklenen su
create function public.last_drink(p_account uuid) returns bigint
language sql stable set search_path = '' as $$
  select max(d.id) from public.drinks d join public.accounts a on a.id = d.account_id
  cross join lateral (select (now() at time zone a.tz)::date as today) t
  where a.id = p_account and (d.day = t.today
    or d.day = t.today - 1 and (d.created_at at time zone a.tz)::date = t.today)
$$;

create or replace function public.undo_water(p_code text, p_token uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.members := public.require_member(p_code, p_token);
begin
  delete from public.drinks where id = public.last_drink(m.account_id);
end $$;

-- p_yesterday varsayılanlı: siteyi yenilememiş kişilerin eski çağrısı da çalışır
drop function public.add_water(text, uuid, int);
create function public.add_water(p_code text, p_token uuid, p_ml int, p_yesterday boolean default false) returns void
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
    insert into public.drinks (account_id, ml, day, goal_ml) values (acc.id, p_ml, today - 1, coalesce(
      (select goal_ml from public.drinks where account_id = acc.id and day = today - 1 order by id desc limit 1), acc.goal_ml));
    return;
  end if;
  insert into public.drinks (account_id, ml, day, goal_ml) values (acc.id, p_ml, today, acc.goal_ml);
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

-- ---------- Dürtme ve bildirim ----------

create or replace function public.send_nudge(p_code text, p_token uuid, p_to uuid, p_message text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  m public.members := public.require_member(p_code, p_token);
  target uuid;
begin
  select account_id into target from public.members where id = p_to and room_code = p_code and left_at is null and id <> m.id;
  if not found then raise exception 'bad_target'; end if;
  if exists (select 1 from public.nudges where from_id = m.id and to_id = p_to and not goal
              and created_at > now() - interval '1 minute')
    then raise exception 'too_fast'; end if;
  -- Bir kişiye, bütün odalardan toplam 5 dakikada 5 dürtme. Kilit: aynı anda gelenler sınırı birlikte aşmasın
  perform pg_advisory_xact_lock(hashtextextended(target::text, 0));
  if (select count(*) from public.nudges n join public.members t on t.id = n.to_id
      where t.account_id = target and not n.goal and n.created_at > now() - interval '5 minutes') >= 5
    then raise exception 'too_many_nudges'; end if;
  insert into public.nudges (from_id, to_id, message) values (m.id, p_to, nullif(btrim(p_message), ''));
end $$;

-- Tek komutta kaç dürtme yazılırsa yazılsın gönderici bir kez çağrılır, hepsini birlikte gönderir
create or replace function public.on_nudge() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from added) then perform public.kick_push(); end if;
  return null;
end $$;
drop trigger on_nudge on public.nudges;
create trigger on_nudge after insert on public.nudges referencing new table as added
  for each statement execute function public.on_nudge();

-- Hedef bildiriminin "günde bir kez" kontrolü bugünün kayıtlarına bakar, iki günden eskisi gerekmez
select cron.schedule('sipsync-temizlik', '17 3 * * *', $$
  delete from public.nudges where created_at < now() - interval '2 days'
$$);

create or replace function public.claim_push() returns table (endpoint text, p256dh text, auth text, title text, body text, code text)
language sql set search_path = '' as $$
  with n as (
    update public.nudges set pushed = true where not pushed returning from_id, to_id, message, goal, created_at
  ), r as (
    -- Hedef dolduysa da sayaç ilerler: yoksa hatırlatma gece yarısı birikmiş olarak gelirdi
    update public.push_subs s set next_at = now() + s.every_min * interval '1 minute'
    from public.accounts a
    where a.id = s.account_id and s.next_at <= now() and not public.is_quiet(s.quiet_from, s.quiet_to, a.tz)
    returning s.endpoint, s.p256dh, s.auth, a.goal_ml > (
      select coalesce(sum(d.ml), 0) from public.drinks d
      where d.account_id = a.id and d.day = (now() at time zone a.tz)::date) as thirsty
  )
  select s.endpoint, s.p256dh, s.auth, coalesce(fa.username, fa.old_name) || case when n.goal then ' hedefini tamamladı' else ' seni dürttü' end,
         case when n.goal then 'Sıra sende! Herkes tamamlayınca rozet altın olur.'
              else coalesce(n.message, 'Bir bardak su içmeye ne dersin?') end, t.room_code
  from n join public.members f on f.id = n.from_id join public.accounts fa on fa.id = f.account_id
  join public.members t on t.id = n.to_id join public.accounts ta on ta.id = t.account_id
  join public.push_subs s on s.account_id = ta.id
  where n.created_at > now() - interval '10 minutes' and t.left_at is null and not public.is_quiet(s.quiet_from, s.quiet_to, ta.tz)
  union all
  select r.endpoint, r.p256dh, r.auth, 'Su içme zamanı', 'Bir bardak su iç, sonra kaldığın yerden devam et.', null
  from r where r.thirsty
$$;

-- ---------- Oda ----------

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
      where n.to_id = me.id and not n.goal and n.created_at > now() - interval '1 hour'
      order by n.id desc limit 1))
  from public.rooms r left join me on true
  where r.code = p_code
$$;

revoke execute on function public.two_weeks, public.last_drink, public.require_tz, public.check_password, public.open_session,
  public.register, public.login, public.reset_password, public.change_password, public.get_friend, public.change_username,
  public.delete_account, public.rename_room, public.remove_member, public.add_water from public, anon, authenticated;
grant execute on function public.register, public.login, public.reset_password, public.change_password, public.get_friend,
  public.change_username, public.delete_account, public.rename_room, public.remove_member, public.add_water to anon;

commit;
