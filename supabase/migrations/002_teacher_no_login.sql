-- 002: 講師はログイン不要にする（anon キーのアクセス＝講師）。運営はログイン＋user_roles='admin'。
-- schema.sql にも同じ内容を反映済み。本番には 2026-12-05 に適用。
create or replace function public.app_role() returns text
language sql stable security definer set search_path = '' as $$
  select case
    when auth.role() = 'anon' then 'teacher'
    else (select role from private.user_roles where user_id = auth.uid())
  end
$$;

grant select on public.app_settings, public.teachers, public.availability, public.submissions,
  public.assignments, public.published_weeks, public.feedback to anon;
grant insert (category, body) on public.feedback to anon;

alter policy settings_read on public.app_settings to anon, authenticated;
alter policy teachers_read on public.teachers to anon, authenticated;
alter policy availability_read on public.availability to anon, authenticated;
alter policy submissions_read on public.submissions to anon, authenticated;
alter policy assignments_read on public.assignments to anon, authenticated;
alter policy published_read on public.published_weeks to anon, authenticated;
alter policy feedback_read on public.feedback to anon, authenticated;
alter policy feedback_insert on public.feedback to anon, authenticated;

grant execute on function public.submit_availability(uuid, date, jsonb, text) to anon;
grant execute on function public.app_role(), public.is_admin(), public.is_staff(), public.week_is_open(date), public.jst_now() to anon;
