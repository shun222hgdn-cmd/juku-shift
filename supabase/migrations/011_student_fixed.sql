-- =====================================================================
-- 011: 生徒の固定授業（毎週 何曜 何限 に 何の科目）
--   ・student_fixed：生徒ごとの固定の授業（運営のみ）
--   ・set_student_fixed：その生徒の固定授業をまとめて置き換える
--   ・apply_fixed：その週に、固定授業の生徒と科目を「講師未定・席未定」で入れる
--     （すでにその時限に入っている生徒は入れない＝何度押しても重ならない）
-- 何度実行しても壊れないように書いてある。
-- =====================================================================

create table if not exists public.student_fixed (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students (id) on delete cascade,
  dow smallint not null check (dow between 1 and 6),        -- 1=月 … 6=土
  period smallint not null check (period between 1 and 8),
  subject text not null default '' check (char_length(subject) <= 4),
  unique (student_id, dow, period)
);
create index if not exists student_fixed_student_idx on public.student_fixed (student_id);

revoke all on public.student_fixed from anon, authenticated;
grant select on public.student_fixed to authenticated;
alter table public.student_fixed enable row level security;
drop policy if exists student_fixed_admin on public.student_fixed;
create policy student_fixed_admin on public.student_fixed for select to authenticated
  using (public.is_admin());

create or replace function public.set_student_fixed(p_student uuid, p_items jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception '権限がありません' using errcode = '42501';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'データが不正です' using errcode = '22023';
  end if;
  if not exists (select 1 from public.students where id = p_student) then
    raise exception '生徒が見つかりません' using errcode = '22023';
  end if;
  delete from public.student_fixed where student_id = p_student;
  insert into public.student_fixed (student_id, dow, period, subject)
  select distinct on ((x ->> 'dow')::smallint, (x ->> 'period')::smallint)
    p_student, (x ->> 'dow')::smallint, (x ->> 'period')::smallint, left(btrim(coalesce(x ->> 'subject', '')), 4)
  from jsonb_array_elements(p_items) as x;
end;
$$;
revoke execute on function public.set_student_fixed(uuid, jsonb) from public, anon;
grant execute on function public.set_student_fixed(uuid, jsonb) to authenticated;

create or replace function public.apply_fixed(p_week_start date) returns int
language plpgsql security definer set search_path = '' as $$
declare
  r record;
  v_date date;
  n int := 0;
begin
  if not public.is_admin() then
    raise exception '権限がありません' using errcode = '42501';
  end if;
  if extract(isodow from p_week_start) <> 1 then
    raise exception '週の始まり（月曜）を指定してください' using errcode = '22023';
  end if;
  for r in
    select f.student_id, f.dow, f.period, f.subject, s.name, s.grade
    from public.student_fixed f
    join public.students s on s.id = f.student_id
    where s.active
    order by f.dow, f.period, s.grade, s.name
  loop
    v_date := p_week_start + (r.dow - 1);
    if exists (
      select 1 from public.assignments a
      where a.slot_date = v_date and a.period = r.period and r.student_id = any (a.student_ids)
    ) then
      continue;
    end if;
    insert into public.assignments (slot_date, period, teacher_id, seat, student_ids, subjects, students, note)
    values (
      v_date, r.period, null, null, array[r.student_id],
      case when r.subject <> '' then jsonb_build_object(r.student_id::text, r.subject) else '{}'::jsonb end,
      r.name || '(' || public.grade_label(r.grade) || coalesce('/' || nullif(r.subject, ''), '') || ')',
      ''
    );
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke execute on function public.apply_fixed(date) from public, anon;
grant execute on function public.apply_fixed(date) to authenticated;

notify pgrst, 'reload schema';
