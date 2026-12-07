-- 019: LINE前日通知の末尾に「返信しても誰も見ていません」を足す

create or replace function public.line_tomorrow(p_secret text) returns table (to_user text, msg text)
language plpgsql security definer set search_path = '' as $$
declare
  v_d date := (now() at time zone 'Asia/Tokyo')::date + 1;
  v_times text[] := array['9:30〜10:55','11:00〜12:25','12:30〜13:55','14:00〜15:30','15:30〜16:55','17:00〜18:25','18:30〜19:55','20:00〜21:25'];
begin
  if p_secret is null or p_secret <> (select value from public.line_config where key = 'cron_secret') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not exists (select 1 from public.published_weeks w where w.week_start = v_d - (extract(isodow from v_d)::int - 1)) then
    return;
  end if;
  return query
  with lessons as (
    select a.teacher_id, a.period,
           coalesce(cardinality(a.student_ids), 0) + coalesce(jsonb_array_length(a.guests), 0) as n
    from public.assignments a
    where a.slot_date = v_d and a.teacher_id is not null
  ), msgs as (
    select l.teacher_id, k.line_user_id,
      '【明日のシフト】' || extract(month from v_d)::int || '/' || extract(day from v_d)::int
        || '(' || (array['月','火','水','木','金','土','日'])[extract(isodow from v_d)::int] || ')' || chr(10)
        || string_agg(l.period || '限 ' || v_times[l.period] || '　'
             || case when l.n = 0 then '生徒は調整中' else '生徒' || l.n || '人' end, chr(10) order by l.period)
        || chr(10) || 'https://shun222hgdn-cmd.github.io/juku-shift/'
        || chr(10) || chr(10) || '※このLINEは自動送信です。返信しても誰も見ていません。ご用件はアプリのチャットから運営へ連絡してください。' as body
    from lessons l
    join public.line_links k on k.teacher_id = l.teacher_id
    where not exists (select 1 from public.line_sent s where s.sent_for = v_d and s.teacher_id = l.teacher_id)
    group by l.teacher_id, k.line_user_id
  ), mark as (
    insert into public.line_sent (sent_for, teacher_id) select v_d, teacher_id from msgs
    on conflict do nothing returning teacher_id
  )
  select m.line_user_id, m.body from msgs m join mark using (teacher_id);
  delete from public.line_sent where sent_for < v_d - 30;
end;
$$;

