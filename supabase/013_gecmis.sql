-- SipSync: 012'den sonra bir kez çalıştır. Yalnızca yeni bir okuma fonksiyonu ekler, hiçbir kayda dokunmaz.
-- Eski sayfa ve App Store'daki iPhone sürümü aynen çalışır. Sayfa bu dosyadan önce yayınlanırsa Geçmiş son günlerle yetinir.
begin;

-- Geçmiş sekmesi: kişinin kendi günleri (grafik ve takvim). Su eklenmeyen günler gelmez, sayfa onları sıfır sayar.
-- Aralık en çok 401 gün: bir yıl tek istekte gelir, kimse bütün tabloyu tek seferde taramasın.
-- 'first': ilk kaydın günü, sayfa daha geriye gitmesin. Oturum yoksa null döner, get_profile gibi.
create function public.get_history(p_from date, p_to date, p_token uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare acc uuid;
begin
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then raise exception 'bad_range'; end if;
  select a.id into acc from public.sessions s join public.accounts a on a.id = s.account_id
   where s.token_hash = public.hash_token(p_token) and a.username is not null;
  if acc is null then return null; end if;
  return jsonb_build_object(
    'first', (select min(d.day) from public.drinks d where d.account_id = acc),
    'days', (
      select coalesce(jsonb_agg(jsonb_build_object('day', x.day, 'total', x.total, 'goal', x.goal) order by x.day), '[]'::jsonb)
      from (
        -- hedef: o günün son kaydındaki hedef, seri ve rozetlerle aynı (hit_days)
        select d.day, sum(d.ml) as total, (array_agg(d.goal_ml order by d.id desc))[1] as goal
        from public.drinks d where d.account_id = acc and d.day between p_from and p_to group by d.day) x));
end $$;

revoke execute on function public.get_history from public, anon, authenticated;
grant execute on function public.get_history to anon;

commit;
