-- Halfino: 024'ten sonra çalıştır. Günlük ve haftalık sıralamada kullanıcı adları görünür. Hiçbir puan silinmez.
-- halfino_scores_v1 aynen kalır, eski sürümler çalışmaya devam eder.
begin;

-- Yalnız kullanıcı adı alıp puan gönderenler için: sıralama kaydı hangi ada bağlı. Ad gizlenir ya da bırakılırsa listeden kendiliğinden düşer.
create table if not exists halfino_private.board_owners (
  player text primary key,
  owner text not null
);
alter table halfino_private.board_owners enable row level security;
revoke all on halfino_private.board_owners from public, anon, authenticated;

-- Sunucudaki board_write'ın aynısı; tek fark satırlara "name" eklenmesi.
create or replace function halfino_private.board_write(p_token uuid, p_kind integer, p_period integer, p_score integer, p_nick integer[], p_friends text[] default '{}'::text[])
returns jsonb
language plpgsql security definer set search_path to '' as $$
declare
 today integer := floor((extract(epoch from now())+10800)/86400)::integer;
 current_period integer := case when p_kind=0 then today else (today+3)/7 end;
 me text := encode(sha256(convert_to('halfino-board-'||p_token::text,'UTF8')),'hex');
 answer jsonb;
begin
 if auth.uid() is not null then raise exception 'Guest board only'; end if;
 if p_kind is null or p_kind not in (0,1) or p_token is null or p_period is distinct from current_period or
    p_score is null or p_score<0 or p_score>(case when p_kind=0 then 5000 else 500 end) or
    coalesce(cardinality(p_nick),0)<>3 or coalesce(cardinality(p_friends),0)>100 then
   raise exception 'Invalid score or expired period';
 end if;
 insert into halfino_private.entries as old(player,kind,period,score,a,b,n)
 values(me,p_kind,current_period,p_score,p_nick[1],p_nick[2],p_nick[3])
 on conflict(kind,period,player) do update set score=greatest(old.score,excluded.score),
   a=excluded.a,b=excluded.b,n=excluded.n where old.kind=1 and old.score<excluded.score;
 delete from halfino_private.entries where (kind=0 and period<today-30) or (kind=1 and period<(today+3)/7-5);
 with ranked as (
 select e.player,e.a,e.b,e.n,h.name,e.score,e.player=me as mine,
   rank() over(order by score desc) as pos
 from halfino_private.entries e
   left join halfino_private.board_owners o on o.player=e.player
   left join public.halfy_names h on h.owner=o.owner and not h.hidden
 where kind=p_kind and period=current_period
 ), pals as (
 select *,rank() over(order by score desc) as local_pos from ranked where mine or player=any(p_friends)
 )
 select jsonb_build_object('id',me,'rank',(select pos from ranked where mine),'total',(select count(*) from ranked),
 'friends',(select jsonb_agg(to_jsonb(t)-'player' order by local_pos) from pals t),
 'top',(select jsonb_agg(to_jsonb(t)-'player' order by pos) from (select * from ranked order by pos,player limit 50) t))
 into answer;
 return answer;
end $$;

-- p_secret: kullanıcı adının anahtarı; adı olmayan oyuncuda null gelir ve bağ kurulmaz.
create or replace function public.halfino_scores_v2(p_token uuid, p_secret text, p_kind integer, p_period integer, p_score integer, p_nick integer[], p_friends text[] default '{}'::text[])
returns jsonb
language plpgsql security definer set search_path to '' as $$
declare
 me text := encode(sha256(convert_to('halfino-board-'||p_token::text,'UTF8')),'hex');
 mine text := case when p_secret ~ '^[a-f0-9]{32}$' then encode(sha256(convert_to(p_secret,'UTF8')),'hex') end;
begin
 if exists (select 1 from public.halfy_names where owner=mine) then
   insert into halfino_private.board_owners as o (player,owner) values (me,mine)
   on conflict (player) do update set owner=excluded.owner where o.owner<>excluded.owner;
 else
   delete from halfino_private.board_owners where player=me;
 end if;
 delete from halfino_private.board_owners o where o.player<>me and not exists (select 1 from halfino_private.entries e where e.player=o.player);
 return halfino_private.board_write(p_token,p_kind,p_period,p_score,p_nick,p_friends);
end $$;

revoke all on function public.halfino_scores_v2(uuid,text,integer,integer,integer,integer[],text[]) from public, anon, authenticated;
grant execute on function public.halfino_scores_v2(uuid,text,integer,integer,integer,integer[],text[]) to anon;

commit;
