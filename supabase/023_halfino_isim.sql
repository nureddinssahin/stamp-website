-- Halfino: 022'den sonra çalıştır. Oyuncu kendi kullanıcı adını alır. Yalnız yeni tablolar ekler, var olan kayıt silinmez.
-- Ad telefondan değil buradan onaylanır: biçim, argo ve teklik kontrolü sunucudadır.
begin;

create table if not exists public.halfy_names (
  slug text primary key,           -- karşılaştırma hali: "Işık" ile "isik" aynı addır
  name text not null,
  owner text unique,               -- halfy_players.key ile aynı özet; ad bırakılınca boşalır
  hidden boolean not null default false,
  day date not null default current_date,
  changes smallint not null default 1
);
create table if not exists public.halfy_flags (
  slug text not null,
  player text not null,
  at timestamptz not null default now(),
  primary key (slug, player)
);
alter table public.halfy_names enable row level security;
alter table public.halfy_flags enable row level security;
revoke all on public.halfy_names, public.halfy_flags from anon, authenticated;

create or replace function public.halfy_slug(p text) returns text
language sql immutable set search_path = '' as $$
  select lower(translate(p, 'İIıŞşĞğÜüÖöÇç', 'iiissgguuoocc'))
$$;

-- null: uygun. 'format': biçim. 'bad': argo, hakaret ya da resmî hesap gibi duran ad.
-- shortcut: kelime listesi her şeyi yakalamaz; kaçanlar bildirimle gizlenir. Liste yetmezse buraya eklenir.
create or replace function public.halfy_name_problem(p text) returns text
language plpgsql immutable set search_path = '' as $$
declare
  s text; v text; w text; forms text[];
begin
  if p is null or p !~ '^[A-Za-zÇĞİÖŞÜçğıöşü][A-Za-z0-9ÇĞİÖŞÜçğıöşü]{2,11}$' or length(regexp_replace(p, '[^0-9]', '', 'g')) > 4 then
    return 'format';
  end if;
  if p ~ '^[Aa][Mm][ıI][Nn]' then return 'bad'; end if; -- Amina gerçek bir ad, ı'lı yazılışı değil
  s := public.halfy_slug(p);
  forms := array[s, translate(s, '0134578', 'oieastb'), regexp_replace(s, '[0-9]', '', 'g')];
  foreach v in array forms || (select array_agg(regexp_replace(f, '(.)\1+', '\1', 'g')) from unnest(forms) f) loop
    -- Başka masum kelimelerin içinde geçmeyenler: her yerde aranır
    if v ~ '(siktir|sikis|sikik|siker|sikey|sikem|siktig|sikti|amcik|aminak|aminas|orospu|orsp|orosbu|yarrak|yarak|gotver|gotlek|gotos|kahpe|kaltak|surtuk|fahise|ibne|pezevenk|pezeveng|gavat|kevase|kerhane|tassak|tasak|ananis|ananisik|sokay|sokar|serefsiz|haysiyet|gerizeka|gerzek|embesil|salak|aptal|dangalak|geberin|gebert|porn|seks(?!en)|erotik|mastur|penis|vajina|tecavuz|pedofil|sakso|hitler|pkk|kkk|fuck|fuker|fck|shit|bitch|bich|cunt|nigger|nigga|faggot|fagot|retard|whore|slut|pussy|pusy|vagina|dildo|hentai|horny|milf|suicid|bastard|asshole|ashole|motherf|blowjob|boobs|sexy|sexo)'
      or v ~ '(halfino|halfy|glublu|moderator|yonetici|supabase)'
      or v ~ '(^(sik(im|in)|amk|aq|amina(k|s|g)|got(un|u|e|o)$|bok(lu|cu|tan|kafa)|admin)|amk$)' then
      return 'bad';
    end if;
  end loop;
  -- Kısa olanlar yalnız tek başına kelimeyse sayılır: "BokKafa" yakalanır, "Tamer", "Klasik", "Nazik" geçer
  foreach w in array regexp_split_to_array(regexp_replace(p, '([a-zçğıöşü])([A-ZÇĞİÖŞÜ])', '\1 \2', 'g') || ' ' || p, '[ 0-9]+') loop
    if w ~ '^[Ss][iİIı][Kk]$' or public.halfy_slug(w) = any (array['am','amk','aq','oc','pic','got','bok','mal','pust','niga','fuk','nazi','isid','feto','teror','dick','cock','rape','cum','anal','anus','tits','nude','sex','niger','gay','fag','kill','destek','support','admin','apple','bilgisayar','computer','rakip','rival']) then
      return 'bad';
    end if;
  end loop;
  return null;
end $$;

