-- 022: 講師ごとの「教えられる科目」（○ 教えられる / △ 少しなら / × 教えられない）
--   講師がいつでも更新し、運営は一覧で確認する。skills = { "hs-en1": "o", ... }

create table if not exists public.teacher_skills (
  teacher_id uuid primary key references public.teachers (id) on delete cascade,
  skills jsonb not null default '{}'::jsonb check (jsonb_typeof(skills) = 'object'),
  updated_at timestamptz not null default now()
);
revoke all on public.teacher_skills from anon, authenticated;
alter table public.teacher_skills enable row level security;

create or replace function public.skills_mine(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v uuid := public.chat_require(p_token);
begin
  return coalesce((select jsonb_build_object('skills', skills, 'updated_at', updated_at) from public.teacher_skills where teacher_id = v),
                  jsonb_build_object('skills', '{}'::jsonb, 'updated_at', null));
end;
$$;

create or replace function public.skills_set(p_token text, p_skills jsonb) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  v uuid := public.chat_require(p_token);
  t timestamptz := now();
begin
  if jsonb_typeof(p_skills) <> 'object'
     or (select count(*) from jsonb_object_keys(p_skills)) > 80
     or exists (select 1 from jsonb_each(p_skills) e
                where char_length(e.key) > 12 or e.value not in ('"o"'::jsonb, '"t"'::jsonb, '"x"'::jsonb)) then
    raise exception '入力が正しくありません' using errcode = '22023';
  end if;
  insert into public.teacher_skills (teacher_id, skills, updated_at) values (v, p_skills, t)
  on conflict (teacher_id) do update set skills = excluded.skills, updated_at = t;
  return t;
end;
$$;

create or replace function public.skills_all() returns table (teacher_id uuid, skills jsonb, updated_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception '権限がありません' using errcode = '42501'; end if;
  return query select s.teacher_id, s.skills, s.updated_at from public.teacher_skills s;
end;
$$;

revoke execute on function public.skills_mine(text), public.skills_set(text, jsonb), public.skills_all() from public, anon, authenticated;
grant execute on function public.skills_mine(text), public.skills_set(text, jsonb) to anon, authenticated;
grant execute on function public.skills_all() to authenticated;
