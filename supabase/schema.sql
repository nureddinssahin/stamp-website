-- Su Odası: Supabase > SQL Editor'e yapıştırıp bir kez çalıştır.
-- Tablolara dışarıdan hiç erişim yok (RLS açık, policy yok, yetkiler geri alındı).
-- Tek kapı aşağıdaki fonksiyonlar; yazma yapanlar token'ı doğrular.

create table public.rooms (
  code text primary key,
  created_at timestamptz not null default now()
);

create table public.members (
  id uuid primary key default gen_random_uuid(),
  room_code text not null references public.rooms on delete cascade,
  token_hash bytea not null, -- token'ın kendisi saklanmaz
  name text not null check (char_length(name) between 1 and 30),
  goal_ml int not null check (goal_ml between 250 and 10000),
  tz text not null,
  created_at timestamptz not null default now(),
  unique (room_code, token_hash)
);

create table public.drinks (
  id bigint generated always as identity primary key,
  member_id uuid not null references public.members on delete cascade,
  ml int not null check (ml between 1 and 2000),
  day date not null, -- üyenin kendi saat dilimindeki gün: sıfırlama için cron gerekmez
  created_at timestamptz not null default now()
);
create index on public.drinks (member_id, day);

create table public.nudges (
  id bigint generated always as identity primary key,
  from_id uuid not null references public.members on delete cascade,
  to_id uuid not null references public.members on delete cascade,
  created_at timestamptz not null default now()
);
create index on public.nudges (to_id, id);

alter table public.rooms enable row level security;
alter table public.members enable row level security;
alter table public.drinks enable row level security;
alter table public.nudges enable row level security;
revoke all on public.rooms, public.members, public.drinks, public.nudges from anon, authenticated;

create function public.hash_token(p_token uuid) returns bytea
language sql immutable set search_path = '' as
$$ select sha256(convert_to(p_token::text, 'UTF8')) $$;

-- Token bu odadaki bir üyeye ait değilse hata verir. Satırı kilitler ki limitler yarışa girmesin.
create function public.require_member(p_code text, p_token uuid) returns public.members
language plpgsql set search_path = '' as $$
declare m public.members;
begin
  select * into m from public.members
   where room_code = p_code and token_hash = public.hash_token(p_token) for update;
  if not found then raise exception 'not_member'; end if;
  return m;
end $$;

create function public.join_room(p_code text, p_name text, p_goal int, p_tz text, p_token uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.rooms where code = p_code for update;
  if not found then raise exception 'no_room'; end if;
  perform now() at time zone p_tz; -- geçersiz saat dilimi burada hata verir
  if (select count(*) from public.members where room_code = p_code) >= 20 then raise exception 'room_full'; end if;
  insert into public.members (room_code, token_hash, name, goal_ml, tz)
  values (p_code, public.hash_token(p_token), btrim(p_name), p_goal, p_tz)
  on conflict (room_code, token_hash) do nothing;
end $$;

create function public.create_room(p_name text, p_goal int, p_tz text, p_token uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare c text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 12); -- 48 bit: tahmin edilemez
begin
  c := substr(c, 1, 4) || '-' || substr(c, 5, 4) || '-' || substr(c, 9, 4);
  insert into public.rooms (code) values (c);
  perform public.join_room(c, p_name, p_goal, p_tz, p_token);
  return c;
end $$;

-- Oda kodunu bilen okuyabilir. "me" ve "nudge" yalnızca token eşleşirse dolar.
create function public.get_room(p_code text, p_token uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'me', me.id,
    'members', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', m.id, 'name', m.name, 'goal', m.goal_ml,
        'total', (select coalesce(sum(d.ml), 0) from public.drinks d
                   where d.member_id = m.id and d.day = (now() at time zone m.tz)::date)
      ) order by m.created_at, m.id), '[]'::jsonb)
      from public.members m where m.room_code = r.code),
    'nudge', (
      select jsonb_build_object('id', n.id, 'from', f.name)
      from public.nudges n join public.members f on f.id = n.from_id
      where n.to_id = me.id and n.created_at > now() - interval '1 hour'
      order by n.id desc limit 1))
  from public.rooms r
  left join public.members me on me.room_code = r.code and me.token_hash = public.hash_token(p_token)
  where r.code = p_code
$$;

create function public.add_water(p_code text, p_token uuid, p_ml int) returns void
language plpgsql security definer set search_path = '' as $$
declare
  m public.members := public.require_member(p_code, p_token);
  today date := (now() at time zone m.tz)::date;
begin
  if (select coalesce(sum(ml), 0) from public.drinks where member_id = m.id and day = today) + p_ml > 20000
    then raise exception 'daily_limit'; end if;
  insert into public.drinks (member_id, ml, day) values (m.id, p_ml, today);
end $$;

create function public.undo_water(p_code text, p_token uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.members := public.require_member(p_code, p_token);
begin
  delete from public.drinks where id = (
    select max(id) from public.drinks
     where member_id = m.id and day = (now() at time zone m.tz)::date);
end $$;

create function public.send_nudge(p_code text, p_token uuid, p_to uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.members := public.require_member(p_code, p_token);
begin
  if p_to = m.id or not exists (select 1 from public.members where id = p_to and room_code = p_code)
    then raise exception 'bad_target'; end if;
  if exists (select 1 from public.nudges where from_id = m.id and to_id = p_to
              and created_at > now() - interval '1 minute')
    then raise exception 'too_fast'; end if;
  insert into public.nudges (from_id, to_id) values (m.id, p_to);
end $$;

revoke execute on function public.hash_token, public.require_member, public.join_room, public.create_room,
  public.get_room, public.add_water, public.undo_water, public.send_nudge from public, anon, authenticated;
grant execute on function public.join_room, public.create_room, public.get_room,
  public.add_water, public.undo_water, public.send_nudge to anon;
