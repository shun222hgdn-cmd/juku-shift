-- =====================================================================
-- 013: 講師・生徒の手入力（登録していない人も名前だけで授業に入れられる）
--   assignments.teacher_name … teacher_id が null のときだけ使う講師名（20字まで）
--   assignments.guests … 登録していない生徒 [{name, subject}]（8人まで）。表示文字列にも足す
-- 何度実行しても壊れないように書いてある。
-- =====================================================================

alter table public.assignments add column if not exists teacher_name text not null default '';
alter table public.assignments drop constraint if exists assignments_teacher_name_len;
alter table public.assignments add constraint assignments_teacher_name_len check (char_length(teacher_name) <= 20);
alter table public.assignments add column if not exists guests jsonb not null default '[]'::jsonb;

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
  v_tname text;
  v_guests jsonb;
  v_gtext text;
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
    -- 登録していない講師は名前だけ（手入力）
    v_tname := case when v_teacher is null then left(btrim(coalesce(v_item ->> 'teacher_name', '')), 20) else '' end;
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
    -- 手入力の生徒（区切りに使う記号は消す）
    select coalesce(jsonb_agg(jsonb_build_object('name', n, 'subject', sj) order by ord), '[]'::jsonb),
           coalesce(string_agg(n || case when sj <> '' then '(—/' || sj || ')' else '' end, '・' order by ord), '')
    into v_guests, v_gtext
    from (
      select left(regexp_replace(btrim(coalesce(g ->> 'name', '')), '[・()（）/]', '', 'g'), 20) as n,
             left(regexp_replace(btrim(coalesce(g ->> 'subject', '')), '[・()（）/]', '', 'g'), 4) as sj,
             ord
      from jsonb_array_elements(case when jsonb_typeof(v_item -> 'guests') = 'array' then v_item -> 'guests' else '[]'::jsonb end)
           with ordinality as t(g, ord)
      where jsonb_typeof(g) = 'object'
      limit 8
    ) x
    where n <> '';
    v_text := concat_ws('・', nullif(v_text, ''), nullif(v_gtext, ''));

    -- 講師も生徒もいない行は保存しない（座席だけ・メモだけの行）
    if v_teacher is null and v_tname = '' and cardinality(v_ids) = 0 and jsonb_array_length(v_guests) = 0 then
      continue;
    end if;

    insert into public.assignments (slot_date, period, teacher_id, teacher_name, seat, student_ids, subjects, guests, students, note)
    values (
      p_date, p_period, v_teacher, v_tname,
      v_seat, v_found, v_subj, v_guests, left(v_text, 600),
      left(coalesce(btrim(v_item ->> 'note'), ''), 200)
    );
  end loop;
end;
$$;

create or replace function public.recruit_create(p_date date, p_period int, p_student_ids uuid[], p_note text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  a public.assignments%rowtype;
  v_id uuid;
begin
  if not public.is_admin() then
    raise exception '権限がありません' using errcode = '42501';
  end if;
  if cardinality(coalesce(p_student_ids, '{}')) = 0 then
    raise exception '生徒が入っている授業を選んでください' using errcode = '22023';
  end if;
  select * into a from public.assignments
  where slot_date = p_date and period = p_period and student_ids && p_student_ids
  order by cardinality(student_ids) desc limit 1;
  if not found then
    raise exception '先に授業を保存してください' using errcode = '22023';
  end if;
  if exists (select 1 from public.recruits r where r.status = 'open' and r.slot_date = p_date and r.period = p_period and r.student_ids && a.student_ids) then
    raise exception 'この授業はすでに募集中です' using errcode = '22023';
  end if;
  update public.assignments set teacher_id = null, teacher_name = '', updated_at = now() where id = a.id;
  insert into public.recruits (slot_date, period, student_ids, subjects, students, seat, note)
  values (p_date, p_period, a.student_ids, a.subjects, a.students, a.seat, left(btrim(coalesce(p_note, '')), 200))
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.recruit_choose(p_id uuid, p_teacher uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r public.recruits%rowtype;
  v_a uuid;
  v_seat smallint;
begin
  if not public.is_admin() then
    raise exception '権限がありません' using errcode = '42501';
  end if;
  select * into r from public.recruits where id = p_id for update;
  if not found or r.status <> 'open' then
    raise exception 'この募集はもう閉じています' using errcode = '22023';
  end if;
  if exists (select 1 from public.assignments where slot_date = r.slot_date and period = r.period and teacher_id = p_teacher) then
    raise exception 'この講師は同じ時限に別の授業が入っています' using errcode = '22023';
  end if;
  select id into v_a from public.assignments
  where slot_date = r.slot_date and period = r.period and teacher_id is null and student_ids && r.student_ids
  order by cardinality(student_ids) desc limit 1;
  if v_a is not null then
    update public.assignments set teacher_id = p_teacher, teacher_name = '', updated_at = now() where id = v_a;
  else
    -- 授業が消されていたら作り直す（席が埋まっていれば席は未定）
    v_seat := r.seat;
    if v_seat is not null and exists (select 1 from public.assignments where slot_date = r.slot_date and period = r.period and seat = v_seat) then
      v_seat := null;
    end if;
    insert into public.assignments (slot_date, period, teacher_id, seat, student_ids, subjects, students, note)
    values (r.slot_date, r.period, p_teacher, v_seat, r.student_ids, r.subjects, r.students, '');
  end if;
  update public.recruits set status = 'filled', chosen_teacher = p_teacher, closed_at = now() where id = p_id;
end;
$$;

notify pgrst, 'reload schema';
