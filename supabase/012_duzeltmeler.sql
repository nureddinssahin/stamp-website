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

revoke all on all sequences in schema public from anon, authenticated;

commit;
