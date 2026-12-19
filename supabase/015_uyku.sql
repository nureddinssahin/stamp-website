-- SipSync: 014'ten sonra çalıştır. Hiçbir kaydı silmez, ikinci kez çalıştırmak bir şeyi değiştirmez.
-- Eski sayfa ve App Store'daki iPhone sürümü aynen çalışır; sayfa bu dosyadan önce yayınlanırsa kimse uyuyor görünmez.
begin;

-- ---------- Uyuyan arkadaş ----------

-- Kuralın başladığı gün, tek satır. Çalıştırıldığı günün ertesi: hiçbir saat diliminde bitmiş bir gün sonradan altın olmasın.
create table if not exists public.sleep_rule (
  id boolean primary key default true check (id),
  since date not null
);
alter table public.sleep_rule enable row level security;
revoke all on public.sleep_rule from anon, authenticated;
insert into public.sleep_rule (since) values ((now() at time zone 'Europe/Istanbul')::date + 1) on conflict do nothing;

-- Altın gün: uyanık olan herkes ve toplamda en az iki kişi hedefini tutturdu (uyuyan arkadaşın yanında tek başına altın yok). Uyuyan: o günden önceki üç gün de odadaydı,
-- üçünde de su eklemedi. Gün başladıktan sonra düne eklenen su o gün için uyandırmaz, yoksa diğerlerinin altınını bozardı.
-- Herkes uyuyorsa altın yok; ama hepsi uyanıp hedefini tuttururlarsa eskisi gibi var.
-- shortcut: ayrılıp dönen kişi, yokken geçen günlerde de odada sayılır; altın rozet kaybettirirse
-- giriş-çıkış dönemlerini ayrı tabloda tut.
create or replace function public.room_hit_days(p_code text) returns setof date
language sql stable set search_path = '' as $$
  with p as (
    select m.account_id, a.tz, (m.created_at at time zone a.tz)::date as since,
      coalesce((m.left_at at time zone a.tz)::date, 'infinity') as until
    from public.members m join public.accounts a on a.id = m.account_id where m.room_code = p_code
  ), h as (
    select h.day, array_agg(p.account_id) as ids from p cross join lateral public.hit_days(p.account_id) h(day)
    where p.since <= h.day and h.day < p.until group by h.day
  )
  select h.day from h cross join lateral (
    select count(*) as n, bool_and(x.account_id = any(h.ids)) as everyone,
      bool_and(x.account_id = any(h.ids)) filter (where h.day < (select since from public.sleep_rule)
        or x.since > h.day - 3 or exists (
          select 1 from public.drinks d where d.account_id = x.account_id and d.day between h.day - 3 and h.day - 1
            and (d.created_at at time zone x.tz)::date < h.day)) as awake
    from p x where x.since <= h.day and h.day < x.until) r
  where r.n >= 2 and cardinality(h.ids) >= 2 and (r.everyone or r.awake)
$$;

-- ---------- Oda ----------

-- 'mine': bugün içtiklerimin hepsi ('feed' odanın son 20 kaydıdır), 'gold': bugün altın oldu, 'asleep': uyuyan üye.
-- Altın günler bir kez hesaplanır; kalanı 012'deki gibi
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
  ), g as materialized (select array(select public.room_hit_days(p_code)) as days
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
          where d.account_id = p.account_id and d.day = p.today and d.kind is not null group by d.kind) k),
        -- bugün ya da dün için su ekleyen hemen uyanır; odada olmayana söylenmez
        'asleep', me.id is not null and p.since <= p.today - 3 and not exists (
          select 1 from public.drinks d where d.account_id = p.account_id and d.day between p.today - 3 and p.today)
      ) order by p.created_at, p.id), '[]'::jsonb)
      from p where p.left_at is null),
    'streak', public.streak(g.days, me.today),
    'gold', coalesce(me.today = any(g.days), false),
    'mine', (
      select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'ml', d.ml, 'kind', d.kind, 'at', d.created_at,
        'cheers', array(
          select x.name from public.cheers c join p x on x.id = c.member_id
          where c.drink_id = d.id order by c.created_at, c.member_id)) order by d.id desc), '[]'::jsonb)
      from public.drinks d where d.account_id = me.account_id and d.day = me.today),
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
        'gold', q.day = any(g.days),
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
  from public.rooms r cross join g left join me on true
  where r.code = p_code
$$;

commit;