-- Ad alma ve değiştirme. Boş metin adı bırakır. Dönen: {name} ya da {error: format|bad|taken|wait}.
-- shortcut: hesap olmadığı için bir kişi birden çok telefon anahtarıyla ad kapatabilir. Sorun olursa ad için en az bir maç şartı koy.
create or replace function public.halfy_name(p_secret text, p_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me text; s text; problem text; mine public.halfy_names; used int;
begin
  if coalesce(p_secret, '') !~ '^[a-f0-9]{32}$' or p_name is null then return '{"error":"format"}'; end if;
  me := encode(sha256(convert_to(p_secret, 'UTF8')), 'hex');
  perform pg_advisory_xact_lock(hashtextextended(me, 1));
  select * into mine from public.halfy_names where owner = me;
  if p_name = '' then
    -- Gizlenen ad kimseye açılmasın diye satırı kalır, yalnız sahibi silinir
    delete from public.halfy_names where owner = me and not hidden;
    update public.halfy_names set owner = null where owner = me;
    return '{"name":null}';
  end if;
  problem := public.halfy_name_problem(p_name);
  if problem is not null then return jsonb_build_object('error', problem); end if;
  s := public.halfy_slug(p_name);
  if mine.name = p_name and not mine.hidden then return jsonb_build_object('name', p_name); end if;
  if exists (select 1 from public.halfy_names where slug = s and (hidden or owner is distinct from me)) then return '{"error":"taken"}'; end if;
  used := case when mine.day = current_date then mine.changes else 0 end;
  if used >= 5 then return '{"error":"wait"}'; end if;
  delete from public.halfy_names where owner = me and not hidden;
  update public.halfy_names set owner = null where owner = me;
  insert into public.halfy_names (slug, name, owner, changes) values (s, p_name, me, used + 1) on conflict do nothing;
  if not found then raise exception 'taken'; end if; -- aynı anda kapıldı: eski ad geri gelsin
  delete from public.halfy_flags where slug = s;
  return jsonb_build_object('name', p_name);
end $$;

-- Rakibin yolladığı ad gerçekten alınmış ve gizlenmemiş mi? Telefon ancak o zaman gösterir.
create or replace function public.halfy_name_ok(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.halfy_names where name = p_name and owner is not null and not hidden)
$$;

-- Uygunsuz ad bildirimi. Çevrimiçi maçı olan 3 ayrı oyuncu bildirince ad kendiliğinden gizlenir.
-- Bekleyenler: select n.name, count(*) from halfy_flags f join halfy_names n using (slug) where not hidden group by 1 order by 2 desc;
-- Elle gizlemek: update halfy_names set hidden = true where name = '...';
create or replace function public.halfy_flag(p_secret text, p_name text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  me text; s text;
begin
  if coalesce(p_secret, '') !~ '^[a-f0-9]{32}$' then return false; end if;
  me := encode(sha256(convert_to(p_secret, 'UTF8')), 'hex');
  select slug into s from public.halfy_names where name = p_name and owner is distinct from me;
  if s is null then return false; end if;
  insert into public.halfy_flags (slug, player) values (s, me) on conflict do nothing;
  update public.halfy_names set hidden = true where slug = s and not hidden
    and (select count(*) from public.halfy_flags f join public.halfy_players p on p.key = f.player where f.slug = s) >= 3;
  return true;
end $$;

-- 021'deki sıralama; tek fark satırlara "name" eklenmesi. Eski sürümler onu görmezden gelir.
create or replace function public.halfy_top(p_secret text) returns jsonb
language sql stable security definer set search_path = '' as $$
  with me as (
    select * from public.halfy_players where key = encode(sha256(convert_to(coalesce(p_secret, ''), 'UTF8')), 'hex')
  ), top as (
    select p.*, h.name from public.halfy_players p left join public.halfy_names h on h.owner = p.key and not h.hidden
    where p.wins > 0 order by p.wins desc, p.losses, p.key limit 50
  )
  select jsonb_build_object(
    'top', coalesce((select jsonb_agg(jsonb_build_object('a', a, 'b', b, 'n', n, 'name', name, 'hero', hero, 'wins', wins, 'losses', losses,
      'me', key in (select key from me)) order by wins desc, losses, key) from top), '[]'::jsonb),
    'me', (select jsonb_build_object('wins', wins, 'losses', losses, 'streak', streak, 'best', best,
      'rank', case when wins > 0 then 1 + (select count(*) from public.halfy_players p
        where p.wins > me.wins or p.wins = me.wins and (p.losses < me.losses or p.losses = me.losses and p.key < me.key)) end) from me))
$$;

revoke all on function public.halfy_slug(text), public.halfy_name_problem(text), public.halfy_name(text, text),
  public.halfy_name_ok(text), public.halfy_flag(text, text) from public, anon, authenticated;
grant execute on function public.halfy_name(text, text), public.halfy_name_ok(text), public.halfy_flag(text, text) to anon, authenticated;

commit;
