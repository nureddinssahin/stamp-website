-- SipSync: 013'ten sonra çalıştır. Mevcut kayıtları silmez, iki kez çalıştırmak zararsızdır.
-- Eski sayfa ve App Store'daki iPhone sürümü aynen çalışır: hiçbir çağrının şekli değişmez.
begin;

-- ---------- "Dürtmen işe yaradı" ----------

-- İşe yarayan dürtmeler. Dürtme başına tek satır: su geri alınıp yeniden eklense de ikinci bildirim gitmez.
-- Dürtme iki gün sonra silinince (sipsync-temizlik) satırı da silinir.
create table if not exists public.nudge_drinks (
  nudge_id bigint primary key references public.nudges on delete cascade,
  ml int not null,
  pushed boolean not null,
  created_at timestamptz not null default now()
);
alter table public.nudge_drinks enable row level security;
revoke all on public.nudge_drinks from anon, authenticated;
grant select, update on public.nudge_drinks to service_role;

-- Son bir saatte dürtülen kişi bugünün suyunu ekledi. Aynı kişi birkaç kez dürttüyse hepsi karşılanır ama yalnızca sonuncusu bildirilir.
create or replace function public.on_drink() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.nudge_drinks (nudge_id, ml, pushed)
  select n.id, new.ml, row_number() over (partition by f.account_id order by n.id desc) > 1
  from public.members t join public.accounts a on a.id = t.account_id
  join public.nudges n on n.to_id = t.id join public.members f on f.id = n.from_id
  where t.account_id = new.account_id and new.day = (now() at time zone a.tz)::date
    and not n.goal and n.created_at > now() - interval '60 minutes' and t.left_at is null and f.left_at is null
    and not exists (select 1 from public.blocks b
      where b.account_id in (t.account_id, f.account_id) and b.blocked_id in (t.account_id, f.account_id))
  on conflict do nothing;
  return null;
end $$;
revoke execute on function public.on_drink from public, anon, authenticated;

drop trigger if exists on_drink on public.drinks;
create trigger on_drink after insert on public.drinks for each row execute function public.on_drink();

-- Dürtmede olduğu gibi gönderici hemen çağrılır
drop trigger if exists on_nudge_drink on public.nudge_drinks;
create trigger on_nudge_drink after insert on public.nudge_drinks referencing new table as added
  for each statement execute function public.on_nudge();

-- 'd' eklendi; kalanı 009'daki gibi
create or replace function public.claim_push() returns table (endpoint text, p256dh text, auth text, title text, body text, code text)
language sql set search_path = '' as $$
  with n as (
    update public.nudges set pushed = true where not pushed returning from_id, to_id, message, goal, created_at
  ), d as (
    update public.nudge_drinks set pushed = true where not pushed returning nudge_id, ml, created_at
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
  select r.endpoint, r.p256dh, r.auth, 'Su içme zamanı', 'Bir bardak su iç, sonra kaldığın yerden devam et.', null
  from r where r.thirsty
$$;

commit;
