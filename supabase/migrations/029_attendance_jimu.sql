-- 029: 勤怠に「事務作業（分）」を足す
--   講師が日ごとに、授業のコマ数と事務作業の分数を記録する（運営も見られる）。
--   時給と給与の計算は講師の端末の中だけで行い、DBには入れない。
--   事務だけの日は koma = 0 で記録する。

alter table public.attendance add column if not exists jimu_min smallint not null default 0;
alter table public.attendance drop constraint if exists attendance_jimu_min_check;
alter table public.attendance add constraint attendance_jimu_min_check check (jimu_min between 0 and 720);

create or replace function public.attendance_mine(p_token text, p_from date, p_to date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v uuid := public.chat_require(p_token);
begin
  return jsonb_build_object(
    'records', coalesce((select jsonb_agg(jsonb_build_object('date', work_date, 'koma', koma, 'jimu', jimu_min)) from public.attendance
      where teacher_id = v and work_date between p_from and p_to), '[]'::jsonb),
    'shifts', coalesce((select jsonb_agg(jsonb_build_object('date', d, 'count', c)) from (
      select x.slot_date d, count(*) c from public.assignments x
      where x.teacher_id = v and x.slot_date between p_from and p_to
        and exists (select 1 from public.published_weeks w where w.week_start = x.slot_date - (extract(isodow from x.slot_date)::int - 1))
      group by x.slot_date) s), '[]'::jsonb)
  );
end;
$$;

-- コマ数と事務の分数をまとめて記録する。p_koma が null なら、その日の記録を消す（未記録に戻す）
create or replace function public.attendance_set(p_token text, p_date date, p_koma int, p_jimu int) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v uuid := public.chat_require(p_token);
  v_today date := (now() at time zone 'Asia/Tokyo')::date;
begin
  if p_date is null or p_date > v_today or p_date < v_today - 62 then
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

create or replace function public.attendance_admin(p_from date, p_to date) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception '権限がありません' using errcode = '42501'; end if;
  return jsonb_build_object(
    'records', coalesce((select jsonb_agg(jsonb_build_object('teacher_id', teacher_id, 'date', work_date, 'koma', koma, 'jimu', jimu_min)) from public.attendance
      where work_date between p_from and p_to), '[]'::jsonb),
    'shifts', coalesce((select jsonb_agg(jsonb_build_object('teacher_id', t, 'date', d, 'count', c)) from (
      select x.teacher_id t, x.slot_date d, count(*) c from public.assignments x
      where x.teacher_id is not null and x.slot_date between p_from and p_to
      group by x.teacher_id, x.slot_date) s), '[]'::jsonb)
  );
end;
$$;

revoke execute on function public.attendance_set(text, date, int, int) from public;
grant execute on function public.attendance_set(text, date, int, int) to anon, authenticated;
