-- =====================================================================
-- 006: 座席はコマごとに運営が決める（1〜12）／生徒ごとに科目
--   ・講師に固定の座番（005 の teachers.seat）はやめる
--   ・assignments.seat … その時限でその講師が座る席（1〜12、未定は null）
--   ・assignments.subjects … { 生徒id: "数学" }。任意
--   ・表示用の students は「山田(中2/数学)・佐藤(高1)」の形にする
-- 何度実行しても壊れないように書いてある。
-- =====================================================================

alter table public.teachers drop column if exists seat;

alter table public.assignments add column if not exists seat smallint;
alter table public.assignments drop constraint if exists assignments_seat_check;
alter table public.assignments add constraint assignments_seat_check check (seat between 1 and 12);
create unique index if not exists assignments_seat_uniq on public.assignments (slot_date, period, seat) where seat is not null;

alter table public.assignments add column if not exists subjects jsonb not null default '{}'::jsonb;
alter table public.assignments drop constraint if exists assignments_subjects_check;
alter table public.assignments add constraint assignments_subjects_check check (jsonb_typeof(subjects) = 'object');

-- 1コマ分の割当をまとめて保存（運営のみ）
--   p_items: [{ teacher_id, seat: 1〜12 | null, student_ids: [uuid...], subjects: { uuid: "数学" }, note }]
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
    -- 座席
    v_seat := nullif(v_item ->> 'seat', '')::int;
    if v_seat is not null then
      if v_seat not between 1 and 12 then
        raise exception '座席は1〜12で選んでください' using errcode = '22023';
      end if;
      if v_seat = any (v_seats) then
        raise exception '座席%に2人の講師が入っています', v_seat using errcode = '22023';
      end if;
      v_seats := v_seats || v_seat;
    end if;

    -- 生徒
    v_ids := array(
      select distinct x::uuid
      from jsonb_array_elements_text(coalesce(v_item -> 'student_ids', '[]'::jsonb)) as x
    );
    if v_ids && v_seen then
      raise exception '同じ生徒が同じ時限に2人の講師に入っています' using errcode = '22023';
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

    insert into public.assignments (slot_date, period, teacher_id, seat, student_ids, subjects, students, note)
    values (
      p_date, p_period, (v_item ->> 'teacher_id')::uuid,
      v_seat, v_found, v_subj, left(v_text, 600),
      left(coalesce(btrim(v_item ->> 'note'), ''), 200)
    );
  end loop;
end;
$$;

revoke execute on function public.save_slot(date, int, jsonb) from public, anon;
grant execute on function public.save_slot(date, int, jsonb) to authenticated;

notify pgrst, 'reload schema';
