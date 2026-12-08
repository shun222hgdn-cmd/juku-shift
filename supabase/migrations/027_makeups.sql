-- 027: 振替リスト（講師が来られなかった等で、振替になった生徒）
--   いつ（日付・時限）、だれ先生の授業か、何の科目かを生徒ごとに残す。振替をしたら「済」にする。
--   運営だけが読み書きできる。生徒を消しても名前と学年は残る。

create table if not exists public.makeups (
  id uuid primary key default gen_random_uuid(),
  slot_date date not null,
  period smallint not null check (period between 1 and 8),
  teacher_name text not null default '' check (char_length(teacher_name) <= 40),
  student_id uuid references public.students(id) on delete set null,
  student_name text not null check (char_length(btrim(student_name)) between 1 and 40),
  grade smallint check (grade between 1 and 12),
  subject text not null default '' check (char_length(subject) <= 20),
  done boolean not null default false,
  done_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists makeups_done_date_idx on public.makeups (done, slot_date);

revoke all on public.makeups from anon, authenticated;
grant select, insert, update, delete on public.makeups to authenticated;
alter table public.makeups enable row level security;
drop policy if exists makeups_admin on public.makeups;
create policy makeups_admin on public.makeups for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
