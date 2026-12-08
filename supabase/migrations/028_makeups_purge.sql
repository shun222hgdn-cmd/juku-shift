-- 028: 振替リストの「済」は1週間で消す（毎日3:00 JST の purge_old で削除。消える前でも見せない）

create or replace function public.purge_old() returns void
language sql security definer set search_path = '' as $$
  delete from public.chat_messages where created_at < now() - interval '1 month';
  delete from public.feedback where status = 'done' and done_at < now() - interval '14 days';
  delete from private.teacher_sessions where last_used < now() - interval '180 days';
  delete from public.recruits where (status <> 'open' and closed_at < now() - interval '30 days') or slot_date < (now() at time zone 'Asia/Tokyo')::date - 30;
  delete from public.makeups where done and done_at < now() - interval '7 days';
$$;
revoke execute on function public.purge_old() from public, anon, authenticated;

drop policy if exists makeups_admin on public.makeups;
create policy makeups_admin on public.makeups for all to authenticated
  using (public.is_admin() and not (done and done_at < now() - interval '7 days'))
  with check (public.is_admin());
