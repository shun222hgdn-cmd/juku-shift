-- 003: 「まだ先すぎる週」と「締切済みの週」でエラーメッセージを分ける（本番 2026-12-05 適用）
create or replace function public.submit_availability(
  p_teacher_id uuid,
  p_week_start date,
  p_slots jsonb,
  p_note text default ''
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_role text := public.app_role();
  v_slot jsonb;
  v_date date;
  v_period int;
begin
  if v_role is null then
    raise exception 'ログインが必要です' using errcode = '42501';
  end if;
  if p_week_start is null or extract(isodow from p_week_start) <> 1 then
    raise exception '週の指定が不正です' using errcode = '22023';
  end if;
  if v_role <> 'admin' and not coalesce(public.week_is_open(p_week_start), false) then
    if p_week_start > public.jst_now()::date + (select max_days_ahead from public.app_settings where id = 1) then
      raise exception 'この週はまだ入力できません。' using errcode = 'P0001';
    end if;
    raise exception 'この週は締切を過ぎているため変更できません。運営に直接連絡してください。' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.teachers where id = p_teacher_id and active) then
    raise exception '講師が見つかりません' using errcode = '22023';
  end if;
  if p_slots is null or jsonb_typeof(p_slots) <> 'array' or jsonb_array_length(p_slots) > 48 then
    raise exception 'データが不正です' using errcode = '22023';
  end if;

  delete from public.availability
   where teacher_id = p_teacher_id and slot_date between p_week_start and p_week_start + 5;

  for v_slot in select * from jsonb_array_elements(p_slots) loop
    v_date := (v_slot ->> 'date')::date;
    v_period := (v_slot ->> 'period')::int;
    if v_date is null or v_date not between p_week_start and p_week_start + 5 or v_period not between 1 and 8 then
      raise exception 'データが不正です' using errcode = '22023';
    end if;
    insert into public.availability (teacher_id, slot_date, period)
    values (p_teacher_id, v_date, v_period)
    on conflict do nothing;
  end loop;

  insert into public.submissions (teacher_id, week_start, note, submitted_at)
  values (p_teacher_id, p_week_start, left(coalesce(btrim(p_note), ''), 500), now())
  on conflict (teacher_id, week_start) do update set note = excluded.note, submitted_at = now();
end;
$$;
