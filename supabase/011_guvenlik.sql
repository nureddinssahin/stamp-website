-- SipSync: 010'dan sonra bir kez çalıştır. Mevcut kayıtları silmez, eski sayfa da çalışmaya devam eder.
-- Şikâyetlere bakmak için: select r.created_at, f.username as eden, t.username as edilen, r.reason, r.messages
--   from reports r join accounts f on f.id = r.account_id join accounts t on t.id = r.target_id order by r.id desc;
begin;

-- ---------- Engelleme ve şikâyet ----------

create table public.blocks (
  account_id uuid not null references public.accounts on delete cascade,
  blocked_id uuid not null references public.accounts on delete cascade,
  primary key (account_id, blocked_id)
);
create index on public.blocks (blocked_id);

create table public.reports (
  id bigint generated always as identity primary key,
  account_id uuid not null references public.accounts on delete cascade,
  target_id uuid not null references public.accounts on delete cascade,
  room_code text not null,
  reason text not null check (reason in ('mesaj', 'ad', 'taciz', 'diger')),
  messages text[] not null, -- son iki günde şikâyet edene yazdıkları; dürtmeler sonra silinir
  created_at timestamptz not null default now()
);
create index on public.reports (account_id, created_at);
create index on public.reports (target_id);

alter table public.blocks enable row level security;
alter table public.reports enable row level security;
revoke all on public.blocks, public.reports from anon, authenticated;

-- Aynı odadaki (ya da odadan ayrılmış) kişinin hesabı
create function public.other_account(p_code text, p_me uuid, p_member uuid) returns uuid
language plpgsql stable set search_path = '' as $$
declare target uuid;
begin
  select account_id into target from public.members where id = p_member and room_code = p_code and id <> p_me;
  if target is null then raise exception 'bad_target'; end if;
  return target;
end $$;

create function public.block_member(p_code text, p_token uuid, p_member uuid, p_block boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  m public.members := public.require_member(p_code, p_token);
  target uuid := public.other_account(p_code, m.id, p_member);
begin
  if p_block then
    insert into public.blocks (account_id, blocked_id) values (m.account_id, target) on conflict do nothing;
  else
    delete from public.blocks where account_id = m.account_id and blocked_id = target;
  end if;
end $$;

create function public.report_member(p_code text, p_token uuid, p_member uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  m public.members := public.require_member(p_code, p_token);
  target uuid := public.other_account(p_code, m.id, p_member);
begin
  if (select count(*) from public.reports where account_id = m.account_id and created_at > now() - interval '1 day') >= 20
    then raise exception 'too_many_reports'; end if;
  insert into public.reports (account_id, target_id, room_code, reason, messages) values (m.account_id, target, p_code, p_reason, array(
    select n.message from public.nudges n join public.members f on f.id = n.from_id join public.members t on t.id = n.to_id
    where f.account_id = target and t.account_id = m.account_id and n.message is not null order by n.id));
end $$;

-- Engellenen kişinin dürtmesi, hedef bildirimi ve kalbi sessizce düşer, engellendiğini anlamaz
create function public.drop_blocked() returns trigger
language plpgsql security definer set search_path = '' as $$
declare sender uuid; receiver uuid;
begin
  if tg_table_name = 'nudges' then
    select account_id into sender from public.members where id = new.from_id;
    select account_id into receiver from public.members where id = new.to_id;
  else
    select account_id into sender from public.members where id = new.member_id;
    select account_id into receiver from public.drinks where id = new.drink_id;
  end if;
  if exists (select 1 from public.blocks where account_id = receiver and blocked_id = sender) then return null; end if;
  return new;
end $$;
create trigger drop_blocked before insert on public.nudges for each row execute function public.drop_blocked();
create trigger drop_blocked before insert on public.cheers for each row execute function public.drop_blocked();

-- ---------- Kötü söz filtresi ----------

-- Sözcük olarak aranır. "sık", "pic", "got" gibi masum yazılışlar takılmasın diye ilk grup Türkçe harfleriyle karşılaştırılır.
-- shortcut: kısa sabit liste; şikâyetlerde yeni söz çıktıkça ekle.
create function public.is_rude(p_text text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(t ~ '(^|[^[:alpha:]])(sik|piç|göt|götveren)([^[:alpha:]]|$)'
    or translate(t, 'çğıöşü', 'cgiosu') ~ ('(^|[^a-z])(amk|aq|amcik[a-z]*|aminakoy[a-z]*|amina|orospu[a-z]*|orosbu[a-z]*|siktir[a-z]*|sikeyim|sikerim|sikik|'
      || 'yarrak[a-z]*|kahpe[a-z]*|ibne[a-z]*|pezevenk[a-z]*|gavat[a-z]*|serefsiz[a-z]*|kaltak[a-z]*|surtuk[a-z]*|'
      || 'fuck[a-z]*|motherfuck[a-z]*|shit|bitch[a-z]*|cunt[a-z]*|nigg[a-z]*|faggot[a-z]*|whore[a-z]*|porn[a-z]*)([^a-z]|$)'), false)
  from (select lower(translate(p_text, 'Iİ', 'ıi')) as t) x
$$;

create function public.refuse_rude() returns trigger
language plpgsql set search_path = '' as $$
begin
  if public.is_rude(to_jsonb(new) ->> tg_argv[0]) then raise exception 'rude'; end if;
  return new;
end $$;
create trigger refuse_rude before insert or update of username on public.accounts for each row execute function public.refuse_rude('username');
create trigger refuse_rude before insert or update of name on public.rooms for each row execute function public.refuse_rude('name');
create trigger refuse_rude before insert on public.nudges for each row execute function public.refuse_rude('message');

-- ---------- Oda: engellediklerim görünmez, 'blocked' listesinde durur; kalanı 010'daki gibi ----------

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
    'nudge', (
      select jsonb_build_object('id', n.id, 'from', f.name, 'message', n.message)
      from public.nudges n join p f on f.id = n.from_id
      where n.to_id = me.id and not n.goal and n.created_at > now() - interval '1 hour'
      order by n.id desc limit 1))
  from public.rooms r left join me on true
  where r.code = p_code
$$;

revoke execute on function public.other_account, public.block_member, public.report_member, public.drop_blocked, public.is_rude,
  public.refuse_rude from public, anon, authenticated;
grant execute on function public.block_member, public.report_member to anon;

commit;
