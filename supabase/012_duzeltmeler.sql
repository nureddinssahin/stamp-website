-- SipSync: 011'den sonra bir kez çalıştır. Mevcut kayıtları silmez, eski sayfa da çalışmaya devam eder.
begin;

-- ---------- Engellenen kişi engellendiğini anlamasın ----------

-- Kalp yazılır ama get_room engelleyene göstermez
drop trigger drop_blocked on public.cheers;

-- Dürtme de yazılır, yoksa bekleme süresi ve kötü söz uyarısı çalışmaz, kişi farkı görürdü. Gönderilmiş sayılır, bildirimi gitmez.
create or replace function public.drop_blocked() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (
    select 1 from public.blocks b join public.members f on f.account_id = b.blocked_id join public.members t on t.account_id = b.account_id
    where f.id = new.from_id and t.id = new.to_id)
  then new.pushed := true; end if;
  return new;
end $$;

-- 5 dakikada 5 dürtme sınırını engellenenler doldurmasın; kalanı 009'daki gibi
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
      join public.members f on f.id = n.from_id
      where t.account_id = target and not n.goal and n.created_at > now() - interval '5 minutes'
        and not exists (select 1 from public.blocks b where b.account_id = target and b.blocked_id = f.account_id)) >= 5
    then raise exception 'too_many_nudges'; end if;
  insert into public.nudges (from_id, to_id, message) values (m.id, p_to, nullif(btrim(p_message), ''));
end $$;

-- ---------- Kötü söz filtresi ----------

-- İlk grup Türkçe harfleriyle aranır: "sıktırdım", "şıktır", "pic", "got" takılmasın. "sik sik ic", Türkçe harfsiz "sık sık iç"tir.
-- shortcut: kısa sabit liste; şikâyetlerde yeni söz çıktıkça ekle.
create or replace function public.is_rude(p_text text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(t ~ ('(^|[^[:alpha:]])(sik|siktir[[:alpha:]]*|siktiğim[[:alpha:]]*|sikik|sikeyim|sikerim|sikicem|sikeceğim|sikiyor[[:alpha:]]*|'
      || 'p[iı]ç|oç|amına|amını|göt|götü|götüne|götünü|götveren)([^[:alpha:]]|$)')
    or translate(t, 'çğıöşü', 'cgiosu') ~ ('(^|[^a-z])(amk|aq|amcik[a-z]*|aminakoy[a-z]*|orospu[a-z]*|orosbu[a-z]*|'
      || 'yarak|yarrak[a-z]*|kahpe[a-z]*|ibne[a-z]*|pezevenk[a-z]*|gavat[a-z]*|serefsiz[a-z]*|kaltak[a-z]*|surtuk[a-z]*|'
      || 'fuck[a-z]*|motherfuck[a-z]*|shit|bitch[a-z]*|cunts?|nigg[a-z]*|faggot[a-z]*|whore[a-z]*|porn[a-z]*)([^a-z]|$)'), false)
  from (select regexp_replace(lower(translate(normalize(p_text, NFC), 'Iİ', 'ıi')), '(^|[^[:alpha:]])sik sik([^[:alpha:]]|$)', ' ', 'g') as t) x
$$;

-- ---------- Oda ve profil ----------

-- 'nudges': son bir saatin dürtmeleri, art arda gelenler kaybolmasın ('nudge' eski sayfa için kalır); kalanı 011'deki gibi
create or replace function public.get_room(p_code text, p_token uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with who as (select account_id from public.sessions where token_hash = public.hash_token(p_token)
  ), p as (
    select m.id, m.account_id, m.created_at, m.left_at, coalesce(a.username, a.old_name) as name, a.goal_ml, a.color,
      (now() at time zone a.tz)::date as today, (m.created_at at time zone a.tz)::date as since,
      (m.left_at at time zone a.tz)::date as until
    from public.members m join public.accounts a on a.id = m.account_id where m.room_code = p_code
      and not exists (select 1 from public.blocks b join who on who.account_id = b.account_id where b.blocked_id = m.account_id)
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
    'blocked', (
      select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'name', coalesce(a.username, a.old_name)) order by a.username), '[]'::jsonb)
      from public.members m join public.blocks b on b.blocked_id = m.account_id and b.account_id = me.account_id
      join public.accounts a on a.id = m.account_id where m.room_code = p_code),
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
    'nudges', (
      select coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'from', n.name, 'message', n.message) order by n.id), '[]'::jsonb)
      from (
        select n.id, f.name, n.message from public.nudges n join p f on f.id = n.from_id
        where n.to_id = me.id and not n.goal and n.created_at > now() - interval '1 hour'
        order by n.id desc limit 10) n),
    'nudge', (
      select jsonb_build_object('id', n.id, 'from', f.name, 'message', n.message)
      from public.nudges n join p f on f.id = n.from_id
      where n.to_id = me.id and not n.goal and n.created_at > now() - interval '1 hour'
      order by n.id desc limit 1))
  from public.rooms r left join me on true
  where r.code = p_code
$$;


-- Engellediğim kişinin adı oda kartlarında da görünmez; kalanı 009'daki gibi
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
        where o.room_code = m.room_code and o.left_at is null and x.id <> a.id
          and not exists (select 1 from public.blocks b where b.account_id = a.id and b.blocked_id = x.id) order by o.created_at)
      ) order by m.created_at), '[]'::jsonb)
      from public.members m where m.account_id = a.id and m.left_at is null))
  from public.sessions s join public.accounts a on a.id = s.account_id
  where s.token_hash = public.hash_token(p_token)
$$;

revoke all on all sequences in schema public from anon, authenticated;

commit;
