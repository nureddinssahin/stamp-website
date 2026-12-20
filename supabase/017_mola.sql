-- SipSync: 015'ten sonra, 019'dan önce çalıştır. Birlikte su molası. Hiçbir kaydı silmez, ikinci kez çalıştırmak zararsızdır.
-- Eski sayfa ve App Store'daki iPhone sürümü aynen çalışır: hiçbir çağrının şekli değişmez, bildirim gönderen fonksiyon yeniden kurulmaz.
begin;

-- Mola iki hesap arasındadır: su bütün odalarda ortak, sayaç da öyle. room_code yalnızca davetin geldiği odadır.
-- İstatistik için: davet = yeni satır, kabul = accepted_at, tamamlanma = done_at. İkisi de bir kez yazılır, değişmez.
create table if not exists public.breaks (
  id bigint generated always as identity primary key,
  from_id uuid not null references public.accounts on delete cascade,
  to_id uuid not null references public.accounts on delete cascade,
  room_code text not null, -- oda silinse de biten mola sayılsın diye bağ yok
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 minutes',
  accepted_at timestamptz,
  declined_at timestamptz, -- "Şimdi değil". Çağırana söylenmez, onda mola süresi dolunca kaybolur
  from_drink bigint references public.drinks on delete set null, -- geri alınan su sayılmaz
  to_drink bigint references public.drinks on delete set null,
  done_at timestamptz,
  pushed boolean not null default false,
  check (from_id <> to_id)
);
create index if not exists breaks_from on public.breaks (from_id, created_at);
create index if not exists breaks_to on public.breaks (to_id, created_at);
alter table public.breaks enable row level security;
revoke all on public.breaks from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
grant select, update on public.breaks to service_role;

