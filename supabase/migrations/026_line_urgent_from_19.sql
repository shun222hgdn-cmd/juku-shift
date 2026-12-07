-- 026: 運営への急募の通知を「前日19時から当日まで」に広げる（今日の急募 → 明日の授業も前日19時以降なら送る）

create or replace function private.line_urgent_recruit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_now timestamp := now() at time zone 'Asia/Tokyo';
  v_today date := (now() at time zone 'Asia/Tokyo')::date;
  v_times text[] := array['9:30〜10:55','11:00〜12:25','12:30〜13:55','14:00〜15:30','15:30〜16:55','17:00〜18:25','18:30〜19:55','20:00〜21:25'];
  v_msg text;
begin
  -- 前日19時から当日まで（それより前に出た急募は送らない）
  if new.status <> 'open' then return new; end if;
  if not (new.slot_date = v_today or (new.slot_date = v_today + 1 and v_now::time >= time '19:00')) then return new; end if;
  if not exists (select 1 from public.line_admin_links) then return new; end if;
  v_msg := '【緊急】' || case when new.slot_date = v_today then '今日' else '明日' end || 'の急募が出ました' || chr(10)
    || extract(month from new.slot_date)::int || '/' || extract(day from new.slot_date)::int
    || '(' || (array['月','火','水','木','金','土','日'])[extract(isodow from new.slot_date)::int] || ') '
    || new.period || '限 ' || v_times[new.period] || chr(10)
    || '出した人：' || coalesce((select name from public.teachers where id = new.requested_by), '運営') || chr(10)
    || '生徒：' || case when new.students = '' then 'なし' else new.students end
    || case when new.note <> '' then chr(10) || '理由：' || new.note else '' end || chr(10) || chr(10)
    || '代わりに入れる講師を探してください。' || chr(10)
    || 'https://shun222hgdn-cmd.github.io/juku-shift/';
  insert into public.line_outbox (to_user, msg) select line_user_id, v_msg from public.line_admin_links;
  perform net.http_post(
    url := 'https://qldfuwijzkuuxrrokzay.supabase.co/functions/v1/line',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select value from public.line_config where key = 'cron_secret')),
    body := '{"kind":"outbox"}'::jsonb
  );
  return new;
end;
$$;

-- 毎日19時：明日の授業で、まだ埋まっていない急募を運営にまとめて知らせる
create or replace function private.line_urgent_evening() returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_d date := (now() at time zone 'Asia/Tokyo')::date + 1;
  v_times text[] := array['9:30〜10:55','11:00〜12:25','12:30〜13:55','14:00〜15:30','15:30〜16:55','17:00〜18:25','18:30〜19:55','20:00〜21:25'];
  v_list text;
begin
  if not exists (select 1 from public.line_admin_links) then return; end if;
  select string_agg(r.period || '限 ' || v_times[r.period]
           || '　' || case when r.students = '' then '生徒なし' else r.students end
           || '　手を挙げた人 ' || (select count(*) from public.recruit_applies p where p.recruit_id = r.id) || '人',
           chr(10) order by r.period)
    into v_list
    from public.recruits r
   where r.slot_date = v_d and r.status = 'open';
  if v_list is null then return; end if;
  insert into public.line_outbox (to_user, msg)
  select line_user_id,
    '【緊急】明日の急募がまだ埋まっていません' || chr(10)
    || extract(month from v_d)::int || '/' || extract(day from v_d)::int
    || '(' || (array['月','火','水','木','金','土','日'])[extract(isodow from v_d)::int] || ')' || chr(10)
    || v_list || chr(10) || chr(10)
    || '代わりに入れる講師を探してください。' || chr(10)
    || 'https://shun222hgdn-cmd.github.io/juku-shift/'
  from public.line_admin_links;
  perform net.http_post(
    url := 'https://qldfuwijzkuuxrrokzay.supabase.co/functions/v1/line',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select value from public.line_config where key = 'cron_secret')),
    body := '{"kind":"outbox"}'::jsonb
  );
end;
$$;
revoke execute on function private.line_urgent_evening() from public, anon, authenticated;

do $$
begin
  perform cron.unschedule('juku-shift-line-urgent');
exception when others then null;
end;
$$;
select cron.schedule('juku-shift-line-urgent', '0 10 * * *', 'select private.line_urgent_evening()');
