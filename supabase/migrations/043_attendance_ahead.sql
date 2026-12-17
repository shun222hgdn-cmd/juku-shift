-- 043: 勤怠を今月の末まで先に記録できるように（これまでは今日まで）
do $$
declare
  src text;
begin
  select prosrc into src from pg_proc where oid = 'public.attendance_set(text, date, integer, integer)'::regprocedure;
  if position('p_date > v_today or' in src) = 0 then
    raise exception 'attendance_set が想定と違います';
  end if;
  src := replace(src, 'p_date > v_today or',
    'p_date > (date_trunc(''month'', v_today) + interval ''1 month - 1 day'')::date or');
  execute format('create or replace function public.attendance_set(p_token text, p_date date, p_koma integer, p_jimu integer) returns void language plpgsql security definer set search_path = '''' as %L', src);
end;
$$;
