-- =====================================================================
-- 010: シフト作成は「講師から」でも「生徒から」でも「座席から」でも入れられる
--   ・assignments.teacher_id を null 可に（null＝講師未定。生徒や座席だけ先に決めておける）
--   ・講師も生徒もいない行は保存しない
-- 何度実行しても壊れないように書いてある。
-- =====================================================================

alter table public.assignments alter column teacher_id drop not null;

create or replace function public.save_slot(p_date date, p_period int, p_items jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_item jsonb;
  v_ids uuid[];
  v_found uuid[];
  v_text text;
  v_seen uuid[] := '{}';
  v_seat int;
  v_seats int[] := '{}';
  v_subj jsonb;
  v_teacher uuid;
  v_teachers uuid[] := '{}';
begin
  if not public.is_admin() then
    raise exception '権限がありません' using errcode = '42501';
  end if;
  if extract(isodow from p_date) not between 1 and 6 or p_period not between 1 and 8 then
    raise exception '日付または時限が不正です' using errcode = '22023';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'データが不正です' using errcode = '22023';
  end if;

  delete from public.assignments where slot_date = p_date and period = p_period;
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_teacher := nullif(v_item ->> 'teacher_id', '')::uuid;
    if v_teacher is not null then
      if v_teacher = any (v_teachers) then
        raise exception '同じ講師が同じ時限に2回入っています' using errcode = '22023';
      end if;
      v_teachers := v_teachers || v_teacher;
    end if;

    -- 座席
    v_seat := nullif(v_item ->> 'seat', '')::int;
    if v_seat is not null then
      if v_seat not between 1 and 12 then
        raise exception '座席は1〜12で選んでください' using errcode = '22023';
      end if;
      if v_seat = any (v_seats) then
        raise exception '座席%が2つの授業で使われています', v_seat using errcode = '22023';
      end if;
      v_seats := v_seats || v_seat;
    end if;

    -- 生徒
    v_ids := array(
      select distinct x::uuid
      from jsonb_array_elements_text(coalesce(v_item -> 'student_ids', '[]'::jsonb)) as x
    );
    if v_ids && v_seen then
      raise exception '同じ生徒が同じ時限の2つの授業に入っています' using errcode = '22023';
    end if;
    v_seen := v_seen || v_ids;

    -- 科目（実在する生徒のぶんだけ、空でないものを 4 文字まで残す）
    select coalesce(jsonb_object_agg(k, left(btrim(v), 4)), '{}'::jsonb)
    into v_subj
    from jsonb_each_text(
      case when jsonb_typeof(v_item -> 'subjects') = 'object' then v_item -> 'subjects' else '{}'::jsonb end
    ) as e(k, v)
    where btrim(v) <> '' and k = any (array(select unnest(v_ids)::text));

    select
      coalesce(array_agg(s.id order by s.grade, s.name), '{}'),
      coalesce(string_agg(
        s.name || '(' || public.grade_label(s.grade) || coalesce('/' || (v_subj ->> s.id::text), '') || ')',
        '・' order by s.grade, s.name), '')
    into v_found, v_text
    from public.students s
    where s.id = any (v_ids);

    if cardinality(v_found) <> cardinality(v_ids) then
      raise exception '登録されていない生徒が含まれています' using errcode = '22023';
    end if;
    -- 講師も生徒もいない行は保存しない（座席だけ・メモだけの行）
    if v_teacher is null and cardinality(v_ids) = 0 then
      continue;
    end if;

    insert into public.assignments (slot_date, period, teacher_id, seat, student_ids, subjects, students, note)
    values (
      p_date, p_period, v_teacher,
      v_seat, v_found, v_subj, left(v_text, 600),
      left(coalesce(btrim(v_item ->> 'note'), ''), 200)
    );
  end loop;
end;
$$;

revoke execute on function public.save_slot(date, int, jsonb) from public, anon;
grant execute on function public.save_slot(date, int, jsonb) to authenticated;

notify pgrst, 'reload schema';
