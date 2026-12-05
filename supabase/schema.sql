-- =====================================================================
-- 個別塾 シフト提出・管理アプリ  データベース定義（Supabase / PostgreSQL）
-- Supabase の SQL Editor にこのファイルを丸ごと貼り付けて Run してください。
-- 何度実行しても壊れないように書いてあります（テーブルは if not exists）。
-- =====================================================================

-- ---------- ロール ----------
-- 講師：ログイン不要（anon キーのままのアクセス＝講師として扱う）
-- 運営：Supabase Auth でログインし、private.user_roles に 'admin' と登録されたユーザー
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists private.user_roles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  role text not null check (role in ('teacher', 'admin'))
);
-- private スキーマは API に公開していないが、念のため RLS も有効にしておく（ポリシー無し＝誰も直接読めない）
alter table private.user_roles enable row level security;

-- 今のアクセスのロール。security definer なので private を読める
--   未ログイン（anon）       → 'teacher'
--   ログイン済み＋登録あり   → user_roles の role（'admin'）
--   ログイン済み＋登録なし   → null（何もできない）
create or replace function public.app_role() returns text
language sql stable security definer set search_path = '' as $$
  select case
    when auth.role() = 'anon' then 'teacher'
    else (select role from private.user_roles where user_id = auth.uid())
  end
$$;

create or replace function public.is_admin() returns boolean
language sql stable set search_path = '' as $$
  select coalesce(public.app_role() = 'admin', false)
$$;

create or replace function public.is_staff() returns boolean
language sql stable set search_path = '' as $$
  select public.app_role() is not null
$$;

-- ---------- 設定（1行だけ） ----------
create table if not exists public.app_settings (
  id int primary key default 1 check (id = 1),
  deadline_days int not null default 14 check (deadline_days between 0 and 60),
  max_days_ahead int not null default 31 check (max_days_ahead between 7 and 120),
  notice text not null default '' check (char_length(notice) <= 1000),
  updated_at timestamptz not null default now()
);
insert into public.app_settings (id) values (1) on conflict (id) do nothing;

-- ---------- 日付まわり（すべて日本時間） ----------
create or replace function public.jst_now() returns timestamp
language sql stable set search_path = '' as $$
  select (now() at time zone 'Asia/Tokyo')
$$;

-- 締切前 かつ 入力可能期間内 なら true（講師が変更できる週）
create or replace function public.week_is_open(p_week date) returns boolean
language sql stable set search_path = '' as $$
  select extract(isodow from p_week) = 1
     and public.jst_now() < (p_week - s.deadline_days)::timestamp
     and p_week <= public.jst_now()::date + s.max_days_ahead
  from public.app_settings s
  where s.id = 1
$$;

-- ---------- 講師 ----------
create table if not exists public.teachers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 40),
  active boolean not null default true,
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);
create unique index if not exists teachers_active_name_uq on public.teachers (name) where active;

-- ---------- 〇（入れる時限） ----------
create table if not exists public.availability (
  teacher_id uuid not null references public.teachers (id) on delete cascade,
  slot_date date not null check (extract(isodow from slot_date) between 1 and 6),
  period smallint not null check (period between 1 and 8),
  created_at timestamptz not null default now(),
  primary key (teacher_id, slot_date, period)
);
create index if not exists availability_date_idx on public.availability (slot_date);

-- ---------- 提出記録（0コマ提出＝「入れない」も区別するため） ----------
create table if not exists public.submissions (
  teacher_id uuid not null references public.teachers (id) on delete cascade,
  week_start date not null check (extract(isodow from week_start) = 1),
  note text not null default '' check (char_length(note) <= 500),
  submitted_at timestamptz not null default now(),
  primary key (teacher_id, week_start)
);

-- ---------- 割当（シフト本体） ----------
create table if not exists public.assignments (
  id uuid primary key default gen_random_uuid(),
  slot_date date not null check (extract(isodow from slot_date) between 1 and 6),
  period smallint not null check (period between 1 and 8),
  teacher_id uuid not null references public.teachers (id) on delete restrict,
  students text not null default '' check (char_length(students) <= 100),
  note text not null default '' check (char_length(note) <= 200),
  updated_at timestamptz not null default now(),
  unique (slot_date, period, teacher_id)
);
create index if not exists assignments_date_idx on public.assignments (slot_date);

-- ---------- 公開済みの週 ----------
create table if not exists public.published_weeks (
  week_start date primary key check (extract(isodow from week_start) = 1),
  published_at timestamptz not null default now()
);

