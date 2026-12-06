-- =====================================================================
-- 009: 退職した講師を削除できるようにする
--   講師を消すと、その講師の提出・〇・チャット・パスワード・過去の担当（シフト）もいっしょに消える。
--   （今までは過去の担当があると消せなかった）
-- 何度実行しても壊れないように書いてある。
-- =====================================================================

do $$
declare c text;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.assignments'::regclass and contype = 'f'
      and confrelid = 'public.teachers'::regclass
  loop
    execute format('alter table public.assignments drop constraint %I', c);
  end loop;
end $$;
alter table public.assignments
  add constraint assignments_teacher_id_fkey foreign key (teacher_id) references public.teachers (id) on delete cascade;

-- 在籍中の講師は消せない（先に「退職」にする）
create or replace function public.teachers_guard_delete() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.active then
    raise exception '在籍中の講師は削除できません。先に「退職」にしてください' using errcode = 'P0001';
  end if;
  return old;
end;
$$;
drop trigger if exists teachers_guard_delete on public.teachers;
create trigger teachers_guard_delete before delete on public.teachers
  for each row execute function public.teachers_guard_delete();

notify pgrst, 'reload schema';
