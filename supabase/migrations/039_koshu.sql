-- 039: 講習（冬期講習など）の印
--   授業の中の生徒ごとに「講習」を付けられる。座席表PDFで学年の欄が薄い灰色になる
--   登録の生徒は assignments.koshu（生徒 id の配列）、手入力の生徒は guests の各要素の koshu

alter table public.assignments add column if not exists koshu uuid[] not null default '{}';

-- 保存：items の koshu（生徒 id の配列）と guests[].koshu を残す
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
    select coalesce(jsonb_agg(jsonb_build_object('name', n, 'grade', gr, 'subject', sj, 'koshu', ko) order by ord), '[]'::jsonb),
           coalesce(string_agg(
             n || case when gr is not null or sj <> '' then
               '(' || case when gr is null then '—' else public.grade_label(gr) end || case when sj <> '' then '/' || sj else '' end || ')'
             else '' end,
             '・' order by ord), '')
    into v_guests, v_gtext
    from (
      select left(regexp_replace(btrim(coalesce(g ->> 'name', '')), '[・()（）/]', '', 'g'), 20) as n,
             left(regexp_replace(btrim(coalesce(g ->> 'subject', '')), '[・()（）/]', '', 'g'), 4) as sj,
             case when (g ->> 'grade') ~ '^[0-9]{1,2}$' then case when (g ->> 'grade')::int between 1 and 12 then (g ->> 'grade')::int end end as gr,
             coalesce(g -> 'koshu' = 'true'::jsonb, false) as ko,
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

    insert into public.assignments (slot_date, period, teacher_id, teacher_name, seat, student_ids, subjects, guests, students, note, fixed_id, koshu)
    values (
      p_date, p_period, v_teacher, v_tname,
      v_seat, v_found, v_subj, v_guests, left(v_text, 600),
      left(coalesce(btrim(v_item ->> 'note'), ''), 200),
      (select lf.id from public.lesson_fixed lf where lf.id::text = nullif(v_item ->> 'fixed_id', '')),
      array(select sid from unnest(v_found) sid where sid::text in (
        select jsonb_array_elements_text(case when jsonb_typeof(v_item -> 'koshu') = 'array' then v_item -> 'koshu' else '[]'::jsonb end)))
    );
  end loop;
end;
$$;
