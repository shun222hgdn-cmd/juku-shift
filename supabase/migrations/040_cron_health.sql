-- 040: 毎日の自動処理が止まったら運営に知らせる
--   見張る処理：古いデータの削除・いつもの授業の自動投入・講師へのLINE通知・急募のLINE（夕方）
--   「最後の成功から26時間以上たった」「最後の実行が失敗した」「処理が登録されていない／止められている」を問題とする
--   運営画面の上に表示する（public.admin_cron_status）。運営のLINEをつないでいれば毎朝 8:30 にも送る

create or replace function private.cron_problems() returns text[]
language plpgsql stable security definer set search_path = '' as $$
declare
  v_out text[] := '{}';
  w record;
  v_job record;
  v_last record;
  v_ok timestamptz;
begin
  for w in select * from (values
      ('juku-shift-purge', '古いデータの削除'),
      ('juku-shift-fixed', 'いつもの授業の自動投入'),
      ('juku-shift-line', '講師へのLINE通知'),
      ('juku-shift-line-urgent', '急募のLINE（夕方）')) as t(job, label)
  loop
    select * into v_job from cron.job j where j.jobname = w.job;
    if not found then
      v_out := v_out || (w.label || '：登録されていません');
      continue;
    end if;
    if not v_job.active then
      v_out := v_out || (w.label || '：止められています');
      continue;
    end if;
    select d.status, d.start_time, d.return_message into v_last
      from cron.job_run_details d where d.jobid = v_job.jobid order by d.start_time desc limit 1;
    select max(d.start_time) into v_ok from cron.job_run_details d where d.jobid = v_job.jobid and d.status = 'succeeded';
    if v_last.status is not null and v_last.status not in ('succeeded', 'running', 'starting') then
      v_out := v_out || (w.label || '：前回の実行が失敗しました（' || left(coalesce(v_last.return_message, ''), 80) || '）');
    elsif v_ok is null or v_ok < now() - interval '26 hours' then
      v_out := v_out || (w.label || '：' || case when v_ok is null then 'まだ一度も成功していません'
        else to_char(v_ok at time zone 'Asia/Tokyo', 'FMMM/FMDD HH24:MI') || ' から動いていません' end);
    end if;
  end loop;
  return v_out;
end;
$$;
revoke execute on function private.cron_problems() from public, anon, authenticated;

-- 運営画面用：問題がなければ空の配列
create or replace function public.admin_cron_status() returns text[]
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception '権限がありません' using errcode = '42501';
  end if;
  return private.cron_problems();
end;
$$;
revoke execute on function public.admin_cron_status() from public, anon;
grant execute on function public.admin_cron_status() to authenticated;

-- 毎朝、問題があれば運営のLINEに送る
create or replace function private.cron_health_notify() returns void
language plpgsql security definer set search_path = '' as $$
declare
  v text[] := private.cron_problems();
begin
  if cardinality(v) = 0 or not exists (select 1 from public.line_admin_links) then return; end if;
  insert into public.line_outbox (to_user, msg)
  select line_user_id,
    '【注意】シフトアプリの自動処理が止まっています' || chr(10) || chr(10)
    || array_to_string(v, chr(10)) || chr(10) || chr(10)
    || 'Supabase の管理画面（Integrations → Cron）で確認してください。'
  from public.line_admin_links;
  perform net.http_post(
    url := 'https://qldfuwijzkuuxrrokzay.supabase.co/functions/v1/line',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select value from public.line_config where key = 'cron_secret')),
    body := '{"kind":"outbox"}'::jsonb
  );
end;
$$;
revoke execute on function private.cron_health_notify() from public, anon, authenticated;

do $$
begin
  perform cron.unschedule('juku-shift-health');
exception when others then null;
end;
$$;
select cron.schedule('juku-shift-health', '30 23 * * *', 'select private.cron_health_notify()');  -- 毎朝 8:30 JST
