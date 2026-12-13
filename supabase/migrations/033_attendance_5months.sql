-- 033 勤怠は5か月前の月の1日までさかのぼって記録できる
create or replace function public.attendance_set(p_token text, p_date date, p_koma int, p_jimu int) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v uuid := public.chat_require(p_token);
  v_today date := (now() at time zone 'Asia/Tokyo')::date;
begin
  if p_date is null or p_date > v_today or p_date < (date_trunc('month', v_today) - interval '5 months')::date then
    raise exception 'この日は記録できません' using errcode = '22023';
  end if;
  if p_koma is null then
    delete from public.attendance where teacher_id = v and work_date = p_date;
    return;
  end if;
  if p_koma not between 0 and 12 then
    raise exception 'コマ数は0〜12で入れてください' using errcode = '22023';
  end if;
  if coalesce(p_jimu, 0) not between 0 and 720 then
    raise exception '事務作業は0〜720分で入れてください' using errcode = '22023';
  end if;
  insert into public.attendance (teacher_id, work_date, koma, jimu_min, updated_at) values (v, p_date, p_koma, coalesce(p_jimu, 0), now())
  on conflict (teacher_id, work_date) do update set koma = excluded.koma, jimu_min = excluded.jimu_min, updated_at = now();
end;
$$;