-- ---------- 匿名の意見箱 ----------
-- 送信者を特定できる列は持たない。日付も「日」単位だけ。
create table if not exists public.feedback (
  id uuid primary key default gen_random_uuid(),
  category text not null default 'その他' check (category in ('シフト', '業務', '環境', 'その他')),
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  created_on date not null default ((now() at time zone 'Asia/Tokyo')::date),
  status text not null default 'new' check (status in ('new', 'read', 'done')),
  reply text not null default '' check (char_length(reply) <= 2000),
  is_public boolean not null default false
);

-- =====================================================================
-- 権限（GRANT）と行レベルセキュリティ（RLS）
--   講師（anon＝ログインなし）は閲覧と、RPC 経由の提出・意見箱への投稿だけ。
--   運営（admin）はすべて。
--   ※ 講師はパスワード無しなので、URL を知っている人は誰でも講師と同じことができる。
-- =====================================================================
revoke all on public.app_settings, public.teachers, public.availability, public.submissions,
  public.assignments, public.published_weeks, public.feedback from anon, authenticated;

grant select on public.app_settings, public.teachers, public.availability, public.submissions,
  public.assignments, public.published_weeks, public.feedback to anon;
grant insert (category, body) on public.feedback to anon, authenticated;     -- 講師は本文と種類だけ書ける
grant select, update on public.app_settings to authenticated;
grant select, insert, update, delete on public.teachers, public.availability, public.submissions,
  public.assignments, public.published_weeks to authenticated;
grant select, delete on public.feedback to authenticated;
grant update (status, reply, is_public) on public.feedback to authenticated;

alter table public.app_settings enable row level security;
alter table public.teachers enable row level security;
alter table public.availability enable row level security;
alter table public.submissions enable row level security;
alter table public.assignments enable row level security;
alter table public.published_weeks enable row level security;
alter table public.feedback enable row level security;

drop policy if exists settings_read on public.app_settings;
create policy settings_read on public.app_settings for select to anon, authenticated using (public.is_staff());
drop policy if exists settings_admin on public.app_settings;
create policy settings_admin on public.app_settings for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists teachers_read on public.teachers;
create policy teachers_read on public.teachers for select to anon, authenticated using (public.is_staff());
drop policy if exists teachers_admin on public.teachers;
create policy teachers_admin on public.teachers for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- 〇と提出記録：講師は読むだけ（書き込みは締切チェック付きの RPC submit_availability 経由）
drop policy if exists availability_read on public.availability;
create policy availability_read on public.availability for select to anon, authenticated using (public.is_staff());
drop policy if exists availability_admin on public.availability;
create policy availability_admin on public.availability for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists submissions_read on public.submissions;
create policy submissions_read on public.submissions for select to anon, authenticated using (public.is_staff());
drop policy if exists submissions_admin on public.submissions;
create policy submissions_admin on public.submissions for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- 割当：講師は「公開済みの週」だけ見える
drop policy if exists assignments_read on public.assignments;
create policy assignments_read on public.assignments for select to anon, authenticated using (
  public.is_admin()
  or (public.is_staff() and exists (
    select 1 from public.published_weeks pw
    where pw.week_start = assignments.slot_date - (extract(isodow from assignments.slot_date)::int - 1)
  ))
);
drop policy if exists assignments_admin on public.assignments;
create policy assignments_admin on public.assignments for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists published_read on public.published_weeks;
create policy published_read on public.published_weeks for select to anon, authenticated using (public.is_staff());
drop policy if exists published_admin on public.published_weeks;
create policy published_admin on public.published_weeks for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- 意見箱：講師は投稿と「公開された回答」の閲覧だけ
drop policy if exists feedback_read on public.feedback;
create policy feedback_read on public.feedback for select to anon, authenticated using (public.is_admin() or (public.is_staff() and is_public));
drop policy if exists feedback_insert on public.feedback;
create policy feedback_insert on public.feedback for insert to anon, authenticated with check (public.is_staff());
drop policy if exists feedback_admin_update on public.feedback;
create policy feedback_admin_update on public.feedback for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists feedback_admin_delete on public.feedback;
create policy feedback_admin_delete on public.feedback for delete to authenticated using (public.is_admin());

-- =====================================================================
-- RPC
-- =====================================================================

-- 〇の提出（その週の分をまるごと置き換える）。締切はここでサーバー側チェックする。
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

revoke execute on function public.submit_availability(uuid, date, jsonb, text) from public;
grant execute on function public.submit_availability(uuid, date, jsonb, text) to anon, authenticated;
grant execute on function public.app_role(), public.is_admin(), public.is_staff(), public.week_is_open(date), public.jst_now() to anon, authenticated;

-- =====================================================================
-- 生徒・割当の保存・進級（migrations/004_students.sql と同じ内容）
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