create or replace function public.has_blocked(p_account uuid, p_other uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists (select 1 from public.blocks where account_id = p_account and blocked_id = p_other)
$$;

-- Süren molası olan ikilide yeniden çağırmak bir şey değiştirmez (çift dokunuş, kaybolan cevap); karşı taraf çağırırsa kabul etmiş olur
create or replace function public.invite_break(p_code text, p_token uuid, p_to uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  m public.members;
  target uuid;
  b public.breaks;
begin
  perform pg_advisory_xact_lock(hashtextextended('mola', 0)); -- ikisi aynı anda çağırırsa iki mola açılmasın
  m := public.require_member(p_code, p_token);
  select account_id into target from public.members where id = p_to and room_code = p_code and left_at is null and id <> m.id;
  if not found or public.has_blocked(m.account_id, target) then raise exception 'bad_target'; end if;

  select * into b from public.breaks
   where done_at is null and expires_at > now() and (from_id, to_id) in ((m.account_id, target), (target, m.account_id));
  if found then
    if b.to_id = m.account_id then perform public.answer_break(p_code, p_token, b.id, true); end if;
    return;
  end if;

  if exists (select 1 from public.breaks where from_id = m.account_id and to_id = target and created_at > now() - interval '1 hour')
    then raise exception 'break_wait'; end if;
  if (select count(*) from public.breaks where from_id = m.account_id and created_at > now() - interval '1 hour') >= 3
    then raise exception 'break_many'; end if;
  if (select count(*) from public.breaks where to_id = target and created_at > now() - interval '1 hour'
      and not public.has_blocked(target, from_id)) >= 3
    then raise exception 'break_busy'; end if;
  -- Engellenen fark görmez: daveti yazılır ama baştan geri çevrilmiş sayılır
  insert into public.breaks (from_id, to_id, room_code, declined_at)
  values (m.account_id, target, p_code, case when public.has_blocked(target, m.account_id) then now() end);
end $$;

-- Süresi dolmuş ya da bitmiş davette sessizce hiçbir şey yapmaz. Kabul edince yarım saat baştan başlar, yalnızca bir kez.
create or replace function public.answer_break(p_code text, p_token uuid, p_break bigint, p_yes boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.members := public.require_member(p_code, p_token);
begin
  update public.breaks set
    accepted_at = case when p_yes then now() end,
    declined_at = case when not p_yes then now() end,
    expires_at = case when p_yes then now() + interval '30 minutes' else expires_at end
  where id = p_break and to_id = m.account_id and accepted_at is null and done_at is null and expires_at > now();
end $$;

-- Su ekleyince mola ilerler. Davete dokunmadan içen de katılmış sayılır (eski sürüm, widget). Düne eklenen su sayılmaz.
create or replace function public.on_drink_break() returns trigger
language plpgsql security definer set search_path = '' as $$
declare b public.breaks;
begin
  if new.day <> (select (now() at time zone tz)::date from public.accounts where id = new.account_id) then return null; end if;
  for b in select * from public.breaks where new.account_id in (from_id, to_id) and done_at is null and expires_at > now()
    order by id for update
  loop
    if b.from_id = new.account_id then b.from_drink := coalesce(b.from_drink, new.id);
    elsif b.declined_at is null and not public.has_blocked(b.to_id, b.from_id) then
      b.to_drink := coalesce(b.to_drink, new.id);
      if b.accepted_at is null then
        b.accepted_at := now();
        b.expires_at := now() + interval '30 minutes';
      end if;
    end if;
    if b.from_drink is not null and b.to_drink is not null
      and not public.has_blocked(b.to_id, b.from_id) and not public.has_blocked(b.from_id, b.to_id) then b.done_at := now(); end if;
    update public.breaks set from_drink = b.from_drink, to_drink = b.to_drink, accepted_at = b.accepted_at,
      expires_at = b.expires_at, done_at = b.done_at where id = b.id;
  end loop;
  return null;
end $$;
drop trigger if exists on_drink_break on public.drinks;
create trigger on_drink_break after insert on public.drinks for each row execute function public.on_drink_break();

-- Davetin geldiği odadan ayrılan ya da çıkarılan kişinin süren molası biter; oda silinince de
create or replace function public.end_break() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.breaks set expires_at = now()
   where old.account_id in (from_id, to_id) and room_code = old.room_code and done_at is null and expires_at > now();
  return null;
end $$;
drop trigger if exists end_break on public.members;
create trigger end_break after delete or update of left_at on public.members for each row execute function public.end_break();

-- get_room'un 'breaks' anahtarı: yalnızca kendi molalarım. Biten mola 12 saat durur, telefonu kapalı olan da görsün; kaçıncı olduğu 'n'de.
create or replace function public.room_breaks(p_code text, p_account uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'with', o.id, 'mine', b.from_id = p_account, 'accepted', b.accepted_at is not null,
    'me', case when b.from_id = p_account then b.from_drink else b.to_drink end is not null,
    'friend', case when b.from_id = p_account then b.to_drink else b.from_drink end is not null,
    'n', case when b.done_at is not null then (select count(*) from public.breaks x where x.done_at <= b.done_at
      and (x.from_id, x.to_id) in ((b.from_id, b.to_id), (b.to_id, b.from_id))) end) order by b.id), '[]'::jsonb)
  from public.breaks b
  join public.members o on o.room_code = p_code and o.left_at is null and o.account_id = case when b.from_id = p_account then b.to_id else b.from_id end
  where p_account in (b.from_id, b.to_id) and not public.has_blocked(p_account, o.account_id)
    and (b.done_at > now() - interval '12 hours'
      or b.done_at is null and b.expires_at > now() and (b.from_id = p_account or b.declined_at is null))
$$;

-- ---------- Bildirim ----------

drop trigger if exists on_break on public.breaks;
create trigger on_break after insert on public.breaks referencing new table as added
  for each statement execute function public.on_nudge();

-- Tamamlanmayan davetler saklanmaz, biten molalar sayaç için kalır
select cron.schedule('sipsync-mola', '23 3 * * *', $$
  delete from public.breaks where done_at is null and created_at < now() - interval '2 days'
$$);

-- 'b' (mola daveti) eklendi; kalanı 014'teki gibi
create or replace function public.claim_push() returns table (endpoint text, p256dh text, auth text, title text, body text, code text)
language sql set search_path = '' as $$
  with n as (
    update public.nudges set pushed = true where not pushed returning from_id, to_id, message, goal, created_at
  ), d as (
    update public.nudge_drinks set pushed = true where not pushed returning nudge_id, ml, created_at
  ), b as (
    update public.breaks set pushed = true where not pushed returning from_id, to_id, room_code, created_at, accepted_at, declined_at, expires_at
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
  -- Burada alıcı dürten kişidir (f)
  select s.endpoint, s.p256dh, s.auth, coalesce(ta.username, ta.old_name) || ' içti!',
         'Dürtmen işe yaradı: ' || d.ml || ' ml 💧', f.room_code
  from d join public.nudges x on x.id = d.nudge_id
  join public.members f on f.id = x.from_id join public.accounts fa on fa.id = f.account_id
  join public.members t on t.id = x.to_id join public.accounts ta on ta.id = t.account_id
  join public.push_subs s on s.account_id = fa.id
  where d.created_at > now() - interval '10 minutes' and f.left_at is null and t.left_at is null
    and not public.is_quiet(s.quiet_from, s.quiet_to, fa.tz)
  union all
  select s.endpoint, s.p256dh, s.auth, 'Su molası', coalesce(fa.username, fa.old_name) || ' birlikte su molası vermek istiyor.', b.room_code
  from b join public.accounts fa on fa.id = b.from_id join public.accounts ta on ta.id = b.to_id
  join public.push_subs s on s.account_id = ta.id
  where b.created_at > now() - interval '10 minutes' and b.expires_at > now() and b.accepted_at is null and b.declined_at is null
    and not public.is_quiet(s.quiet_from, s.quiet_to, ta.tz)
  union all
  select r.endpoint, r.p256dh, r.auth, 'Su içme zamanı', 'Bir bardak su iç, sonra kaldığın yerden devam et.', null
  from r where r.thirsty
$$;

revoke execute on function public.has_blocked, public.invite_break, public.answer_break, public.on_drink_break, public.end_break,
  public.room_breaks from public, anon, authenticated;
grant execute on function public.invite_break, public.answer_break to anon;

commit;
