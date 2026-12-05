-- =====================================================================
-- 004: 生徒の登録と、シフトへの「登録済みの生徒」の割り当て
--   ・生徒（名前＋学年）は運営だけが読み書きできる。講師（anon）は生徒一覧を見られない。
--   ・割当には生徒の id を持たせ、表示用の文字列「山田(中2)・佐藤(高1)」は save_slot が作る。
--     講師が見られるのは、公開済みの週の割当に載ったこの文字列だけ。
--   ・promote_students() で全員の学年を1つ上げる（高3 は卒業＝在籍から外す）。
-- 何度実行しても壊れないように書いてある。
-- =====================================================================

-- 学年は 1〜12（1〜6＝小1〜小6、7〜9＝中1〜中3、10〜12＝高1〜高3）
create table if not exists public.students (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 40),
  grade smallint not null check (grade between 1 and 12),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists students_active_grade_idx on public.students (active, grade);

revoke all on public.students from anon, authenticated;
grant select, insert, update, delete on public.students to authenticated;
alter table public.students enable row level security;
drop policy if exists students_admin on public.students;
create policy students_admin on public.students for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- 8 → '中2'
create or replace function public.grade_label(p_grade int) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_grade between 1 and 6 then '小' || p_grade
    when p_grade between 7 and 9 then '中' || (p_grade - 6)
    when p_grade between 10 and 12 then '高' || (p_grade - 9)
    else '?'
  end
$$;

-- 割当に生徒の id を持たせる。表示用の students は学年つきで長くなるので上限を広げる
alter table public.assignments add column if not exists student_ids uuid[] not null default '{}';
alter table public.assignments drop constraint if exists assignments_students_check;
alter table public.assignments add constraint assignments_students_check check (char_length(students) <= 600);

-- 1コマ分の割当をまとめて保存（運営のみ）
--   p_items: [{ teacher_id, student_ids: [uuid...], note }]
create or replace function public.save_slot(p_date date, p_period int, p_items jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_item jsonb;
  v_ids uuid[];
  v_found uuid[];
  v_text text;
  v_seen uuid[] := '{}';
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
    v_ids := array(
      select distinct x::uuid
      from jsonb_array_elements_text(coalesce(v_item -> 'student_ids', '[]'::jsonb)) as x
    );
    if v_ids && v_seen then
      raise exception '同じ生徒が同じ時限に2人の講師に入っています' using errcode = '22023';
    end if;
    v_seen := v_seen || v_ids;

    select
      coalesce(array_agg(s.id order by s.grade, s.name), '{}'),
      coalesce(string_agg(s.name || '(' || public.grade_label(s.grade) || ')', '・' order by s.grade, s.name), '')
    into v_found, v_text
    from public.students s
    where s.id = any (v_ids);

    if cardinality(v_found) <> cardinality(v_ids) then
      raise exception '登録されていない生徒が含まれています' using errcode = '22023';
    end if;

    insert into public.assignments (slot_date, period, teacher_id, student_ids, students, note)
    values (
      p_date, p_period, (v_item ->> 'teacher_id')::uuid,
      v_found, left(v_text, 600),
      left(coalesce(btrim(v_item ->> 'note'), ''), 200)
    );
  end loop;
end;
$$;

-- 全員の学年を1つ上げる（運営のみ）。高3 は卒業として在籍から外す。
-- 返り値: { "promoted": 進級した人数, "graduated": 卒業した人数 }
create or replace function public.promote_students() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_graduated int;
  v_promoted int;
begin
  if not public.is_admin() then
    raise exception '権限がありません' using errcode = '42501';
  end if;
  update public.students set active = false where active and grade >= 12;
  get diagnostics v_graduated = row_count;
  update public.students set grade = grade + 1 where active and grade < 12;
  get diagnostics v_promoted = row_count;
  return jsonb_build_object('promoted', v_promoted, 'graduated', v_graduated);
end;
$$;

revoke execute on function public.save_slot(date, int, jsonb) from public, anon;
revoke execute on function public.promote_students() from public, anon;
grant execute on function public.save_slot(date, int, jsonb) to authenticated;
grant execute on function public.promote_students() to authenticated;
grant execute on function public.grade_label(int) to anon, authenticated;
