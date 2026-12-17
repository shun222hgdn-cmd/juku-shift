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
  max_days_ahead int not null default 50 check (max_days_ahead between 7 and 120),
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

-- =====================================================================
-- 007: 運営⇔講師の個別チャット／意見箱の自動削除／入力できる期間を固定
--   ・chat_messages … 運営と講師1人ずつのやりとり。送信から1か月で消える。既読・送信取り消しあり
--   ・講師は「専用リンク」(#k=…) を開いた端末でだけ自分のチャットを読める
--     （講師はログインしないので、名前を選ぶだけでは他人のチャットが読めてしまうため）
--   ・feedback … 「対応済み」にしてから2週間で消える
--   ・app_settings.max_days_ahead は 50 日に固定（画面からは変えない）
-- 何度実行しても壊れないように書いてある。
-- =====================================================================

-- ---------- 入力できる期間：50日に固定 ----------
alter table public.app_settings alter column max_days_ahead set default 50;
update public.app_settings set max_days_ahead = 50 where id = 1;

-- ---------- 意見箱：対応済みにした日時 ----------
alter table public.feedback add column if not exists done_at timestamptz;
update public.feedback set done_at = now() where status = 'done' and done_at is null;

create or replace function public.feedback_set_done_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status = 'done' then
    if tg_op = 'INSERT' or old.status is distinct from 'done' then
      new.done_at := now();
    else
      new.done_at := old.done_at;
    end if;
  else
    new.done_at := null;
  end if;
  return new;
end;
$$;
drop trigger if exists feedback_done_at on public.feedback;
create trigger feedback_done_at before insert or update on public.feedback
  for each row execute function public.feedback_set_done_at();

-- 消える前でも、2週間を過ぎたものは見せない
drop policy if exists feedback_read on public.feedback;
create policy feedback_read on public.feedback for select to anon, authenticated using (
  (public.is_admin() or (public.is_staff() and is_public))
  and not (status = 'done' and done_at < now() - interval '14 days')
);

-- ---------- チャット ----------
create table if not exists private.chat_keys (
  teacher_id uuid primary key references public.teachers(id) on delete cascade,
  token text not null unique,
  created_at timestamptz not null default now()
);
alter table private.chat_keys enable row level security;

create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.teachers(id) on delete cascade,
  from_admin boolean not null,
  body text not null default '' check (char_length(body) <= 1000),
  created_at timestamptz not null default now(),
  read_at timestamptz,
  unsent boolean not null default false
);
create index if not exists chat_messages_teacher_idx on public.chat_messages (teacher_id, created_at);

-- テーブルは直接さわらせない（下の関数だけを通す）
revoke all on public.chat_messages from anon, authenticated;
alter table public.chat_messages enable row level security;

-- 古いものを消す（チャット：送信から1か月、意見箱：対応済みから2週間）
create or replace function public.purge_old() returns void
language sql security definer set search_path = '' as $$
  delete from public.chat_messages where created_at < now() - interval '1 month';
  delete from public.feedback where status = 'done' and done_at < now() - interval '14 days';
$$;
revoke execute on function public.purge_old() from public, anon, authenticated;

-- 専用リンクの token → 講師（在籍中のみ）
create or replace function public.chat_teacher_of(p_token text) returns uuid
language sql stable security definer set search_path = '' as $$
  select k.teacher_id
  from private.chat_keys k join public.teachers t on t.id = k.teacher_id
  where k.token = p_token and t.active and char_length(coalesce(p_token, '')) >= 32
$$;
revoke execute on function public.chat_teacher_of(text) from public, anon, authenticated;

create or replace function public.chat_require(p_token text) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare v uuid := public.chat_teacher_of(p_token);
begin
  if v is null then
    raise exception 'このリンクは使えません。運営から新しいリンクをもらってください' using errcode = '28000';
  end if;
  return v;
end;
$$;
revoke execute on function public.chat_require(text) from public, anon, authenticated;

-- ----- 講師用（専用リンクの token で本人を確かめる） -----
create or replace function public.chat_me(p_token text) returns uuid
language sql stable security definer set search_path = '' as $$
  select public.chat_teacher_of(p_token)
$$;

create or replace function public.chat_list(p_token text, p_mark_read boolean default false)
returns table (id uuid, from_admin boolean, body text, created_at timestamptz, read_at timestamptz, unsent boolean)
language plpgsql security definer set search_path = '' as $$
declare v uuid := public.chat_require(p_token);
begin
  perform public.purge_old();
  if p_mark_read then
    update public.chat_messages m set read_at = now()
    where m.teacher_id = v and m.from_admin and m.read_at is null and not m.unsent;
  end if;
  return query
    select m.id, m.from_admin, m.body, m.created_at, m.read_at, m.unsent
    from public.chat_messages m
    where m.teacher_id = v and m.created_at >= now() - interval '1 month'
    order by m.created_at;
end;
$$;

create or replace function public.chat_unread(p_token text) returns int
language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.chat_messages m
  where m.teacher_id = public.chat_teacher_of(p_token)
    and m.from_admin and m.read_at is null and not m.unsent
    and m.created_at >= now() - interval '1 month'
$$;

create or replace function public.chat_send(p_token text, p_body text) returns void
language plpgsql security definer set search_path = '' as $$
declare v uuid := public.chat_require(p_token);
begin
  if char_length(btrim(coalesce(p_body, ''))) not between 1 and 1000 then
    raise exception 'メッセージは1〜1000文字で入力してください' using errcode = '22023';
  end if;
  insert into public.chat_messages (teacher_id, from_admin, body) values (v, false, btrim(p_body));
end;
$$;

create or replace function public.chat_unsend(p_token text, p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v uuid := public.chat_require(p_token);
begin
  update public.chat_messages m set unsent = true, body = ''
  where m.id = p_id and m.teacher_id = v and not m.from_admin;
end;
$$;

-- ----- 運営用 -----
create or replace function public.chat_admin_threads()
returns table (teacher_id uuid, last_body text, last_at timestamptz, last_from_admin boolean, last_unsent boolean, unread int)
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception '権限がありません' using errcode = '42501';
  end if;
  perform public.purge_old();
  return query
    select t.id, l.body, l.created_at, l.from_admin, l.unsent,
      (select count(*)::int from public.chat_messages u
        where u.teacher_id = t.id and not u.from_admin and u.read_at is null and not u.unsent)
    from public.teachers t
    left join lateral (
      select m.body, m.created_at, m.from_admin, m.unsent from public.chat_messages m
      where m.teacher_id = t.id order by m.created_at desc limit 1
    ) l on true
    where t.active;
end;
$$;

create or replace function public.chat_admin_list(p_teacher uuid, p_mark_read boolean default false)
returns table (id uuid, from_admin boolean, body text, created_at timestamptz, read_at timestamptz, unsent boolean)
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception '権限がありません' using errcode = '42501';
  end if;
  perform public.purge_old();
  if p_mark_read then
    update public.chat_messages m set read_at = now()
    where m.teacher_id = p_teacher and not m.from_admin and m.read_at is null and not m.unsent;
  end if;
  return query
    select m.id, m.from_admin, m.body, m.created_at, m.read_at, m.unsent
    from public.chat_messages m
    where m.teacher_id = p_teacher and m.created_at >= now() - interval '1 month'
    order by m.created_at;
end;
$$;

create or replace function public.chat_admin_send(p_teacher uuid, p_body text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception '権限がありません' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_body, ''))) not between 1 and 1000 then
    raise exception 'メッセージは1〜1000文字で入力してください' using errcode = '22023';
  end if;
  insert into public.chat_messages (teacher_id, from_admin, body) values (p_teacher, true, btrim(p_body));
end;
$$;

create or replace function public.chat_admin_unsend(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception '権限がありません' using errcode = '42501';
  end if;
  update public.chat_messages m set unsent = true, body = '' where m.id = p_id and m.from_admin;
end;
$$;

-- 講師の専用リンク用 token（無ければ作る。p_reset=true で作り直し＝古いリンクは使えなくなる）
create or replace function public.chat_admin_key(p_teacher uuid, p_reset boolean default false) returns text
language plpgsql security definer set search_path = '' as $$
declare v text;
begin
  if not public.is_admin() then
    raise exception '権限がありません' using errcode = '42501';
  end if;
  if p_reset then
    delete from private.chat_keys where teacher_id = p_teacher;
  end if;
  select token into v from private.chat_keys where teacher_id = p_teacher;
  if v is null then
    v := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
    insert into private.chat_keys (teacher_id, token) values (p_teacher, v);
  end if;
  return v;
end;
$$;

revoke execute on function
  public.chat_me(text), public.chat_list(text, boolean), public.chat_unread(text),
  public.chat_send(text, text), public.chat_unsend(text, uuid),
  public.chat_admin_threads(), public.chat_admin_list(uuid, boolean), public.chat_admin_send(uuid, text),
  public.chat_admin_unsend(uuid), public.chat_admin_key(uuid, boolean)
  from public;
grant execute on function
  public.chat_me(text), public.chat_list(text, boolean), public.chat_unread(text),
  public.chat_send(text, text), public.chat_unsend(text, uuid)
  to anon, authenticated;
grant execute on function
  public.chat_admin_threads(), public.chat_admin_list(uuid, boolean), public.chat_admin_send(uuid, text),
  public.chat_admin_unsend(uuid), public.chat_admin_key(uuid, boolean)
  to authenticated;

-- ---------- 毎日1回の自動削除（pg_cron が使えれば） ----------
-- 使えなくても、チャットや意見箱を開いたときに消える／見えなくなるので問題はない
do $$
begin
  create extension if not exists pg_cron;
exception when others then
  raise notice 'pg_cron を有効にできませんでした: %', sqlerrm;
end $$;
do $$
begin
  perform cron.schedule('juku-shift-purge', '0 18 * * *', 'select public.purge_old()');  -- 毎日 3:00 JST
exception when others then
  raise notice '自動削除の予約をできませんでした: %', sqlerrm;
end $$;


-- =====================================================================
-- 008: 講師ごとの軽いパスワード（ID なし：名前を選んでパスワードだけ）
--   ・初めての人は自分でパスワードを決める（4文字以上）。忘れたら運営がリセット → 次に開いたときに決め直す
--   ・正しく入れると「この端末用の合言葉（token）」を返す。端末に覚えるので毎回は聞かない
--   ・提出とチャットは token が必要（なりすまし防止）。運営は不要
--   ・10回続けて間違えると15分ロック
--   ・007 の「チャット専用リンク」はこれに置き換えて廃止
-- 何度実行しても壊れないように書いてある。
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

create table if not exists private.teacher_secrets (
  teacher_id uuid primary key references public.teachers(id) on delete cascade,
  pass_hash text not null,
  failed int not null default 0,
  locked_until timestamptz,
  set_at timestamptz not null default now()
);
alter table private.teacher_secrets enable row level security;

create table if not exists private.teacher_sessions (
  token text primary key,
  teacher_id uuid not null references public.teachers(id) on delete cascade,
  created_at timestamptz not null default now(),
  last_used timestamptz not null default now()
);
create index if not exists teacher_sessions_teacher_idx on private.teacher_sessions (teacher_id);
alter table private.teacher_sessions enable row level security;

-- 専用リンクは廃止
drop function if exists public.chat_me(text);
drop function if exists public.chat_admin_key(uuid, boolean);
drop table if exists private.chat_keys;

-- token → 講師（在籍中のみ）。使われたら last_used を更新（1日1回まで）
create or replace function public.chat_teacher_of(p_token text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  if char_length(coalesce(p_token, '')) < 32 then
    return null;
  end if;
  update private.teacher_sessions s set last_used = now()
  where s.token = p_token and s.last_used < now() - interval '1 day';
  select s.teacher_id into v
  from private.teacher_sessions s join public.teachers t on t.id = s.teacher_id
  where s.token = p_token and t.active;
  return v;
end;
$$;
revoke execute on function public.chat_teacher_of(text) from public, anon, authenticated;

create or replace function public.chat_require(p_token text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v uuid := public.chat_teacher_of(p_token);
begin
  if v is null then
    raise exception 'もう一度パスワードを入れてください' using errcode = '28000';
  end if;
  return v;
end;
$$;
revoke execute on function public.chat_require(text) from public, anon, authenticated;

-- chat_unread は stable だと中で update できないので作り直す
create or replace function public.chat_unread(p_token text) returns int
language plpgsql security definer set search_path = '' as $$
declare v uuid := public.chat_teacher_of(p_token);
begin
  return (select count(*)::int from public.chat_messages m
    where m.teacher_id = v and m.from_admin and m.read_at is null and not m.unsent
      and m.created_at >= now() - interval '1 month');
end;
$$;

-- ---------- パスワード ----------
create or replace function public.teacher_new_session(p_teacher uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare v text := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
begin
  insert into private.teacher_sessions (token, teacher_id) values (v, p_teacher);
  return v;
end;
$$;
revoke execute on function public.teacher_new_session(uuid) from public, anon, authenticated;

-- パスワードが決まっているか（名前を選んだあと、どちらの画面を出すかに使う）
create or replace function public.teacher_has_password(p_teacher uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.teacher_secrets where teacher_id = p_teacher)
$$;

-- 初めてのパスワードを決める（まだ決まっていないときだけ）。token を返す
create or replace function public.teacher_set_password(p_teacher uuid, p_password text) returns text
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.teachers where id = p_teacher and active) then
    raise exception '講師が見つかりません' using errcode = '22023';
  end if;
  if char_length(coalesce(p_password, '')) not between 4 and 32 then
    raise exception 'パスワードは4〜32文字にしてください' using errcode = '22023';
  end if;
  insert into private.teacher_secrets (teacher_id, pass_hash)
  values (p_teacher, extensions.crypt(p_password, extensions.gen_salt('bf', 8)))
  on conflict (teacher_id) do nothing;
  if not found then
    raise exception 'パスワードはもう決まっています。忘れた場合は運営にリセットを頼んでください' using errcode = 'P0001';
  end if;
  return public.teacher_new_session(p_teacher);
end;
$$;

-- パスワードを確かめる。{ token } か { error } を返す（失敗回数を残すため例外にしない）
create or replace function public.teacher_login(p_teacher uuid, p_password text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s private.teacher_secrets;
begin
  select * into s from private.teacher_secrets where teacher_id = p_teacher for update;
  if not found then
    return jsonb_build_object('error', 'まだパスワードが決まっていません');
  end if;
  if s.locked_until is not null and s.locked_until > now() then
    return jsonb_build_object('error', '何度も間違えたため、15分ほど入れません。急ぐときは運営にリセットを頼んでください');
  end if;
  if s.pass_hash = extensions.crypt(coalesce(p_password, ''), s.pass_hash) then
    update private.teacher_secrets set failed = 0, locked_until = null where teacher_id = p_teacher;
    return jsonb_build_object('token', public.teacher_new_session(p_teacher));
  end if;
  if s.failed + 1 >= 10 then
    update private.teacher_secrets set failed = 0, locked_until = now() + interval '15 minutes' where teacher_id = p_teacher;
  else
    update private.teacher_secrets set failed = s.failed + 1 where teacher_id = p_teacher;
  end if;
  return jsonb_build_object('error', 'パスワードが違います');
end;
$$;

-- この端末の token がまだ使えるか（使えれば講師の id）
create or replace function public.teacher_check(p_token text) returns uuid
language sql security definer set search_path = '' as $$
  select public.chat_teacher_of(p_token)
$$;

-- この端末からログアウト
create or replace function public.teacher_logout(p_token text) returns void
language sql security definer set search_path = '' as $$
  delete from private.teacher_sessions where token = p_token
$$;

-- 運営：パスワードをリセット（その講師の全端末がログアウトされる）
create or replace function public.admin_reset_teacher_password(p_teacher uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception '権限がありません' using errcode = '42501';
  end if;
  delete from private.teacher_secrets where teacher_id = p_teacher;
  delete from private.teacher_sessions where teacher_id = p_teacher;
end;
$$;

-- 運営：パスワードを決めている講師の一覧
create or replace function public.admin_teachers_with_password() returns setof uuid
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception '権限がありません' using errcode = '42501';
  end if;
  return query select teacher_id from private.teacher_secrets;
end;
$$;

-- ---------- 提出：講師は token が必要 ----------
drop function if exists public.submit_availability(uuid, date, jsonb, text);
create or replace function public.submit_availability(
  p_token text,
  p_teacher_id uuid,
  p_week_start date,
  p_slots jsonb,
  p_note text default ''
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_admin boolean := public.is_admin();
  v_slot jsonb;
  v_date date;
  v_period int;
begin
  if not v_admin and public.chat_teacher_of(p_token) is distinct from p_teacher_id then
    raise exception 'もう一度パスワードを入れてください' using errcode = '28000';
  end if;
  if p_week_start is null or extract(isodow from p_week_start) <> 1 then
    raise exception '週の指定が不正です' using errcode = '22023';
  end if;
  if not v_admin and not coalesce(public.week_is_open(p_week_start), false) then
    if p_week_start > public.jst_now()::date + (select max_days_ahead from public.app_settings where id = 1) then
      raise exception 'この週はまだ入力できません。' using errcode = 'P0001';
    end if;
    raise exception 'この週は締切を過ぎているため変更できません。チャットで運営に連絡してください。' using errcode = 'P0001';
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

-- 古い端末の token は半年使われなければ消す
create or replace function public.purge_old() returns void
language sql security definer set search_path = '' as $$
  delete from public.chat_messages where created_at < now() - interval '1 month';
  delete from public.feedback where status = 'done' and done_at < now() - interval '14 days';
  delete from private.teacher_sessions where last_used < now() - interval '180 days';
$$;
revoke execute on function public.purge_old() from public, anon, authenticated;

revoke execute on function
  public.teacher_has_password(uuid), public.teacher_set_password(uuid, text), public.teacher_login(uuid, text),
  public.teacher_check(text), public.teacher_logout(text), public.chat_unread(text),
  public.submit_availability(text, uuid, date, jsonb, text),
  public.admin_reset_teacher_password(uuid), public.admin_teachers_with_password()
  from public;
grant execute on function
  public.teacher_has_password(uuid), public.teacher_set_password(uuid, text), public.teacher_login(uuid, text),
  public.teacher_check(text), public.teacher_logout(text), public.chat_unread(text),
  public.submit_availability(text, uuid, date, jsonb, text)
  to anon, authenticated;
grant execute on function public.admin_reset_teacher_password(uuid), public.admin_teachers_with_password() to authenticated;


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


-- =====================================================================
-- 012: 締切後の急な代理講師の募集（急募）
--   運営：授業を選んで「代理を募集」→ その授業の講師を外して募集を出す
--   講師：「入れます」を押す（取り消しも可）
--   運営：手を挙げた人から1人選ぶ → その授業の講師に入り、募集は閉じる
--   テーブルは直接さわれない。全部 RPC 経由。
-- 何度実行しても壊れないように書いてある。
-- =====================================================================

create table if not exists public.recruits (
  id uuid primary key default gen_random_uuid(),
  slot_date date not null,
  period smallint not null check (period between 1 and 8),
  student_ids uuid[] not null default '{}',
  subjects jsonb not null default '{}'::jsonb,
  students text not null default '' check (char_length(students) <= 600),
  seat smallint check (seat between 1 and 12),
  note text not null default '' check (char_length(note) <= 200),
  status text not null default 'open' check (status in ('open', 'filled', 'cancelled')),
  chosen_teacher uuid references public.teachers (id) on delete set null,
  created_at timestamptz not null default now(),
  closed_at timestamptz
);
create index if not exists recruits_date_idx on public.recruits (slot_date);

create table if not exists public.recruit_applies (
  recruit_id uuid not null references public.recruits (id) on delete cascade,
  teacher_id uuid not null references public.teachers (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (recruit_id, teacher_id)
);

revoke all on public.recruits, public.recruit_applies from anon, authenticated;
alter table public.recruits enable row level security;
alter table public.recruit_applies enable row level security;

-- ---------- 運営 ----------
-- その時限の、この生徒たちの授業から講師を外して募集を出す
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
  update public.assignments set teacher_id = null, updated_at = now() where id = a.id;
  insert into public.recruits (slot_date, period, student_ids, subjects, students, seat, note)
  values (p_date, p_period, a.student_ids, a.subjects, a.students, a.seat, left(btrim(coalesce(p_note, '')), 200))
  returning id into v_id;
  return v_id;
end;
$$;

-- 募集の一覧（募集中と、閉じてから14日以内）。手を挙げた講師つき
create or replace function public.recruit_admin_list() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception '権限がありません' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', r.id, 'slot_date', r.slot_date, 'period', r.period, 'students', r.students, 'seat', r.seat,
      'student_ids', r.student_ids,
      'note', r.note, 'status', r.status, 'chosen_teacher', r.chosen_teacher, 'created_at', r.created_at,
      'applicants', coalesce((
        select jsonb_agg(jsonb_build_object('teacher_id', p.teacher_id, 'at', p.created_at) order by p.created_at)
        from public.recruit_applies p where p.recruit_id = r.id
      ), '[]'::jsonb)
    ) order by (r.status = 'open') desc, r.slot_date, r.period)
    from public.recruits r
    where r.status = 'open' or r.closed_at > now() - interval '14 days'
  ), '[]'::jsonb);
end;
$$;

-- 手を挙げた講師から1人選ぶ → 授業の講師に入れて募集を閉じる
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
    update public.assignments set teacher_id = p_teacher, updated_at = now() where id = v_a;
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

create or replace function public.recruit_cancel(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception '権限がありません' using errcode = '42501';
  end if;
  update public.recruits set status = 'cancelled', closed_at = now() where id = p_id and status = 'open';
end;
$$;

-- ---------- 講師（パスワードでもらった token で本人確認） ----------
-- 募集中のもの（今日以降）と、自分が手を挙げて閉じたもの（7日以内）
create or replace function public.recruit_list(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v uuid := public.chat_require(p_token);
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', r.id, 'slot_date', r.slot_date, 'period', r.period, 'students', r.students, 'seat', r.seat,
      'note', r.note, 'status', r.status, 'created_at', r.created_at,
      'applied', exists (select 1 from public.recruit_applies p where p.recruit_id = r.id and p.teacher_id = v),
      'chosen_me', r.chosen_teacher = v
    ) order by (r.status = 'open') desc, r.slot_date, r.period)
    from public.recruits r
    where (r.status = 'open' and r.slot_date >= (now() at time zone 'Asia/Tokyo')::date)
       or (r.status <> 'open' and r.closed_at > now() - interval '7 days'
           and exists (select 1 from public.recruit_applies p where p.recruit_id = r.id and p.teacher_id = v))
  ), '[]'::jsonb);
end;
$$;

create or replace function public.recruit_apply(p_token text, p_id uuid, p_ok boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare v uuid := public.chat_require(p_token);
begin
  if not exists (select 1 from public.recruits where id = p_id and status = 'open') then
    raise exception 'この募集はもう締め切られました' using errcode = '22023';
  end if;
  if p_ok then
    insert into public.recruit_applies (recruit_id, teacher_id) values (p_id, v) on conflict do nothing;
  else
    delete from public.recruit_applies where recruit_id = p_id and teacher_id = v;
  end if;
end;
$$;

-- ---------- 古いものを消す（毎日 3:00 JST の pg_cron から） ----------
create or replace function public.purge_old() returns void
language sql security definer set search_path = '' as $$
  delete from public.chat_messages where created_at < now() - interval '1 month';
  delete from public.feedback where status = 'done' and done_at < now() - interval '14 days';
  delete from private.teacher_sessions where last_used < now() - interval '180 days';
  delete from public.recruits where (status <> 'open' and closed_at < now() - interval '30 days') or slot_date < (now() at time zone 'Asia/Tokyo')::date - 30;
$$;
revoke execute on function public.purge_old() from public, anon, authenticated;

revoke execute on function
  public.recruit_create(date, int, uuid[], text), public.recruit_admin_list(), public.recruit_choose(uuid, uuid),
  public.recruit_cancel(uuid), public.recruit_list(text), public.recruit_apply(text, uuid, boolean)
  from public;
revoke execute on function
  public.recruit_create(date, int, uuid[], text), public.recruit_admin_list(), public.recruit_choose(uuid, uuid),
  public.recruit_cancel(uuid)
  from anon;
grant execute on function
  public.recruit_create(date, int, uuid[], text), public.recruit_admin_list(), public.recruit_choose(uuid, uuid),
  public.recruit_cancel(uuid)
  to authenticated;
grant execute on function public.recruit_list(text), public.recruit_apply(text, uuid, boolean) to anon, authenticated;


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

-- =====================================================================
-- 014: 手入力の生徒にも学年（1〜12、任意）
--   assignments.guests … [{name, grade, subject}]。表示は「名前(中2/数)」、学年なしは「名前(—/数)」
-- 何度実行しても壊れないように書いてある。
-- =====================================================================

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
    select coalesce(jsonb_agg(jsonb_build_object('name', n, 'grade', gr, 'subject', sj) order by ord), '[]'::jsonb),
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

notify pgrst, 'reload schema';
-- =====================================================================
-- 015: 講師が自分の授業の急募を出せる
--   講師：公開済みシフトの自分の授業で「代わりを探す」→ 自分を外して募集を出す
--         決まるまでは自分で取り下げられる（授業は自分に戻る）
--   運営：いつもの急募ページで、手を挙げた人から選ぶ
-- 何度実行しても壊れないように書いてある。
-- =====================================================================

alter table public.recruits add column if not exists requested_by uuid references public.teachers (id) on delete set null;

-- 講師：自分の授業の代わりを募集する
create or replace function public.recruit_request(p_token text, p_assignment uuid, p_note text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v uuid := public.chat_require(p_token);
  a public.assignments%rowtype;
  v_id uuid;
begin
  select * into a from public.assignments where id = p_assignment for update;
  if not found or a.teacher_id is distinct from v then
    raise exception 'あなたの授業ではありません' using errcode = '42501';
  end if;
  if a.slot_date < (now() at time zone 'Asia/Tokyo')::date then
    raise exception '終わった授業です' using errcode = '22023';
  end if;
  if not exists (select 1 from public.published_weeks w where w.week_start = a.slot_date - (extract(isodow from a.slot_date)::int - 1)) then
    raise exception 'まだ公開されていない週です' using errcode = '22023';
  end if;
  if cardinality(a.student_ids) = 0 then
    raise exception '生徒が入っていない授業は運営に連絡してください' using errcode = '22023';
  end if;
  if exists (select 1 from public.recruits r where r.status = 'open' and r.slot_date = a.slot_date and r.period = a.period and r.student_ids && a.student_ids) then
    raise exception 'この授業はすでに募集中です' using errcode = '22023';
  end if;
  update public.assignments set teacher_id = null, teacher_name = '', updated_at = now() where id = a.id;
  insert into public.recruits (slot_date, period, student_ids, subjects, students, seat, note, requested_by)
  values (a.slot_date, a.period, a.student_ids, a.subjects, a.students, a.seat, left(btrim(coalesce(p_note, '')), 200), v)
  returning id into v_id;
  return v_id;
end;
$$;

-- 講師：自分が出した募集を取り下げる（授業は自分に戻す）
create or replace function public.recruit_withdraw(p_token text, p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v uuid := public.chat_require(p_token);
  r public.recruits%rowtype;
  v_a uuid;
begin
  select * into r from public.recruits where id = p_id for update;
  if not found or r.requested_by is distinct from v then
    raise exception 'あなたが出した募集ではありません' using errcode = '42501';
  end if;
  if r.status <> 'open' then
    raise exception 'この募集はもう閉じています' using errcode = '22023';
  end if;
  if not exists (select 1 from public.assignments where slot_date = r.slot_date and period = r.period and teacher_id = v) then
    select id into v_a from public.assignments
    where slot_date = r.slot_date and period = r.period and teacher_id is null and student_ids && r.student_ids
    order by cardinality(student_ids) desc limit 1;
    if v_a is not null then
      update public.assignments set teacher_id = v, teacher_name = '', updated_at = now() where id = v_a;
    end if;
  end if;
  update public.recruits set status = 'cancelled', closed_at = now() where id = p_id;
end;
$$;

-- 講師の一覧：自分が出した募集（mine）も入れる
create or replace function public.recruit_list(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v uuid := public.chat_require(p_token);
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', r.id, 'slot_date', r.slot_date, 'period', r.period, 'students', r.students, 'seat', r.seat,
      'note', r.note, 'status', r.status, 'created_at', r.created_at,
      'applied', exists (select 1 from public.recruit_applies p where p.recruit_id = r.id and p.teacher_id = v),
      'chosen_me', r.chosen_teacher = v,
      'mine', r.requested_by = v
    ) order by (r.status = 'open') desc, r.slot_date, r.period)
    from public.recruits r
    where (r.status = 'open' and r.slot_date >= (now() at time zone 'Asia/Tokyo')::date)
       or (r.status <> 'open' and r.closed_at > now() - interval '7 days'
           and (r.requested_by = v or exists (select 1 from public.recruit_applies p where p.recruit_id = r.id and p.teacher_id = v)))
  ), '[]'::jsonb);
end;
$$;

-- 自分が出した募集には手を挙げられない
create or replace function public.recruit_apply(p_token text, p_id uuid, p_ok boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare v uuid := public.chat_require(p_token);
begin
  if not exists (select 1 from public.recruits where id = p_id and status = 'open') then
    raise exception 'この募集はもう締め切られました' using errcode = '22023';
  end if;
  if exists (select 1 from public.recruits where id = p_id and requested_by = v) then
    raise exception '自分が出した募集です' using errcode = '22023';
  end if;
  if p_ok then
    insert into public.recruit_applies (recruit_id, teacher_id) values (p_id, v) on conflict do nothing;
  else
    delete from public.recruit_applies where recruit_id = p_id and teacher_id = v;
  end if;
end;
$$;

-- 運営の一覧：だれが出した募集か（requested_by）も返す
create or replace function public.recruit_admin_list() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception '権限がありません' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', r.id, 'slot_date', r.slot_date, 'period', r.period, 'students', r.students, 'seat', r.seat,
      'student_ids', r.student_ids,
      'note', r.note, 'status', r.status, 'chosen_teacher', r.chosen_teacher, 'created_at', r.created_at,
      'requested_by', r.requested_by,
      'applicants', coalesce((
        select jsonb_agg(jsonb_build_object('teacher_id', p.teacher_id, 'at', p.created_at) order by p.created_at)
        from public.recruit_applies p where p.recruit_id = r.id
      ), '[]'::jsonb)
    ) order by (r.status = 'open') desc, r.slot_date, r.period)
    from public.recruits r
    where r.status = 'open' or r.closed_at > now() - interval '14 days'
  ), '[]'::jsonb);
end;
$$;

revoke execute on function public.recruit_request(text, uuid, text), public.recruit_withdraw(text, uuid) from public;
grant execute on function public.recruit_request(text, uuid, text), public.recruit_withdraw(text, uuid) to anon, authenticated;

notify pgrst, 'reload schema';

-- =====================================================================
-- 016: 講師の固定（いつも入れる曜日・時限）と、勤怠
--   講師：いつも入れる曜日・時限を登録。変えると運営のチャットに自動で連絡が届く
--   運営：その中から「採用」した枠には、毎週自動で講師だけの授業が入る
--         （運営が消した週はもう入れ直さない＝teacher_fixed_applied に記録）
--   講師：希望を出す画面で、採用された枠を「休み」にできる（締切まで）
--         休みにした枠の自動の授業（生徒なし）は消え、生徒が入っていれば運営に連絡
--   勤怠：講師がその日に担当したコマ数を自分で記録。運営は月ごとに一覧
-- 何度実行しても壊れないように書いてある。
-- =====================================================================

create table if not exists public.teacher_fixed (
  teacher_id uuid not null references public.teachers (id) on delete cascade,
  dow smallint not null check (dow between 1 and 6),
  period smallint not null check (period between 1 and 8),
  adopted boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (teacher_id, dow, period)
);
create table if not exists public.teacher_fixed_applied (
  week_start date not null,
  teacher_id uuid not null references public.teachers (id) on delete cascade,
  dow smallint not null,
  period smallint not null,
  primary key (week_start, teacher_id, dow, period)
);
create table if not exists public.attendance (
  teacher_id uuid not null references public.teachers (id) on delete cascade,
  work_date date not null,
  koma smallint not null check (koma between 0 and 12),
  updated_at timestamptz not null default now(),
  primary key (teacher_id, work_date)
);
revoke all on public.teacher_fixed, public.teacher_fixed_applied, public.attendance from anon, authenticated;
alter table public.teacher_fixed enable row level security;
alter table public.teacher_fixed_applied enable row level security;
alter table public.attendance enable row level security;

-- 「月6」
create or replace function private.slot_label(p_dow int, p_period int) returns text
language sql immutable as $$
  select (array['月','火','水','木','金','土'])[p_dow] || p_period::text
$$;
-- 「12/16(水)7限」
create or replace function private.date_label(p_date date, p_period int) returns text
language sql immutable as $$
  select extract(month from p_date)::int || '/' || extract(day from p_date)::int
      || '(' || (array['月','火','水','木','金','土','日'])[extract(isodow from p_date)::int] || ')' || p_period || '限'
$$;

-- ---------- 自動で入れる本体（チェックなし。中からだけ呼ぶ） ----------
-- 明日から7週先までの、採用された枠に講師だけの授業を入れる。入れた数を返す
create or replace function private.apply_teacher_fixed(p_teacher uuid default null) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_today date := (now() at time zone 'Asia/Tokyo')::date;
  v_d date;
  v_ws date;
  f record;
  n int := 0;
begin
  for v_d in select generate_series(v_today + 1, v_today + 49, interval '1 day')::date loop
    if extract(isodow from v_d) = 7 then continue; end if;
    v_ws := v_d - (extract(isodow from v_d)::int - 1);
    for f in
      select tf.teacher_id, tf.dow, tf.period
      from public.teacher_fixed tf join public.teachers t on t.id = tf.teacher_id and t.active
      where tf.adopted and tf.dow = extract(isodow from v_d) and (p_teacher is null or tf.teacher_id = p_teacher)
    loop
      continue when exists (select 1 from public.teacher_fixed_applied a
        where a.week_start = v_ws and a.teacher_id = f.teacher_id and a.dow = f.dow and a.period = f.period);
      -- その週の希望を出していて、この枠を休みにしている
      continue when exists (select 1 from public.submissions s where s.teacher_id = f.teacher_id and s.week_start = v_ws)
        and not exists (select 1 from public.availability v where v.teacher_id = f.teacher_id and v.slot_date = v_d and v.period = f.period);
      if not exists (select 1 from public.assignments x where x.slot_date = v_d and x.period = f.period and x.teacher_id = f.teacher_id) then
        insert into public.assignments (slot_date, period, teacher_id, seat, student_ids, subjects, students, note)
        values (v_d, f.period, f.teacher_id, null, '{}', '{}', '', '');
        n := n + 1;
      end if;
      insert into public.teacher_fixed_applied (week_start, teacher_id, dow, period)
      values (v_ws, f.teacher_id, f.dow, f.period) on conflict do nothing;
    end loop;
  end loop;
  return n;
end;
$$;
revoke execute on function private.apply_teacher_fixed(uuid) from public, anon, authenticated;

-- 講師がもう入らない枠の、先の自動の授業（生徒なし）を消す
create or replace function private.drop_fixed_lessons(p_teacher uuid, p_dow int, p_period int) returns void
language sql security definer set search_path = '' as $$
  delete from public.assignments x
  where x.teacher_id = p_teacher and x.period = p_period and extract(isodow from x.slot_date) = p_dow
    and x.slot_date > (now() at time zone 'Asia/Tokyo')::date
    and cardinality(x.student_ids) = 0 and jsonb_array_length(coalesce(x.guests, '[]'::jsonb)) = 0 and x.note = '';
  delete from public.teacher_fixed_applied a
  where a.teacher_id = p_teacher and a.dow = p_dow and a.period = p_period
    and a.week_start >= (now() at time zone 'Asia/Tokyo')::date - 6;
$$;
revoke execute on function private.drop_fixed_lessons(uuid, int, int) from public, anon, authenticated;

-- ---------- 講師 ----------
create or replace function public.teacher_fixed_mine(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v uuid := public.chat_require(p_token);
begin
  return coalesce((select jsonb_agg(jsonb_build_object('dow', dow, 'period', period, 'adopted', adopted) order by dow, period)
    from public.teacher_fixed where teacher_id = v), '[]'::jsonb);
end;
$$;

-- いつも入れる枠をまとめて置き換える。変わったら運営のチャットに連絡を入れる
create or replace function public.teacher_fixed_set(p_token text, p_slots jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v uuid := public.chat_require(p_token);
  v_old text;
  v_new text;
  r record;
begin
  if p_slots is null or jsonb_typeof(p_slots) <> 'array' or jsonb_array_length(p_slots) > 48 then
    raise exception 'データが不正です' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(p_slots) e
             where coalesce((e ->> 'dow')::int, 0) not between 1 and 6 or coalesce((e ->> 'period')::int, 0) not between 1 and 8) then
    raise exception 'データが不正です' using errcode = '22023';
  end if;

  select string_agg(private.slot_label(dow, period), '・' order by dow, period) into v_old from public.teacher_fixed where teacher_id = v;
  select string_agg(private.slot_label(d, p), '・' order by d, p) into v_new
    from (select distinct (e ->> 'dow')::int d, (e ->> 'period')::int p from jsonb_array_elements(p_slots) e) n;
  if coalesce(v_old, '') = coalesce(v_new, '') then
    return;
  end if;

  -- やめた枠：採用されていたら、先の自動の授業（生徒なし）も消す
  for r in select tf.dow, tf.period, tf.adopted from public.teacher_fixed tf
           where tf.teacher_id = v and not exists (select 1 from jsonb_array_elements(p_slots) e
             where (e ->> 'dow')::int = tf.dow and (e ->> 'period')::int = tf.period) loop
    if r.adopted then perform private.drop_fixed_lessons(v, r.dow, r.period); end if;
    delete from public.teacher_fixed where teacher_id = v and dow = r.dow and period = r.period;
  end loop;
  insert into public.teacher_fixed (teacher_id, dow, period)
  select distinct v, (e ->> 'dow')::smallint, (e ->> 'period')::smallint from jsonb_array_elements(p_slots) e
  on conflict do nothing;

  insert into public.chat_messages (teacher_id, from_admin, body)
  values (v, false, '【いつも入れる曜日・時限を変更しました】' || chr(10)
    || '前：' || coalesce(v_old, 'なし') || chr(10) || '今：' || coalesce(v_new, 'なし'));
end;
$$;

-- ---------- 運営 ----------
create or replace function public.teacher_fixed_all() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception '権限がありません' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('teacher_id', teacher_id, 'dow', dow, 'period', period, 'adopted', adopted) order by dow, period)
    from public.teacher_fixed), '[]'::jsonb);
end;
$$;

-- 採用する／やめる。採用したらすぐ先の週に入れる
create or replace function public.teacher_fixed_adopt(p_teacher uuid, p_dow int, p_period int, p_adopt boolean) returns int
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception '権限がありません' using errcode = '42501'; end if;
  update public.teacher_fixed set adopted = p_adopt where teacher_id = p_teacher and dow = p_dow and period = p_period;
  if not found then raise exception 'この枠はもう講師が外しています' using errcode = '22023'; end if;
  if p_adopt then
    return private.apply_teacher_fixed(p_teacher);
  end if;
  perform private.drop_fixed_lessons(p_teacher, p_dow, p_period);
  return 0;
end;
$$;

create or replace function public.apply_teacher_fixed() returns int
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception '権限がありません' using errcode = '42501'; end if;
  return private.apply_teacher_fixed(null);
end;
$$;

-- ---------- 提出：採用された枠を休みにしたら、自動の授業を消す／運営に連絡 ----------
create or replace function public.submit_availability(
  p_token text,
  p_teacher_id uuid,
  p_week_start date,
  p_slots jsonb,
  p_note text default ''
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_admin boolean := public.is_admin();
  v_slot jsonb;
  v_date date;
  v_period int;
  v_had boolean;
  v_old date[];
  v_oldp int[];
  f record;
  v_d date;
  v_msg text := '';
begin
  if not v_admin and public.chat_teacher_of(p_token) is distinct from p_teacher_id then
    raise exception 'もう一度パスワードを入れてください' using errcode = '28000';
  end if;
  if p_week_start is null or extract(isodow from p_week_start) <> 1 then
    raise exception '週の指定が不正です' using errcode = '22023';
  end if;
  if not v_admin and not coalesce(public.week_is_open(p_week_start), false) then
    if p_week_start > public.jst_now()::date + (select max_days_ahead from public.app_settings where id = 1) then
      raise exception 'この週はまだ入力できません。' using errcode = 'P0001';
    end if;
    raise exception 'この週は締切を過ぎているため変更できません。チャットで運営に連絡してください。' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.teachers where id = p_teacher_id and active) then
    raise exception '講師が見つかりません' using errcode = '22023';
  end if;
  if p_slots is null or jsonb_typeof(p_slots) <> 'array' or jsonb_array_length(p_slots) > 48 then
    raise exception 'データが不正です' using errcode = '22023';
  end if;

  v_had := exists (select 1 from public.submissions where teacher_id = p_teacher_id and week_start = p_week_start);
  select array_agg(slot_date), array_agg(period::int) into v_old, v_oldp from public.availability
   where teacher_id = p_teacher_id and slot_date between p_week_start and p_week_start + 5;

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

  -- 採用された枠を休みにした
  for f in select tf.dow, tf.period from public.teacher_fixed tf where tf.teacher_id = p_teacher_id and tf.adopted loop
    v_d := p_week_start + f.dow - 1;
    continue when v_d <= (now() at time zone 'Asia/Tokyo')::date;
    continue when exists (select 1 from public.availability where teacher_id = p_teacher_id and slot_date = v_d and period = f.period);
    -- 生徒のいない自動の授業は消す
    delete from public.assignments x
     where x.teacher_id = p_teacher_id and x.slot_date = v_d and x.period = f.period
       and cardinality(x.student_ids) = 0 and jsonb_array_length(coalesce(x.guests, '[]'::jsonb)) = 0 and x.note = '';
    delete from public.teacher_fixed_applied
     where week_start = p_week_start and teacher_id = p_teacher_id and dow = f.dow and period = f.period;
    -- 生徒の入った授業が残っていて、前回は入れる（または初めての提出）なら運営に知らせる
    if exists (select 1 from public.assignments x where x.teacher_id = p_teacher_id and x.slot_date = v_d and x.period = f.period)
       and (not v_had or exists (select 1 from unnest(v_old, v_oldp) as o(d, p) where o.d = v_d and o.p = f.period)) then
      v_msg := v_msg || chr(10) || private.date_label(v_d, f.period);
    end if;
  end loop;
  if v_msg <> '' and not v_admin then
    insert into public.chat_messages (teacher_id, from_admin, body)
    values (p_teacher_id, false, '【お休みの連絡】いつもの授業に入れません' || v_msg);
  end if;

  -- 休みを取り消した枠などを入れ直す
  perform private.apply_teacher_fixed(p_teacher_id);
end;
$$;

-- ---------- 勤怠 ----------
create or replace function public.attendance_mine(p_token text, p_from date, p_to date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v uuid := public.chat_require(p_token);
begin
  return jsonb_build_object(
    'records', coalesce((select jsonb_agg(jsonb_build_object('date', work_date, 'koma', koma)) from public.attendance
      where teacher_id = v and work_date between p_from and p_to), '[]'::jsonb),
    'shifts', coalesce((select jsonb_agg(jsonb_build_object('date', d, 'count', c)) from (
      select x.slot_date d, count(*) c from public.assignments x
      where x.teacher_id = v and x.slot_date between p_from and p_to
        and exists (select 1 from public.published_weeks w where w.week_start = x.slot_date - (extract(isodow from x.slot_date)::int - 1))
      group by x.slot_date) s), '[]'::jsonb)
  );
end;
$$;

create or replace function public.attendance_set(p_token text, p_date date, p_koma int) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v uuid := public.chat_require(p_token);
  v_today date := (now() at time zone 'Asia/Tokyo')::date;
begin
  if p_date is null or p_date > v_today or p_date < v_today - 62 then
    raise exception 'この日は記録できません' using errcode = '22023';
  end if;
  if p_koma is null then
    delete from public.attendance where teacher_id = v and work_date = p_date;
    return;
  end if;
  if p_koma not between 0 and 12 then
    raise exception 'コマ数は0〜12で入れてください' using errcode = '22023';
  end if;
  insert into public.attendance (teacher_id, work_date, koma, updated_at) values (v, p_date, p_koma, now())
  on conflict (teacher_id, work_date) do update set koma = excluded.koma, updated_at = now();
end;
$$;

create or replace function public.attendance_admin(p_from date, p_to date) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception '権限がありません' using errcode = '42501'; end if;
  return jsonb_build_object(
    'records', coalesce((select jsonb_agg(jsonb_build_object('teacher_id', teacher_id, 'date', work_date, 'koma', koma)) from public.attendance
      where work_date between p_from and p_to), '[]'::jsonb),
    'shifts', coalesce((select jsonb_agg(jsonb_build_object('teacher_id', t, 'date', d, 'count', c)) from (
      select x.teacher_id t, x.slot_date d, count(*) c from public.assignments x
      where x.teacher_id is not null and x.slot_date between p_from and p_to
      group by x.teacher_id, x.slot_date) s), '[]'::jsonb)
  );
end;
$$;

revoke execute on function
  public.teacher_fixed_mine(text), public.teacher_fixed_set(text, jsonb), public.teacher_fixed_all(),
  public.teacher_fixed_adopt(uuid, int, int, boolean), public.apply_teacher_fixed(),
  public.attendance_mine(text, date, date), public.attendance_set(text, date, int), public.attendance_admin(date, date)
  from public;
grant execute on function
  public.teacher_fixed_mine(text), public.teacher_fixed_set(text, jsonb),
  public.attendance_mine(text, date, date), public.attendance_set(text, date, int)
  to anon, authenticated;
grant execute on function
  public.teacher_fixed_all(), public.teacher_fixed_adopt(uuid, int, int, boolean), public.apply_teacher_fixed(),
  public.attendance_admin(date, date)
  to authenticated;

-- 毎日 2:00 JST に、先の週へ自動で入れる
do $$
begin
  perform cron.schedule('juku-shift-fixed', '0 17 * * *', 'select private.apply_teacher_fixed(null)');
exception when others then
  raise notice '自動で入れる予約をできませんでした: %', sqlerrm;
end $$;

notify pgrst, 'reload schema';

-- =====================================================================
-- 017: 授業そのものを毎週固定する／いつもの授業のお休みを運営が気づけるように
--   運営：シフト作成で、授業（講師・生徒・科目・席）を「毎週固定」にできる
--         → 明日から7週先まで、同じ曜日・時限に同じ授業が自動で入る
--           （運営が消した週は入れ直さない＝lesson_fixed_applied）
--         講師が登録講師なら、その講師の「いつも入れる枠」も採用済みにする
--   講師：採用済みの枠を休みにすると
--         ・生徒のいない自動の授業は消える
--         ・生徒の入った授業は「講師未定」になる（休みを取り消せば戻る）
--         ・fixed_absences に記録 → 運営のシフト作成に通知・バッジ、チャットにも連絡
-- 何度実行しても壊れないように書いてある。
-- =====================================================================

create table if not exists public.lesson_fixed (
  id uuid primary key default gen_random_uuid(),
  dow smallint not null check (dow between 1 and 6),
  period smallint not null check (period between 1 and 8),
  start_date date not null,
  teacher_id uuid references public.teachers (id) on delete set null,
  teacher_name text not null default '',
  seat smallint check (seat between 1 and 12),
  student_ids uuid[] not null default '{}',
  subjects jsonb not null default '{}'::jsonb,
  guests jsonb not null default '[]'::jsonb,
  note text not null default '',
  created_at timestamptz not null default now()
);
create table if not exists public.lesson_fixed_applied (
  week_start date not null,
  fixed_id uuid not null references public.lesson_fixed (id) on delete cascade,
  primary key (week_start, fixed_id)
);
-- 授業の固定にあわせて運営が入れた「いつもの枠」（固定をやめたら外す）
alter table public.teacher_fixed add column if not exists by_lesson boolean not null default false;
alter table public.assignments add column if not exists fixed_id uuid references public.lesson_fixed (id) on delete set null;

create table if not exists public.fixed_absences (
  teacher_id uuid not null references public.teachers (id) on delete cascade,
  slot_date date not null,
  period smallint not null,
  has_students boolean not null default false,
  lesson_ids uuid[] not null default '{}',
  seen boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (teacher_id, slot_date, period)
);
revoke all on public.lesson_fixed, public.lesson_fixed_applied, public.fixed_absences from anon, authenticated;
alter table public.lesson_fixed enable row level security;
alter table public.lesson_fixed_applied enable row level security;
alter table public.fixed_absences enable row level security;

-- 表示用「山田(中2/数学)・佐藤(高1)」
create or replace function private.lesson_text(p_ids uuid[], p_subj jsonb, p_guests jsonb) returns text
language sql stable set search_path = '' as $$
  select left(concat_ws('・',
    nullif((select string_agg(s.name || '(' || public.grade_label(s.grade) || coalesce('/' || (p_subj ->> s.id::text), '') || ')', '・' order by s.grade, s.name)
            from public.students s where s.id = any (p_ids)), ''),
    nullif((select string_agg((g ->> 'name') ||
              case when (g ->> 'grade') is not null or coalesce(g ->> 'subject', '') <> '' then
                '(' || case when (g ->> 'grade') is null then '—' else public.grade_label((g ->> 'grade')::int) end
                    || case when coalesce(g ->> 'subject', '') <> '' then '/' || (g ->> 'subject') else '' end || ')'
              else '' end, '・' order by o)
            from jsonb_array_elements(coalesce(p_guests, '[]'::jsonb)) with ordinality t(g, o)), '')
  ), 600)
$$;

-- ---------- 固定の授業を先の週へ入れる本体 ----------
create or replace function private.apply_lesson_fixed(p_fixed uuid default null) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_today date := (now() at time zone 'Asia/Tokyo')::date;
  t record;
  v_d date;
  v_ws date;
  v_ids uuid[];
  v_teacher uuid;
  v_tname text;
  v_seat int;
  v_subj jsonb;
  v_ex record;
  n int := 0;
begin
  delete from public.fixed_absences where slot_date < v_today - 14;
  for t in select * from public.lesson_fixed where p_fixed is null or id = p_fixed loop
    v_d := greatest(v_today + 1, t.start_date);
    v_d := v_d + ((t.dow - extract(isodow from v_d)::int + 7) % 7);
    while v_d <= v_today + 49 loop
      v_ws := v_d - (t.dow - 1);
      if not exists (select 1 from public.lesson_fixed_applied a where a.week_start = v_ws and a.fixed_id = t.id) then
        if not exists (select 1 from public.assignments x where x.fixed_id = t.id and x.slot_date = v_d) then
          -- 生徒：在籍中で、同じ時限のほかの授業に入っていない生徒だけ
          v_ids := array(
            select sid from unnest(t.student_ids) sid
            where exists (select 1 from public.students s where s.id = sid and s.active)
              and not exists (select 1 from public.assignments a where a.slot_date = v_d and a.period = t.period and sid = any (a.student_ids)));
          select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) into v_subj from jsonb_each(t.subjects) e(k, v) where k = any (array(select unnest(v_ids)::text));
          -- 講師：在籍中で、その週に休みを出していない
          v_teacher := t.teacher_id;
          if v_teacher is not null and (
               not exists (select 1 from public.teachers x where x.id = v_teacher and x.active)
               or exists (select 1 from public.fixed_absences b where b.teacher_id = v_teacher and b.slot_date = v_d and b.period = t.period)
               or (exists (select 1 from public.submissions s where s.teacher_id = v_teacher and s.week_start = v_ws)
                   and not exists (select 1 from public.availability v where v.teacher_id = v_teacher and v.slot_date = v_d and v.period = t.period))) then
            v_teacher := null;
          end if;
          if v_teacher is not null then
            select * into v_ex from public.assignments x where x.slot_date = v_d and x.period = t.period and x.teacher_id = v_teacher;
            if found then
              -- 講師だけの自動の授業なら置き換える。生徒がいる別の授業なら、こちらは講師未定
              if cardinality(v_ex.student_ids) = 0 and jsonb_array_length(coalesce(v_ex.guests, '[]'::jsonb)) = 0 and v_ex.note = '' then
                delete from public.assignments where id = v_ex.id;
              else
                v_teacher := null;
              end if;
            end if;
          end if;
          v_tname := case when t.teacher_id is null then t.teacher_name else '' end;
          v_seat := t.seat;
          if v_seat is not null and exists (select 1 from public.assignments x where x.slot_date = v_d and x.period = t.period and x.seat = v_seat) then
            v_seat := null;
          end if;
          if v_teacher is not null or v_tname <> '' or cardinality(v_ids) > 0 or jsonb_array_length(t.guests) > 0 then
            insert into public.assignments (slot_date, period, teacher_id, teacher_name, seat, student_ids, subjects, guests, students, note, fixed_id)
            values (v_d, t.period, v_teacher, v_tname, v_seat, v_ids, v_subj, t.guests, private.lesson_text(v_ids, v_subj, t.guests), t.note, t.id);
            n := n + 1;
          end if;
        end if;
        insert into public.lesson_fixed_applied (week_start, fixed_id) values (v_ws, t.id) on conflict do nothing;
      end if;
      v_d := v_d + 7;
    end loop;
  end loop;
  return n;
end;
$$;
revoke execute on function private.apply_lesson_fixed(uuid) from public, anon, authenticated;

-- ---------- 保存（固定の印 fixed_id を引き継ぐ） ----------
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
    select coalesce(jsonb_agg(jsonb_build_object('name', n, 'grade', gr, 'subject', sj) order by ord), '[]'::jsonb),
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

    insert into public.assignments (slot_date, period, teacher_id, teacher_name, seat, student_ids, subjects, guests, students, note, fixed_id)
    values (
      p_date, p_period, v_teacher, v_tname,
      v_seat, v_found, v_subj, v_guests, left(v_text, 600),
      left(coalesce(btrim(v_item ->> 'note'), ''), 200),
      (select lf.id from public.lesson_fixed lf where lf.id::text = nullif(v_item ->> 'fixed_id', ''))
    );
  end loop;
end;
$$;

-- ---------- 運営：授業を毎週固定する ----------
-- p_items は save_slot と同じ。その中の1つに fixed_id = p_fixed_id を入れて送る
create or replace function public.lesson_fix(p_date date, p_period int, p_items jsonb, p_fixed_id uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare
  a record;
begin
  if not public.is_admin() then raise exception '権限がありません' using errcode = '42501'; end if;
  if p_fixed_id is null or exists (select 1 from public.lesson_fixed where id = p_fixed_id) then
    raise exception 'データが不正です' using errcode = '22023';
  end if;
  insert into public.lesson_fixed (id, dow, period, start_date) values (p_fixed_id, extract(isodow from p_date)::int, p_period, p_date);
  perform public.save_slot(p_date, p_period, p_items);
  select * into a from public.assignments where fixed_id = p_fixed_id and slot_date = p_date and period = p_period;
  if not found then
    raise exception '講師か生徒が入った授業だけ固定できます' using errcode = '22023';
  end if;
  update public.lesson_fixed set teacher_id = a.teacher_id, teacher_name = a.teacher_name, seat = a.seat,
    student_ids = a.student_ids, subjects = a.subjects, guests = a.guests, note = a.note
  where id = p_fixed_id;
  insert into public.lesson_fixed_applied (week_start, fixed_id)
  values (p_date - (extract(isodow from p_date)::int - 1), p_fixed_id) on conflict do nothing;
  -- 講師の「いつも入れる枠」も採用済みに
  if a.teacher_id is not null then
    insert into public.teacher_fixed (teacher_id, dow, period, adopted, by_lesson)
    values (a.teacher_id, extract(isodow from p_date)::int, p_period, true, true)
    on conflict (teacher_id, dow, period) do update set adopted = true;
  end if;
  return private.apply_lesson_fixed(p_fixed_id);
end;
$$;

-- 固定をやめる。p_after より後の週に入っている同じ固定の授業も消す。消した数を返す
create or replace function public.lesson_unfix(p_fixed_id uuid, p_after date) returns int
language plpgsql security definer set search_path = '' as $$
declare
  n int;
  t record;
begin
  if not public.is_admin() then raise exception '権限がありません' using errcode = '42501'; end if;
  select * into t from public.lesson_fixed where id = p_fixed_id;
  delete from public.assignments where fixed_id = p_fixed_id and slot_date > p_after;
  get diagnostics n = row_count;
  delete from public.lesson_fixed where id = p_fixed_id;
  -- 固定のときに入れた「いつもの枠」は外す（講師が自分で登録した枠はそのまま）
  if t.teacher_id is not null and not exists (select 1 from public.lesson_fixed f where f.teacher_id = t.teacher_id and f.dow = t.dow and f.period = t.period) then
    delete from public.teacher_fixed where teacher_id = t.teacher_id and dow = t.dow and period = t.period and by_lesson;
    if found then perform private.drop_fixed_lessons(t.teacher_id, t.dow, t.period); end if;
  end if;
  return n;
end;
$$;

-- ---------- 運営：お休みの一覧と確認 ----------
create or replace function public.fixed_absences_admin() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception '権限がありません' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'teacher_id', b.teacher_id, 'slot_date', b.slot_date, 'period', b.period, 'has_students', b.has_students, 'seen', b.seen,
      'students', coalesce((select string_agg(x.students, '・') from public.assignments x
                            where x.slot_date = b.slot_date and x.period = b.period and x.id = any (b.lesson_ids) and x.students <> ''), ''))
      order by b.slot_date, b.period)
    from public.fixed_absences b
    where b.slot_date >= (now() at time zone 'Asia/Tokyo')::date), '[]'::jsonb);
end;
$$;

-- p_teacher が null ならすべて確認済みに
create or replace function public.fixed_absences_seen(p_teacher uuid default null, p_date date default null, p_period int default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception '権限がありません' using errcode = '42501'; end if;
  update public.fixed_absences set seen = true
  where p_teacher is null or (teacher_id = p_teacher and slot_date = p_date and period = p_period);
end;
$$;

create or replace function public.apply_teacher_fixed() returns int
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception '権限がありません' using errcode = '42501'; end if;
  return private.apply_lesson_fixed(null) + private.apply_teacher_fixed(null);
end;
$$;

-- ---------- 提出：採用された枠の休み ----------
create or replace function public.submit_availability(
  p_token text,
  p_teacher_id uuid,
  p_week_start date,
  p_slots jsonb,
  p_note text default ''
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_admin boolean := public.is_admin();
  v_slot jsonb;
  v_date date;
  v_period int;
  f record;
  v_d date;
  v_ids uuid[];
  v_off text := '';
  v_back text := '';
begin
  if not v_admin and public.chat_teacher_of(p_token) is distinct from p_teacher_id then
    raise exception 'もう一度パスワードを入れてください' using errcode = '28000';
  end if;
  if p_week_start is null or extract(isodow from p_week_start) <> 1 then
    raise exception '週の指定が不正です' using errcode = '22023';
  end if;
  if not v_admin and not coalesce(public.week_is_open(p_week_start), false) then
    if p_week_start > public.jst_now()::date + (select max_days_ahead from public.app_settings where id = 1) then
      raise exception 'この週はまだ入力できません。' using errcode = 'P0001';
    end if;
    raise exception 'この週は締切を過ぎているため変更できません。チャットで運営に連絡してください。' using errcode = 'P0001';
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

  for f in select tf.dow, tf.period from public.teacher_fixed tf where tf.teacher_id = p_teacher_id and tf.adopted loop
    v_d := p_week_start + f.dow - 1;
    continue when v_d <= (now() at time zone 'Asia/Tokyo')::date;
    if exists (select 1 from public.availability where teacher_id = p_teacher_id and slot_date = v_d and period = f.period) then
      -- 休みを取り消した：講師未定にした授業を戻す
      select lesson_ids into v_ids from public.fixed_absences where teacher_id = p_teacher_id and slot_date = v_d and period = f.period;
      if found then
        update public.assignments x set teacher_id = p_teacher_id
         where x.id = any (v_ids) and x.teacher_id is null and x.teacher_name = ''
           and not exists (select 1 from public.assignments y where y.slot_date = v_d and y.period = f.period and y.teacher_id = p_teacher_id);
        delete from public.fixed_absences where teacher_id = p_teacher_id and slot_date = v_d and period = f.period;
        v_back := v_back || chr(10) || private.date_label(v_d, f.period);
      end if;
      continue;
    end if;
    -- 休み：生徒のいない自動の授業は消し、生徒の入った授業は講師未定に
    delete from public.assignments x
     where x.teacher_id = p_teacher_id and x.slot_date = v_d and x.period = f.period
       and cardinality(x.student_ids) = 0 and jsonb_array_length(coalesce(x.guests, '[]'::jsonb)) = 0 and x.note = '';
    delete from public.teacher_fixed_applied
     where week_start = p_week_start and teacher_id = p_teacher_id and dow = f.dow and period = f.period;
    with u as (
      update public.assignments x set teacher_id = null
       where x.teacher_id = p_teacher_id and x.slot_date = v_d and x.period = f.period
      returning x.id)
    select coalesce(array_agg(id), '{}') into v_ids from u;
    if not exists (select 1 from public.fixed_absences where teacher_id = p_teacher_id and slot_date = v_d and period = f.period) then
      insert into public.fixed_absences (teacher_id, slot_date, period, has_students, lesson_ids)
      values (p_teacher_id, v_d, f.period, cardinality(v_ids) > 0, v_ids);
      v_off := v_off || chr(10) || private.date_label(v_d, f.period) || case when cardinality(v_ids) > 0 then '（生徒あり→講師未定）' else '' end;
    elsif cardinality(v_ids) > 0 then
      update public.fixed_absences set has_students = true, lesson_ids = lesson_ids || v_ids, seen = false
       where teacher_id = p_teacher_id and slot_date = v_d and period = f.period;
    end if;
  end loop;
  if not v_admin then
    if v_off <> '' then
      insert into public.chat_messages (teacher_id, from_admin, body)
      values (p_teacher_id, false, '【お休みの連絡】いつもの授業に入れません' || v_off);
    end if;
    if v_back <> '' then
      insert into public.chat_messages (teacher_id, from_admin, body)
      values (p_teacher_id, false, '【お休みの取り消し】やっぱり入れます' || v_back);
    end if;
  end if;

  perform private.apply_lesson_fixed(null);
  perform private.apply_teacher_fixed(p_teacher_id);
end;
$$;

revoke execute on function
  public.lesson_fix(date, int, jsonb, uuid), public.lesson_unfix(uuid, date),
  public.fixed_absences_admin(), public.fixed_absences_seen(uuid, date, int)
  from public, anon;
grant execute on function
  public.lesson_fix(date, int, jsonb, uuid), public.lesson_unfix(uuid, date),
  public.fixed_absences_admin(), public.fixed_absences_seen(uuid, date, int)
  to authenticated;

-- 毎日 2:00 JST：固定の授業 → いつもの枠 の順で先の週へ
do $$
begin
  perform cron.unschedule('juku-shift-fixed');
exception when others then null;
end $$;
do $$
begin
  perform cron.schedule('juku-shift-fixed', '0 17 * * *', 'select private.apply_lesson_fixed(null); select private.apply_teacher_fixed(null)');
exception when others then
  raise notice '自動で入れる予約をできませんでした: %', sqlerrm;
end $$;

notify pgrst, 'reload schema';
-- 018: LINE公式アカウントで、勤務の前日に講師へシフトを知らせる
--   講師がアプリで6桁の番号を出す → 公式アカウントに送る → Edge Function(line) が講師とLINEをつなぐ
--   毎日18:00(JST)に pg_cron が Edge Function を呼び、翌日に授業がある講師へ送る

create extension if not exists pg_net;

create table if not exists public.line_links (
  teacher_id uuid primary key references public.teachers (id) on delete cascade,
  line_user_id text not null unique,
  linked_at timestamptz not null default now()
);
create table if not exists public.line_link_codes (
  code text primary key,
  teacher_id uuid not null unique references public.teachers (id) on delete cascade,
  expires_at timestamptz not null
);
create table if not exists public.line_sent (
  sent_for date not null,
  teacher_id uuid not null references public.teachers (id) on delete cascade,
  sent_at timestamptz not null default now(),
  primary key (sent_for, teacher_id)
);
-- cron から Edge Function を呼ぶときの合言葉（人が触らない）
create table if not exists public.line_config (
  key text primary key,
  value text not null
);
revoke all on public.line_links, public.line_link_codes, public.line_sent, public.line_config from anon, authenticated;
alter table public.line_links enable row level security;
alter table public.line_link_codes enable row level security;
alter table public.line_sent enable row level security;
alter table public.line_config enable row level security;
insert into public.line_config (key, value)
values ('cron_secret', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
on conflict (key) do nothing;

-- ---------- 講師用 ----------
create or replace function public.line_status(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v uuid := public.chat_require(p_token);
begin
  return jsonb_build_object(
    'linked', exists (select 1 from public.line_links where teacher_id = v),
    'code', (select code from public.line_link_codes where teacher_id = v and expires_at > now())
  );
end;
$$;

-- 6桁の番号を出す（30分有効、出し直すと前の番号は使えない）
create or replace function public.line_code(p_token text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v uuid := public.chat_require(p_token);
  c text;
begin
  delete from public.line_link_codes where expires_at < now();
  loop
    c := lpad((floor(random() * 1000000))::int::text, 6, '0');
    exit when not exists (select 1 from public.line_link_codes where code = c);
  end loop;
  insert into public.line_link_codes (code, teacher_id, expires_at) values (c, v, now() + interval '30 minutes')
  on conflict (teacher_id) do update set code = excluded.code, expires_at = excluded.expires_at;
  return c;
end;
$$;

create or replace function public.line_unlink(p_token text) returns void
language plpgsql security definer set search_path = '' as $$
declare v uuid := public.chat_require(p_token);
begin
  delete from public.line_links where teacher_id = v;
end;
$$;

-- 運営：だれがLINE通知を受け取っているか
create or replace function public.line_linked_admin() returns setof uuid
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception '権限がありません' using errcode = '42501'; end if;
  return query select teacher_id from public.line_links;
end;
$$;

-- ---------- Edge Function(line) 用（service_role だけ） ----------
-- 番号でつなぐ。つないだ講師の名前を返す（番号違い・期限切れは null）
create or replace function public.line_link_by_code(p_code text, p_user text) returns text
language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  delete from public.line_link_codes where code = btrim(p_code) and expires_at > now() returning teacher_id into v;
  if v is null then return null; end if;
  delete from public.line_links where line_user_id = p_user or teacher_id = v;
  insert into public.line_links (teacher_id, line_user_id) values (v, p_user);
  return (select name from public.teachers where id = v);
end;
$$;

-- ブロックされたら外す
create or replace function public.line_forget(p_user text) returns void
language sql security definer set search_path = '' as $$
  delete from public.line_links where line_user_id = p_user
$$;

-- 明日の授業がある講師への文面（送ったことにして返す。1人1日1通）
create or replace function public.line_tomorrow(p_secret text) returns table (to_user text, msg text)
language plpgsql security definer set search_path = '' as $$
declare
  v_d date := (now() at time zone 'Asia/Tokyo')::date + 1;
  v_times text[] := array['9:30〜10:55','11:00〜12:25','12:30〜13:55','14:00〜15:30','15:30〜16:55','17:00〜18:25','18:30〜19:55','20:00〜21:25'];
begin
  if p_secret is null or p_secret <> (select value from public.line_config where key = 'cron_secret') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not exists (select 1 from public.published_weeks w where w.week_start = v_d - (extract(isodow from v_d)::int - 1)) then
    return;
  end if;
  return query
  with lessons as (
    select a.teacher_id, a.period,
           coalesce(cardinality(a.student_ids), 0) + coalesce(jsonb_array_length(a.guests), 0) as n
    from public.assignments a
    where a.slot_date = v_d and a.teacher_id is not null
  ), msgs as (
    select l.teacher_id, k.line_user_id,
      '【明日のシフト】' || extract(month from v_d)::int || '/' || extract(day from v_d)::int
        || '(' || (array['月','火','水','木','金','土','日'])[extract(isodow from v_d)::int] || ')' || chr(10)
        || string_agg(l.period || '限 ' || v_times[l.period] || '　'
             || case when l.n = 0 then '生徒は調整中' else '生徒' || l.n || '人' end, chr(10) order by l.period)
        || chr(10) || 'https://shun222hgdn-cmd.github.io/juku-shift/' as body
    from lessons l
    join public.line_links k on k.teacher_id = l.teacher_id
    where not exists (select 1 from public.line_sent s where s.sent_for = v_d and s.teacher_id = l.teacher_id)
    group by l.teacher_id, k.line_user_id
  ), mark as (
    insert into public.line_sent (sent_for, teacher_id) select v_d, teacher_id from msgs
    on conflict do nothing returning teacher_id
  )
  select m.line_user_id, m.body from msgs m join mark using (teacher_id);
  delete from public.line_sent where sent_for < v_d - 30;
end;
$$;

revoke execute on function
  public.line_status(text), public.line_code(text), public.line_unlink(text), public.line_linked_admin(),
  public.line_link_by_code(text, text), public.line_forget(text), public.line_tomorrow(text)
  from public, anon, authenticated;
grant execute on function public.line_status(text), public.line_code(text), public.line_unlink(text) to anon, authenticated;
grant execute on function public.line_linked_admin() to authenticated;
grant execute on function public.line_link_by_code(text, text), public.line_forget(text), public.line_tomorrow(text) to service_role;

-- 毎日 18:00 JST に Edge Function を呼ぶ
do $$
begin
  perform cron.unschedule('juku-shift-line');
exception when others then null;
end;
$$;
select cron.schedule('juku-shift-line', '0 9 * * *', $cron$
  select net.http_post(
    url := 'https://qldfuwijzkuuxrrokzay.supabase.co/functions/v1/line',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select value from public.line_config where key = 'cron_secret')),
    body := '{}'::jsonb
  )
$cron$);

-- 019: LINE前日通知の末尾に「返信しても誰も見ていません」を足す

create or replace function public.line_tomorrow(p_secret text) returns table (to_user text, msg text)
language plpgsql security definer set search_path = '' as $$
declare
  v_d date := (now() at time zone 'Asia/Tokyo')::date + 1;
  v_times text[] := array['9:30〜10:55','11:00〜12:25','12:30〜13:55','14:00〜15:30','15:30〜16:55','17:00〜18:25','18:30〜19:55','20:00〜21:25'];
begin
  if p_secret is null or p_secret <> (select value from public.line_config where key = 'cron_secret') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not exists (select 1 from public.published_weeks w where w.week_start = v_d - (extract(isodow from v_d)::int - 1)) then
    return;
  end if;
  return query
  with lessons as (
    select a.teacher_id, a.period,
           coalesce(cardinality(a.student_ids), 0) + coalesce(jsonb_array_length(a.guests), 0) as n
    from public.assignments a
    where a.slot_date = v_d and a.teacher_id is not null
  ), msgs as (
    select l.teacher_id, k.line_user_id,
      '【明日のシフト】' || extract(month from v_d)::int || '/' || extract(day from v_d)::int
        || '(' || (array['月','火','水','木','金','土','日'])[extract(isodow from v_d)::int] || ')' || chr(10)
        || string_agg(l.period || '限 ' || v_times[l.period] || '　'
             || case when l.n = 0 then '生徒は調整中' else '生徒' || l.n || '人' end, chr(10) order by l.period)
        || chr(10) || 'https://shun222hgdn-cmd.github.io/juku-shift/'
        || chr(10) || chr(10) || '※このLINEは自動送信です。返信しても誰も見ていません。ご用件はアプリのチャットから運営へ連絡してください。' as body
    from lessons l
    join public.line_links k on k.teacher_id = l.teacher_id
    where not exists (select 1 from public.line_sent s where s.sent_for = v_d and s.teacher_id = l.teacher_id)
    group by l.teacher_id, k.line_user_id
  ), mark as (
    insert into public.line_sent (sent_for, teacher_id) select v_d, teacher_id from msgs
    on conflict do nothing returning teacher_id
  )
  select m.line_user_id, m.body from msgs m join mark using (teacher_id);
  delete from public.line_sent where sent_for < v_d - 30;
end;
$$;

-- 020: 講師が自分のパスワードを決める前に、運営が配る「最初のパスワード」を入れてもらう
--   値はリポジトリに書かない。SQL エディタで次を実行して決める（変えるときも同じ）:
--   insert into private.app_config (key, value) values ('teacher_initial', extensions.crypt('ここに値', extensions.gen_salt('bf', 8)))
--   on conflict (key) do update set value = excluded.value;

create table if not exists private.app_config (
  key text primary key,
  value text not null
);
-- 総当たり対策：全講師あわせて1時間に30回まで
create table if not exists private.initial_attempts (
  at timestamptz not null default now()
);

create or replace function private.initial_ok(p_initial text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare h text := (select value from private.app_config where key = 'teacher_initial');
begin
  delete from private.initial_attempts where at < now() - interval '1 hour';
  if (select count(*) from private.initial_attempts) >= 30 then
    raise exception '何度も間違えたため、しばらく入れません。運営に連絡してください' using errcode = 'P0001';
  end if;
  if h is not null and h = extensions.crypt(coalesce(p_initial, ''), h) then
    return true;
  end if;
  insert into private.initial_attempts default values;
  return false;
end;
$$;

-- 最初のパスワードが合っているか（合っていれば次の画面へ）
create or replace function public.teacher_check_initial(p_teacher uuid, p_initial text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from private.teacher_secrets where teacher_id = p_teacher) then
    raise exception 'パスワードはもう決まっています' using errcode = 'P0001';
  end if;
  return private.initial_ok(p_initial);
end;
$$;

-- 自分のパスワードを決める（最初のパスワードも一緒に確かめる）。{ token } か { error } を返す
--   間違いの回数を残すため、最初のパスワード違いは例外にしない
create or replace function public.teacher_set_password(p_teacher uuid, p_password text, p_initial text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.teachers where id = p_teacher and active) then
    raise exception '講師が見つかりません' using errcode = '22023';
  end if;
  if char_length(coalesce(p_password, '')) not between 4 and 32 then
    raise exception 'パスワードは4〜32文字にしてください' using errcode = '22023';
  end if;
  if not private.initial_ok(p_initial) then
    return jsonb_build_object('error', '最初のパスワードが違います');
  end if;
  insert into private.teacher_secrets (teacher_id, pass_hash)
  values (p_teacher, extensions.crypt(p_password, extensions.gen_salt('bf', 8)))
  on conflict (teacher_id) do nothing;
  if not found then
    raise exception 'パスワードはもう決まっています。忘れた場合は運営にリセットを頼んでください' using errcode = 'P0001';
  end if;
  return jsonb_build_object('token', public.teacher_new_session(p_teacher));
end;
$$;

-- 最初のパスワードなしで決める古い入口は閉じる
drop function if exists public.teacher_set_password(uuid, text);

revoke execute on function private.initial_ok(text) from public, anon, authenticated;
revoke execute on function public.teacher_check_initial(uuid, text), public.teacher_set_password(uuid, text, text) from public;
grant execute on function public.teacher_check_initial(uuid, text), public.teacher_set_password(uuid, text, text) to anon, authenticated;

-- 021: 自動で送るチャットの先頭に「［自動メッセージ］」を付ける

create or replace function public.teacher_fixed_set(p_token text, p_slots jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v uuid := public.chat_require(p_token);
  v_old text;
  v_new text;
  r record;
begin
  if p_slots is null or jsonb_typeof(p_slots) <> 'array' or jsonb_array_length(p_slots) > 48 then
    raise exception 'データが不正です' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(p_slots) e
             where coalesce((e ->> 'dow')::int, 0) not between 1 and 6 or coalesce((e ->> 'period')::int, 0) not between 1 and 8) then
    raise exception 'データが不正です' using errcode = '22023';
  end if;

  select string_agg(private.slot_label(dow, period), '・' order by dow, period) into v_old from public.teacher_fixed where teacher_id = v;
  select string_agg(private.slot_label(d, p), '・' order by d, p) into v_new
    from (select distinct (e ->> 'dow')::int d, (e ->> 'period')::int p from jsonb_array_elements(p_slots) e) n;
  if coalesce(v_old, '') = coalesce(v_new, '') then
    return;
  end if;

  -- やめた枠：採用されていたら、先の自動の授業（生徒なし）も消す
  for r in select tf.dow, tf.period, tf.adopted from public.teacher_fixed tf
           where tf.teacher_id = v and not exists (select 1 from jsonb_array_elements(p_slots) e
             where (e ->> 'dow')::int = tf.dow and (e ->> 'period')::int = tf.period) loop
    if r.adopted then perform private.drop_fixed_lessons(v, r.dow, r.period); end if;
    delete from public.teacher_fixed where teacher_id = v and dow = r.dow and period = r.period;
  end loop;
  insert into public.teacher_fixed (teacher_id, dow, period)
  select distinct v, (e ->> 'dow')::smallint, (e ->> 'period')::smallint from jsonb_array_elements(p_slots) e
  on conflict do nothing;

  insert into public.chat_messages (teacher_id, from_admin, body)
  values (v, false, '［自動メッセージ］' || chr(10) || '【固定で入れる曜日・時限を変更しました】' || chr(10)
    || '前：' || coalesce(v_old, 'なし') || chr(10) || '今：' || coalesce(v_new, 'なし'));
end;
$$;

create or replace function public.submit_availability(
  p_token text,
  p_teacher_id uuid,
  p_week_start date,
  p_slots jsonb,
  p_note text default ''
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_admin boolean := public.is_admin();
  v_slot jsonb;
  v_date date;
  v_period int;
  f record;
  v_d date;
  v_ids uuid[];
  v_off text := '';
  v_back text := '';
begin
  if not v_admin and public.chat_teacher_of(p_token) is distinct from p_teacher_id then
    raise exception 'もう一度パスワードを入れてください' using errcode = '28000';
  end if;
  if p_week_start is null or extract(isodow from p_week_start) <> 1 then
    raise exception '週の指定が不正です' using errcode = '22023';
  end if;
  if not v_admin and not coalesce(public.week_is_open(p_week_start), false) then
    if p_week_start > public.jst_now()::date + (select max_days_ahead from public.app_settings where id = 1) then
      raise exception 'この週はまだ入力できません。' using errcode = 'P0001';
    end if;
    raise exception 'この週は締切を過ぎているため変更できません。チャットで運営に連絡してください。' using errcode = 'P0001';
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

  for f in select tf.dow, tf.period from public.teacher_fixed tf where tf.teacher_id = p_teacher_id and tf.adopted loop
    v_d := p_week_start + f.dow - 1;
    continue when v_d <= (now() at time zone 'Asia/Tokyo')::date;
    if exists (select 1 from public.availability where teacher_id = p_teacher_id and slot_date = v_d and period = f.period) then
      -- 休みを取り消した：講師未定にした授業を戻す
      select lesson_ids into v_ids from public.fixed_absences where teacher_id = p_teacher_id and slot_date = v_d and period = f.period;
      if found then
        update public.assignments x set teacher_id = p_teacher_id
         where x.id = any (v_ids) and x.teacher_id is null and x.teacher_name = ''
           and not exists (select 1 from public.assignments y where y.slot_date = v_d and y.period = f.period and y.teacher_id = p_teacher_id);
        delete from public.fixed_absences where teacher_id = p_teacher_id and slot_date = v_d and period = f.period;
        v_back := v_back || chr(10) || private.date_label(v_d, f.period);
      end if;
      continue;
    end if;
    -- 休み：生徒のいない自動の授業は消し、生徒の入った授業は講師未定に
    delete from public.assignments x
     where x.teacher_id = p_teacher_id and x.slot_date = v_d and x.period = f.period
       and cardinality(x.student_ids) = 0 and jsonb_array_length(coalesce(x.guests, '[]'::jsonb)) = 0 and x.note = '';
    delete from public.teacher_fixed_applied
     where week_start = p_week_start and teacher_id = p_teacher_id and dow = f.dow and period = f.period;
    with u as (
      update public.assignments x set teacher_id = null
       where x.teacher_id = p_teacher_id and x.slot_date = v_d and x.period = f.period
      returning x.id)
    select coalesce(array_agg(id), '{}') into v_ids from u;
    if not exists (select 1 from public.fixed_absences where teacher_id = p_teacher_id and slot_date = v_d and period = f.period) then
      insert into public.fixed_absences (teacher_id, slot_date, period, has_students, lesson_ids)
      values (p_teacher_id, v_d, f.period, cardinality(v_ids) > 0, v_ids);
      v_off := v_off || chr(10) || private.date_label(v_d, f.period) || case when cardinality(v_ids) > 0 then '（生徒あり→講師未定）' else '' end;
    elsif cardinality(v_ids) > 0 then
      update public.fixed_absences set has_students = true, lesson_ids = lesson_ids || v_ids, seen = false
       where teacher_id = p_teacher_id and slot_date = v_d and period = f.period;
    end if;
  end loop;
  if not v_admin then
    if v_off <> '' then
      insert into public.chat_messages (teacher_id, from_admin, body)
      values (p_teacher_id, false, '［自動メッセージ］' || chr(10) || '【お休みの連絡】いつもの授業に入れません' || v_off);
    end if;
    if v_back <> '' then
      insert into public.chat_messages (teacher_id, from_admin, body)
      values (p_teacher_id, false, '［自動メッセージ］' || chr(10) || '【お休みの取り消し】やっぱり入れます' || v_back);
    end if;
  end if;

  perform private.apply_lesson_fixed(null);
  perform private.apply_teacher_fixed(p_teacher_id);
end;
$$;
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

-- 023: 講師が「固定で入れる曜日・時限」を外しても、今日を含む2週間（今日〜13日後）の授業はシフト作成から消さない
--   p_keep_days：今日から何日分を残すか（0 なら明日以降をすべて消す＝運営の操作）

drop function if exists private.drop_fixed_lessons(uuid, int, int);
create or replace function private.drop_fixed_lessons(p_teacher uuid, p_dow int, p_period int, p_keep_days int default 0) returns void
language sql security definer set search_path = '' as $$
  delete from public.assignments x
  where x.teacher_id = p_teacher and x.period = p_period and extract(isodow from x.slot_date) = p_dow
    and x.slot_date > (now() at time zone 'Asia/Tokyo')::date
    and x.slot_date >= (now() at time zone 'Asia/Tokyo')::date + p_keep_days
    and cardinality(x.student_ids) = 0 and jsonb_array_length(coalesce(x.guests, '[]'::jsonb)) = 0 and x.note = '';
  delete from public.teacher_fixed_applied a
  where a.teacher_id = p_teacher and a.dow = p_dow and a.period = p_period
    and a.week_start >= (now() at time zone 'Asia/Tokyo')::date - 6;
$$;
revoke execute on function private.drop_fixed_lessons(uuid, int, int, int) from public, anon, authenticated;

-- 講師が枠を変えたとき：今日を含む2週間は残す
create or replace function public.teacher_fixed_set(p_token text, p_slots jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v uuid := public.chat_require(p_token);
  v_old text;
  v_new text;
  r record;
begin
  if p_slots is null or jsonb_typeof(p_slots) <> 'array' or jsonb_array_length(p_slots) > 48 then
    raise exception 'データが不正です' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(p_slots) e
             where coalesce((e ->> 'dow')::int, 0) not between 1 and 6 or coalesce((e ->> 'period')::int, 0) not between 1 and 8) then
    raise exception 'データが不正です' using errcode = '22023';
  end if;

  select string_agg(private.slot_label(dow, period), '・' order by dow, period) into v_old from public.teacher_fixed where teacher_id = v;
  select string_agg(private.slot_label(d, p), '・' order by d, p) into v_new
    from (select distinct (e ->> 'dow')::int d, (e ->> 'period')::int p from jsonb_array_elements(p_slots) e) n;
  if coalesce(v_old, '') = coalesce(v_new, '') then
    return;
  end if;

  -- やめた枠：採用されていたら、2週間より先の自動の授業（生徒なし）を消す
  for r in select tf.dow, tf.period, tf.adopted from public.teacher_fixed tf
           where tf.teacher_id = v and not exists (select 1 from jsonb_array_elements(p_slots) e
             where (e ->> 'dow')::int = tf.dow and (e ->> 'period')::int = tf.period) loop
    if r.adopted then perform private.drop_fixed_lessons(v, r.dow, r.period, 14); end if;
    delete from public.teacher_fixed where teacher_id = v and dow = r.dow and period = r.period;
  end loop;
  insert into public.teacher_fixed (teacher_id, dow, period)
  select distinct v, (e ->> 'dow')::smallint, (e ->> 'period')::smallint from jsonb_array_elements(p_slots) e
  on conflict do nothing;

  insert into public.chat_messages (teacher_id, from_admin, body)
  values (v, false, '［自動メッセージ］' || chr(10) || '【固定で入れる曜日・時限を変更しました】' || chr(10)
    || '前：' || coalesce(v_old, 'なし') || chr(10) || '今：' || coalesce(v_new, 'なし'));
end;
$$;

-- 024: 希望提出の「運営への連絡（任意）」をなくす。これまでの連絡の文章も消す（元に戻せない）

drop function if exists public.submit_availability(text, uuid, date, jsonb, text);
create or replace function public.submit_availability(
  p_token text,
  p_teacher_id uuid,
  p_week_start date,
  p_slots jsonb
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_admin boolean := public.is_admin();
  v_slot jsonb;
  v_date date;
  v_period int;
  f record;
  v_d date;
  v_ids uuid[];
  v_off text := '';
  v_back text := '';
begin
  if not v_admin and public.chat_teacher_of(p_token) is distinct from p_teacher_id then
    raise exception 'もう一度パスワードを入れてください' using errcode = '28000';
  end if;
  if p_week_start is null or extract(isodow from p_week_start) <> 1 then
    raise exception '週の指定が不正です' using errcode = '22023';
  end if;
  if not v_admin and not coalesce(public.week_is_open(p_week_start), false) then
    if p_week_start > public.jst_now()::date + (select max_days_ahead from public.app_settings where id = 1) then
      raise exception 'この週はまだ入力できません。' using errcode = 'P0001';
    end if;
    raise exception 'この週は締切を過ぎているため変更できません。チャットで運営に連絡してください。' using errcode = 'P0001';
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

  insert into public.submissions (teacher_id, week_start, submitted_at)
  values (p_teacher_id, p_week_start, now())
  on conflict (teacher_id, week_start) do update set submitted_at = now();

  for f in select tf.dow, tf.period from public.teacher_fixed tf where tf.teacher_id = p_teacher_id and tf.adopted loop
    v_d := p_week_start + f.dow - 1;
    continue when v_d <= (now() at time zone 'Asia/Tokyo')::date;
    if exists (select 1 from public.availability where teacher_id = p_teacher_id and slot_date = v_d and period = f.period) then
      -- 休みを取り消した：講師未定にした授業を戻す
      select lesson_ids into v_ids from public.fixed_absences where teacher_id = p_teacher_id and slot_date = v_d and period = f.period;
      if found then
        update public.assignments x set teacher_id = p_teacher_id
         where x.id = any (v_ids) and x.teacher_id is null and x.teacher_name = ''
           and not exists (select 1 from public.assignments y where y.slot_date = v_d and y.period = f.period and y.teacher_id = p_teacher_id);
        delete from public.fixed_absences where teacher_id = p_teacher_id and slot_date = v_d and period = f.period;
        v_back := v_back || chr(10) || private.date_label(v_d, f.period);
      end if;
      continue;
    end if;
    -- 休み：生徒のいない自動の授業は消し、生徒の入った授業は講師未定に
    delete from public.assignments x
     where x.teacher_id = p_teacher_id and x.slot_date = v_d and x.period = f.period
       and cardinality(x.student_ids) = 0 and jsonb_array_length(coalesce(x.guests, '[]'::jsonb)) = 0 and x.note = '';
    delete from public.teacher_fixed_applied
     where week_start = p_week_start and teacher_id = p_teacher_id and dow = f.dow and period = f.period;
    with u as (
      update public.assignments x set teacher_id = null
       where x.teacher_id = p_teacher_id and x.slot_date = v_d and x.period = f.period
      returning x.id)
    select coalesce(array_agg(id), '{}') into v_ids from u;
    if not exists (select 1 from public.fixed_absences where teacher_id = p_teacher_id and slot_date = v_d and period = f.period) then
      insert into public.fixed_absences (teacher_id, slot_date, period, has_students, lesson_ids)
      values (p_teacher_id, v_d, f.period, cardinality(v_ids) > 0, v_ids);
      v_off := v_off || chr(10) || private.date_label(v_d, f.period) || case when cardinality(v_ids) > 0 then '（生徒あり→講師未定）' else '' end;
    elsif cardinality(v_ids) > 0 then
      update public.fixed_absences set has_students = true, lesson_ids = lesson_ids || v_ids, seen = false
       where teacher_id = p_teacher_id and slot_date = v_d and period = f.period;
    end if;
  end loop;
  if not v_admin then
    if v_off <> '' then
      insert into public.chat_messages (teacher_id, from_admin, body)
      values (p_teacher_id, false, '［自動メッセージ］' || chr(10) || '【お休みの連絡】いつもの授業に入れません' || v_off);
    end if;
    if v_back <> '' then
      insert into public.chat_messages (teacher_id, from_admin, body)
      values (p_teacher_id, false, '［自動メッセージ］' || chr(10) || '【お休みの取り消し】やっぱり入れます' || v_back);
    end if;
  end if;

  perform private.apply_lesson_fixed(null);
  perform private.apply_teacher_fixed(p_teacher_id);
end;
$$;

alter table public.submissions drop column if exists note;

-- 025: 今日の授業に今日「急募」が出たら、運営のLINEにすぐ知らせる
--   運営が「急募」画面で6桁の番号を出す → 公式アカウントに送る → 運営として通知を受け取る（何人でも）
--   急募が入ると、トリガーが送る文面をためて Edge Function(line) を呼ぶ → すぐ送る

create table if not exists public.line_admin_links (
  line_user_id text primary key,
  name text not null default '',
  linked_at timestamptz not null default now()
);
create table if not exists public.line_admin_codes (
  code text primary key,
  expires_at timestamptz not null
);
-- 送る前の文面（Edge Function が取り出して送る）
create table if not exists public.line_outbox (
  id bigint generated always as identity primary key,
  to_user text not null,
  msg text not null,
  created_at timestamptz not null default now()
);
revoke all on public.line_admin_links, public.line_admin_codes, public.line_outbox from anon, authenticated;
alter table public.line_admin_links enable row level security;
alter table public.line_admin_codes enable row level security;
alter table public.line_outbox enable row level security;

-- ---------- 運営 ----------
create or replace function public.line_admin_status() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception '権限がありません' using errcode = '42501'; end if;
  delete from public.line_admin_codes where expires_at < now();
  return jsonb_build_object(
    'links', coalesce((select jsonb_agg(jsonb_build_object('id', line_user_id, 'name', name, 'linked_at', linked_at) order by linked_at)
                        from public.line_admin_links), '[]'::jsonb),
    'code', (select code from public.line_admin_codes order by expires_at desc limit 1)
  );
end;
$$;

-- 6桁の番号を出す（30分有効。出し直すと前の番号は使えない）
create or replace function public.line_admin_code() returns text
language plpgsql security definer set search_path = '' as $$
declare c text;
begin
  if not public.is_admin() then raise exception '権限がありません' using errcode = '42501'; end if;
  delete from public.line_admin_codes;
  loop
    c := lpad((floor(random() * 1000000))::int::text, 6, '0');
    exit when not exists (select 1 from public.line_link_codes where code = c);
  end loop;
  insert into public.line_admin_codes (code, expires_at) values (c, now() + interval '30 minutes');
  return c;
end;
$$;

create or replace function public.line_admin_unlink(p_id text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception '権限がありません' using errcode = '42501'; end if;
  delete from public.line_admin_links where line_user_id = p_id;
end;
$$;

-- 講師の番号も、運営の番号と重ならないようにする
create or replace function public.line_code(p_token text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v uuid := public.chat_require(p_token);
  c text;
begin
  delete from public.line_link_codes where expires_at < now();
  loop
    c := lpad((floor(random() * 1000000))::int::text, 6, '0');
    exit when not exists (select 1 from public.line_link_codes where code = c)
          and not exists (select 1 from public.line_admin_codes where code = c);
  end loop;
  insert into public.line_link_codes (code, teacher_id, expires_at) values (c, v, now() + interval '30 minutes')
  on conflict (teacher_id) do update set code = excluded.code, expires_at = excluded.expires_at;
  return c;
end;
$$;

-- ---------- Edge Function(line) 用 ----------
-- 番号でつなぐ。講師なら名前、運営なら '#admin' を返す（番号違い・期限切れは null）
drop function if exists public.line_link_by_code(text, text);
create or replace function public.line_link_by_code(p_code text, p_user text, p_name text default null) returns text
language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  delete from public.line_admin_codes where code = btrim(p_code) and expires_at > now();
  if found then
    insert into public.line_admin_links (line_user_id, name) values (p_user, left(coalesce(p_name, ''), 60))
    on conflict (line_user_id) do update set name = excluded.name, linked_at = now();
    return '#admin';
  end if;
  delete from public.line_link_codes where code = btrim(p_code) and expires_at > now() returning teacher_id into v;
  if v is null then return null; end if;
  delete from public.line_links where line_user_id = p_user or teacher_id = v;
  insert into public.line_links (teacher_id, line_user_id) values (v, p_user);
  return (select name from public.teachers where id = v);
end;
$$;

-- ブロックされたら外す（講師・運営とも）
create or replace function public.line_forget(p_user text) returns void
language sql security definer set search_path = '' as $$
  delete from public.line_links where line_user_id = p_user;
  delete from public.line_admin_links where line_user_id = p_user;
$$;

-- たまっている文面を取り出す（取り出したものは消す）
create or replace function public.line_outbox_take(p_secret text) returns table (to_user text, msg text)
language plpgsql security definer set search_path = '' as $$
begin
  if p_secret is null or p_secret <> (select value from public.line_config where key = 'cron_secret') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query delete from public.line_outbox o returning o.to_user, o.msg;
end;
$$;

-- ---------- 急募が出たとき ----------
create or replace function private.line_urgent_recruit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_today date := (now() at time zone 'Asia/Tokyo')::date;
  v_times text[] := array['9:30〜10:55','11:00〜12:25','12:30〜13:55','14:00〜15:30','15:30〜16:55','17:00〜18:25','18:30〜19:55','20:00〜21:25'];
  v_msg text;
begin
  if new.slot_date <> v_today or new.status <> 'open' then return new; end if;
  if not exists (select 1 from public.line_admin_links) then return new; end if;
  v_msg := '【緊急】今日の急募が出ました' || chr(10)
    || extract(month from new.slot_date)::int || '/' || extract(day from new.slot_date)::int
    || '(' || (array['月','火','水','木','金','土','日'])[extract(isodow from new.slot_date)::int] || ') '
    || new.period || '限 ' || v_times[new.period] || chr(10)
    || '出した人：' || coalesce((select name from public.teachers where id = new.requested_by), '運営') || chr(10)
    || '生徒：' || case when new.students = '' then 'なし' else new.students end
    || case when new.note <> '' then chr(10) || '理由：' || new.note else '' end || chr(10) || chr(10)
    || '代わりに入れる講師を探してください。' || chr(10)
    || 'https://shun222hgdn-cmd.github.io/juku-shift/';
  insert into public.line_outbox (to_user, msg) select line_user_id, v_msg from public.line_admin_links;
  perform net.http_post(
    url := 'https://qldfuwijzkuuxrrokzay.supabase.co/functions/v1/line',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select value from public.line_config where key = 'cron_secret')),
    body := '{"kind":"outbox"}'::jsonb
  );
  return new;
end;
$$;
revoke execute on function private.line_urgent_recruit() from public, anon, authenticated;

drop trigger if exists recruits_line_urgent on public.recruits;
create trigger recruits_line_urgent after insert on public.recruits
  for each row execute function private.line_urgent_recruit();

revoke execute on function
  public.line_admin_status(), public.line_admin_code(), public.line_admin_unlink(text),
  public.line_link_by_code(text, text, text), public.line_forget(text), public.line_outbox_take(text)
  from public, anon, authenticated;
grant execute on function public.line_admin_status(), public.line_admin_code(), public.line_admin_unlink(text) to authenticated;
grant execute on function public.line_link_by_code(text, text, text), public.line_forget(text), public.line_outbox_take(text) to service_role;

-- 026: 運営への急募の通知を「前日19時から当日まで」に広げる（今日の急募 → 明日の授業も前日19時以降なら送る）

create or replace function private.line_urgent_recruit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_now timestamp := now() at time zone 'Asia/Tokyo';
  v_today date := (now() at time zone 'Asia/Tokyo')::date;
  v_times text[] := array['9:30〜10:55','11:00〜12:25','12:30〜13:55','14:00〜15:30','15:30〜16:55','17:00〜18:25','18:30〜19:55','20:00〜21:25'];
  v_msg text;
begin
  -- 前日19時から当日まで（それより前に出た急募は送らない）
  if new.status <> 'open' then return new; end if;
  if not (new.slot_date = v_today or (new.slot_date = v_today + 1 and v_now::time >= time '19:00')) then return new; end if;
  if not exists (select 1 from public.line_admin_links) then return new; end if;
  v_msg := '【緊急】' || case when new.slot_date = v_today then '今日' else '明日' end || 'の急募が出ました' || chr(10)
    || extract(month from new.slot_date)::int || '/' || extract(day from new.slot_date)::int
    || '(' || (array['月','火','水','木','金','土','日'])[extract(isodow from new.slot_date)::int] || ') '
    || new.period || '限 ' || v_times[new.period] || chr(10)
    || '出した人：' || coalesce((select name from public.teachers where id = new.requested_by), '運営') || chr(10)
    || '生徒：' || case when new.students = '' then 'なし' else new.students end
    || case when new.note <> '' then chr(10) || '理由：' || new.note else '' end || chr(10) || chr(10)
    || '代わりに入れる講師を探してください。' || chr(10)
    || 'https://shun222hgdn-cmd.github.io/juku-shift/';
  insert into public.line_outbox (to_user, msg) select line_user_id, v_msg from public.line_admin_links;
  perform net.http_post(
    url := 'https://qldfuwijzkuuxrrokzay.supabase.co/functions/v1/line',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select value from public.line_config where key = 'cron_secret')),
    body := '{"kind":"outbox"}'::jsonb
  );
  return new;
end;
$$;

-- 毎日19時：明日の授業で、まだ埋まっていない急募を運営にまとめて知らせる
create or replace function private.line_urgent_evening() returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_d date := (now() at time zone 'Asia/Tokyo')::date + 1;
  v_times text[] := array['9:30〜10:55','11:00〜12:25','12:30〜13:55','14:00〜15:30','15:30〜16:55','17:00〜18:25','18:30〜19:55','20:00〜21:25'];
  v_list text;
begin
  if not exists (select 1 from public.line_admin_links) then return; end if;
  select string_agg(r.period || '限 ' || v_times[r.period]
           || '　' || case when r.students = '' then '生徒なし' else r.students end
           || '　手を挙げた人 ' || (select count(*) from public.recruit_applies p where p.recruit_id = r.id) || '人',
           chr(10) order by r.period)
    into v_list
    from public.recruits r
   where r.slot_date = v_d and r.status = 'open';
  if v_list is null then return; end if;
  insert into public.line_outbox (to_user, msg)
  select line_user_id,
    '【緊急】明日の急募がまだ埋まっていません' || chr(10)
    || extract(month from v_d)::int || '/' || extract(day from v_d)::int
    || '(' || (array['月','火','水','木','金','土','日'])[extract(isodow from v_d)::int] || ')' || chr(10)
    || v_list || chr(10) || chr(10)
    || '代わりに入れる講師を探してください。' || chr(10)
    || 'https://shun222hgdn-cmd.github.io/juku-shift/'
  from public.line_admin_links;
  perform net.http_post(
    url := 'https://qldfuwijzkuuxrrokzay.supabase.co/functions/v1/line',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select value from public.line_config where key = 'cron_secret')),
    body := '{"kind":"outbox"}'::jsonb
  );
end;
$$;
revoke execute on function private.line_urgent_evening() from public, anon, authenticated;

do $$
begin
  perform cron.unschedule('juku-shift-line-urgent');
exception when others then null;
end;
$$;
select cron.schedule('juku-shift-line-urgent', '0 10 * * *', 'select private.line_urgent_evening()');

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

-- 028: 振替リストの「済」は1週間で消す（毎日3:00 JST の purge_old で削除。消える前でも見せない）

create or replace function public.purge_old() returns void
language sql security definer set search_path = '' as $$
  delete from public.chat_messages where created_at < now() - interval '1 month';
  delete from public.feedback where status = 'done' and done_at < now() - interval '14 days';
  delete from private.teacher_sessions where last_used < now() - interval '180 days';
  delete from public.recruits where (status <> 'open' and closed_at < now() - interval '30 days') or slot_date < (now() at time zone 'Asia/Tokyo')::date - 30;
  delete from public.makeups where done and done_at < now() - interval '7 days';
$$;
revoke execute on function public.purge_old() from public, anon, authenticated;

drop policy if exists makeups_admin on public.makeups;
create policy makeups_admin on public.makeups for all to authenticated
  using (public.is_admin() and not (done and done_at < now() - interval '7 days'))
  with check (public.is_admin());

-- 029: 勤怠に「事務作業（分）」を足す
--   講師が日ごとに、授業のコマ数と事務作業の分数を記録する（運営も見られる）。
--   時給と給与の計算は講師の端末の中だけで行い、DBには入れない。
--   事務だけの日は koma = 0 で記録する。

alter table public.attendance add column if not exists jimu_min smallint not null default 0;
alter table public.attendance drop constraint if exists attendance_jimu_min_check;
alter table public.attendance add constraint attendance_jimu_min_check check (jimu_min between 0 and 720);

create or replace function public.attendance_mine(p_token text, p_from date, p_to date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v uuid := public.chat_require(p_token);
begin
  return jsonb_build_object(
    'records', coalesce((select jsonb_agg(jsonb_build_object('date', work_date, 'koma', koma, 'jimu', jimu_min)) from public.attendance
      where teacher_id = v and work_date between p_from and p_to), '[]'::jsonb),
    'shifts', coalesce((select jsonb_agg(jsonb_build_object('date', d, 'count', c)) from (
      select x.slot_date d, count(*) c from public.assignments x
      where x.teacher_id = v and x.slot_date between p_from and p_to
        and exists (select 1 from public.published_weeks w where w.week_start = x.slot_date - (extract(isodow from x.slot_date)::int - 1))
      group by x.slot_date) s), '[]'::jsonb)
  );
end;
$$;

-- コマ数と事務の分数をまとめて記録する。p_koma が null なら、その日の記録を消す（未記録に戻す）
create or replace function public.attendance_set(p_token text, p_date date, p_koma int, p_jimu int) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v uuid := public.chat_require(p_token);
  v_today date := (now() at time zone 'Asia/Tokyo')::date;
begin
  if p_date is null or p_date > v_today or p_date < v_today - 62 then
    raise exception 'この日は記録できません' using errcode = '22023';
  end if;
  if p_koma is null then
    delete from public.attendance where teacher_id = v and work_date = p_date;
    return;
  end if;
  if p_koma not between 0 and 12 then
    raise exception 'コマ数は0〜12で入れてください' using errcode = '22023';
  end if;
  if coalesce(p_jimu, 0) not between 0 and 720 then
    raise exception '事務作業は0〜720分で入れてください' using errcode = '22023';
  end if;
  insert into public.attendance (teacher_id, work_date, koma, jimu_min, updated_at) values (v, p_date, p_koma, coalesce(p_jimu, 0), now())
  on conflict (teacher_id, work_date) do update set koma = excluded.koma, jimu_min = excluded.jimu_min, updated_at = now();
end;
$$;

create or replace function public.attendance_admin(p_from date, p_to date) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception '権限がありません' using errcode = '42501'; end if;
  return jsonb_build_object(
    'records', coalesce((select jsonb_agg(jsonb_build_object('teacher_id', teacher_id, 'date', work_date, 'koma', koma, 'jimu', jimu_min)) from public.attendance
      where work_date between p_from and p_to), '[]'::jsonb),
    'shifts', coalesce((select jsonb_agg(jsonb_build_object('teacher_id', t, 'date', d, 'count', c)) from (
      select x.teacher_id t, x.slot_date d, count(*) c from public.assignments x
      where x.teacher_id is not null and x.slot_date between p_from and p_to
      group by x.teacher_id, x.slot_date) s), '[]'::jsonb)
  );
end;
$$;

revoke execute on function public.attendance_set(text, date, int, int) from public;
grant execute on function public.attendance_set(text, date, int, int) to anon, authenticated;

-- 030: 運営が「固定で入れる曜日・時限」に講師を追加できるようにする
alter table public.teacher_fixed add column if not exists by_admin boolean not null default false;

-- 運営が講師を追加（そのまま採用済み）。すぐ先の週に入れる
create or replace function public.teacher_fixed_add(p_teacher uuid, p_dow int, p_period int) returns int
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception '権限がありません' using errcode = '42501'; end if;
  if not exists (select 1 from public.teachers where id = p_teacher and active) then
    raise exception 'この講師は在籍していません' using errcode = '22023';
  end if;
  insert into public.teacher_fixed (teacher_id, dow, period, adopted, by_admin)
  values (p_teacher, p_dow, p_period, true, true)
  on conflict (teacher_id, dow, period) do update set adopted = true;
  return private.apply_teacher_fixed(p_teacher);
end;
$$;

-- 採用する／やめる。運営が追加した枠は、やめたら枠ごと消す
create or replace function public.teacher_fixed_adopt(p_teacher uuid, p_dow int, p_period int, p_adopt boolean) returns int
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception '権限がありません' using errcode = '42501'; end if;
  update public.teacher_fixed set adopted = p_adopt where teacher_id = p_teacher and dow = p_dow and period = p_period;
  if not found then raise exception 'この枠はもう講師が外しています' using errcode = '22023'; end if;
  if p_adopt then
    return private.apply_teacher_fixed(p_teacher);
  end if;
  perform private.drop_fixed_lessons(p_teacher, p_dow, p_period);
  delete from public.teacher_fixed where teacher_id = p_teacher and dow = p_dow and period = p_period and by_admin;
  return 0;
end;
$$;

create or replace function public.teacher_fixed_all() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception '権限がありません' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('teacher_id', teacher_id, 'dow', dow, 'period', period, 'adopted', adopted, 'by_admin', by_admin) order by dow, period)
    from public.teacher_fixed), '[]'::jsonb);
end;
$$;

revoke execute on function public.teacher_fixed_add(uuid, int, int) from public;
grant execute on function public.teacher_fixed_add(uuid, int, int) to authenticated;

-- 031: 運営は「固定で入れる曜日・時限」を採用するだけ。講師の追加はしない（030 を取り消す）
drop function if exists public.teacher_fixed_add(uuid, int, int);

create or replace function public.teacher_fixed_adopt(p_teacher uuid, p_dow int, p_period int, p_adopt boolean) returns int
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception '権限がありません' using errcode = '42501'; end if;
  update public.teacher_fixed set adopted = p_adopt where teacher_id = p_teacher and dow = p_dow and period = p_period;
  if not found then raise exception 'この枠はもう講師が外しています' using errcode = '22023'; end if;
  if p_adopt then
    return private.apply_teacher_fixed(p_teacher);
  end if;
  perform private.drop_fixed_lessons(p_teacher, p_dow, p_period);
  return 0;
end;
$$;

create or replace function public.teacher_fixed_all() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception '権限がありません' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('teacher_id', teacher_id, 'dow', dow, 'period', period, 'adopted', adopted) order by dow, period)
    from public.teacher_fixed), '[]'::jsonb);
end;
$$;

alter table public.teacher_fixed drop column if exists by_admin;

-- 032: 振替リストから振替の日時を決める。決めた日が過ぎたら「済」にする
alter table public.makeups add column if not exists to_date date;
alter table public.makeups add column if not exists to_period smallint check (to_period between 1 and 8);

-- 033 勤怠は5か月前の月の1日までさかのぼって記録できる
create or replace function public.attendance_set(p_token text, p_date date, p_koma int, p_jimu int) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v uuid := public.chat_require(p_token);
  v_today date := (now() at time zone 'Asia/Tokyo')::date;
begin
  if p_date is null or p_date > v_today or p_date < (date_trunc('month', v_today) - interval '5 months')::date then
    raise exception 'この日は記録できません' using errcode = '22023';
  end if;
  if p_koma is null then
    delete from public.attendance where teacher_id = v and work_date = p_date;
    return;
  end if;
  if p_koma not between 0 and 12 then
    raise exception 'コマ数は0〜12で入れてください' using errcode = '22023';
  end if;
  if coalesce(p_jimu, 0) not between 0 and 720 then
    raise exception '事務作業は0〜720分で入れてください' using errcode = '22023';
  end if;
  insert into public.attendance (teacher_id, work_date, koma, jimu_min, updated_at) values (v, p_date, p_koma, coalesce(p_jimu, 0), now())
  on conflict (teacher_id, work_date) do update set koma = excluded.koma, jimu_min = excluded.jimu_min, updated_at = now();
end;
$$;


-- 034: 032 で足した振替の日時（to_date / to_period）は画面から使わなくなったので削除する
do $$
begin
  if exists (select 1 from public.makeups where to_date is not null or to_period is not null) then
    raise exception '振替の日時が入っている行があるため削除を中止しました';
  end if;
end $$;
alter table public.makeups drop column if exists to_date;
alter table public.makeups drop column if exists to_period;


-- 035: 講師だけのグループチャット。読み書きは講師のパスワードでもらう token からだけ（運営の画面・権限では読めない）
--   送信から1か月で消える（purge_old）。送信取り消しは本人だけ
create table if not exists public.group_messages (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.teachers(id) on delete cascade,
  body text not null default '' check (char_length(body) <= 1000),
  created_at timestamptz not null default now(),
  unsent boolean not null default false
);
create index if not exists group_messages_created_idx on public.group_messages (created_at);
revoke all on public.group_messages from anon, authenticated;
alter table public.group_messages enable row level security;

-- 講師ごとに、どこまで読んだか
create table if not exists private.group_reads (
  teacher_id uuid primary key references public.teachers(id) on delete cascade,
  read_at timestamptz not null default now()
);
alter table private.group_reads enable row level security;

create or replace function public.group_list(p_token text, p_mark_read boolean default false)
returns table (id uuid, teacher_id uuid, sender text, body text, created_at timestamptz, unsent boolean)
language plpgsql security definer set search_path = '' as $$
declare v uuid := public.chat_require(p_token);
begin
  if p_mark_read then
    insert into private.group_reads (teacher_id, read_at) values (v, now())
    on conflict (teacher_id) do update set read_at = excluded.read_at;
  end if;
  return query
    select m.id, m.teacher_id, t.name, m.body, m.created_at, m.unsent
    from public.group_messages m join public.teachers t on t.id = m.teacher_id
    where m.created_at >= now() - interval '1 month'
    order by m.created_at;
end;
$$;

create or replace function public.group_unread(p_token text) returns int
language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.group_messages m
  where public.chat_teacher_of(p_token) is not null
    and m.teacher_id <> public.chat_teacher_of(p_token)
    and not m.unsent
    and m.created_at >= now() - interval '1 month'
    and m.created_at > coalesce((select r.read_at from private.group_reads r where r.teacher_id = public.chat_teacher_of(p_token)), '-infinity'::timestamptz)
$$;

create or replace function public.group_send(p_token text, p_body text) returns void
language plpgsql security definer set search_path = '' as $$
declare v uuid := public.chat_require(p_token);
begin
  if char_length(btrim(coalesce(p_body, ''))) not between 1 and 1000 then
    raise exception 'メッセージは1〜1000文字で入力してください' using errcode = '22023';
  end if;
  insert into public.group_messages (teacher_id, body) values (v, btrim(p_body));
  insert into private.group_reads (teacher_id, read_at) values (v, now())
  on conflict (teacher_id) do update set read_at = excluded.read_at;
end;
$$;

create or replace function public.group_unsend(p_token text, p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v uuid := public.chat_require(p_token);
begin
  update public.group_messages m set unsent = true, body = '' where m.id = p_id and m.teacher_id = v;
end;
$$;

create or replace function public.purge_old() returns void
language sql security definer set search_path = '' as $$
  delete from public.chat_messages where created_at < now() - interval '1 month';
  delete from public.group_messages where created_at < now() - interval '1 month';
  delete from public.feedback where status = 'done' and done_at < now() - interval '14 days';
  delete from private.teacher_sessions where last_used < now() - interval '180 days';
  delete from public.recruits where (status <> 'open' and closed_at < now() - interval '30 days') or slot_date < (now() at time zone 'Asia/Tokyo')::date - 30;
  delete from public.makeups where done and done_at < now() - interval '7 days';
$$;
revoke execute on function public.purge_old() from public, anon, authenticated;


-- 036: group_list の「teacher_id があいまい」を直す（戻り値の列名と group_reads の列名がぶつかっていた）
create or replace function public.group_list(p_token text, p_mark_read boolean default false)
returns table (id uuid, teacher_id uuid, sender text, body text, created_at timestamptz, unsent boolean)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare v uuid := public.chat_require(p_token);
begin
  if p_mark_read then
    insert into private.group_reads as r (teacher_id, read_at) values (v, now())
    on conflict on constraint group_reads_pkey do update set read_at = excluded.read_at;
  end if;
  return query
    select m.id, m.teacher_id, t.name, m.body, m.created_at, m.unsent
    from public.group_messages m join public.teachers t on t.id = m.teacher_id
    where m.created_at >= now() - interval '1 month'
    order by m.created_at;
end;
$$;


-- 037: group_unread が「読み取り専用」で token の最終利用日時を更新できず失敗していたのを直す（chat_unread と同じ書き方にする）
create or replace function public.group_unread(p_token text) returns int
language plpgsql security definer set search_path = '' as $$
declare v uuid := public.chat_teacher_of(p_token);
begin
  if v is null then return 0; end if;
  return (select count(*)::int from public.group_messages m
    where m.teacher_id <> v and not m.unsent
      and m.created_at >= now() - interval '1 month'
      and m.created_at > coalesce((select r.read_at from private.group_reads r where r.teacher_id = v), '-infinity'::timestamptz));
end;
$$;

-- 038: 校舎の休み（休校日）
--   運営が設定で日付を選ぶ。その日は講師が〇を出せず、授業も入らない（いつもの授業の自動投入もしない）
--   休校日にした日の〇・授業・急募は消す。休校日を外した日は、いつもの授業を入れ直す

alter table public.app_settings add column if not exists closed_days date[] not null default '{}';
alter table public.app_settings drop constraint if exists app_settings_closed_days_len;
alter table public.app_settings add constraint app_settings_closed_days_len check (cardinality(closed_days) <= 300);

create or replace function private.is_closed(p_date date) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select p_date = any (s.closed_days) from public.app_settings s where s.id = 1), false)
$$;
revoke execute on function private.is_closed(date) from public, anon, authenticated;

-- 休校日の行は入れない（自動投入・保存・提出のどこから来ても）
create or replace function private.skip_closed_day() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if private.is_closed(new.slot_date) then return null; end if;
  return new;
end;
$$;
revoke execute on function private.skip_closed_day() from public, anon, authenticated;

drop trigger if exists availability_closed on public.availability;
create trigger availability_closed before insert or update on public.availability
  for each row execute function private.skip_closed_day();
drop trigger if exists assignments_closed on public.assignments;
create trigger assignments_closed before insert or update on public.assignments
  for each row execute function private.skip_closed_day();
drop trigger if exists fixed_absences_closed on public.fixed_absences;
create trigger fixed_absences_closed before insert on public.fixed_absences
  for each row execute function private.skip_closed_day();
drop trigger if exists recruits_closed on public.recruits;
create trigger recruits_closed before insert on public.recruits
  for each row execute function private.skip_closed_day();

-- 休校日を足した・外したとき
create or replace function private.closed_days_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_today date := (now() at time zone 'Asia/Tokyo')::date;
  v_add date[];
  v_del date[];
  d date;
begin
  v_add := array(select x from unnest(new.closed_days) x where x >= v_today except select unnest(old.closed_days));
  v_del := array(select x from unnest(old.closed_days) x where x > v_today except select unnest(new.closed_days));
  if cardinality(v_add) > 0 then
    delete from public.availability where slot_date = any (v_add);
    delete from public.assignments where slot_date = any (v_add);
    delete from public.fixed_absences where slot_date = any (v_add);
    delete from public.recruits where slot_date = any (v_add);
  end if;
  if cardinality(v_del) > 0 then
    foreach d in array v_del loop
      delete from public.teacher_fixed_applied
       where week_start = d - (extract(isodow from d)::int - 1) and dow = extract(isodow from d);
      delete from public.lesson_fixed_applied a using public.lesson_fixed f
       where a.fixed_id = f.id and f.dow = extract(isodow from d) and a.week_start = d - (extract(isodow from d)::int - 1);
    end loop;
    perform private.apply_lesson_fixed(null);
    perform private.apply_teacher_fixed(null);
  end if;
  return new;
end;
$$;
revoke execute on function private.closed_days_changed() from public, anon, authenticated;

drop trigger if exists app_settings_closed on public.app_settings;
create trigger app_settings_closed after update of closed_days on public.app_settings
  for each row when (old.closed_days is distinct from new.closed_days) execute function private.closed_days_changed();

-- 提出：休校日のいつもの授業は「休み」扱いにしない（お休みの連絡を出さない）
create or replace function public.submit_availability(
  p_token text,
  p_teacher_id uuid,
  p_week_start date,
  p_slots jsonb
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_admin boolean := public.is_admin();
  v_slot jsonb;
  v_date date;
  v_period int;
  f record;
  v_d date;
  v_ids uuid[];
  v_off text := '';
  v_back text := '';
begin
  if not v_admin and public.chat_teacher_of(p_token) is distinct from p_teacher_id then
    raise exception 'もう一度パスワードを入れてください' using errcode = '28000';
  end if;
  if p_week_start is null or extract(isodow from p_week_start) <> 1 then
    raise exception '週の指定が不正です' using errcode = '22023';
  end if;
  if not v_admin and not coalesce(public.week_is_open(p_week_start), false) then
    if p_week_start > public.jst_now()::date + (select max_days_ahead from public.app_settings where id = 1) then
      raise exception 'この週はまだ入力できません。' using errcode = 'P0001';
    end if;
    raise exception 'この週は締切を過ぎているため変更できません。チャットで運営に連絡してください。' using errcode = 'P0001';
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

  insert into public.submissions (teacher_id, week_start, submitted_at)
  values (p_teacher_id, p_week_start, now())
  on conflict (teacher_id, week_start) do update set submitted_at = now();

  for f in select tf.dow, tf.period from public.teacher_fixed tf where tf.teacher_id = p_teacher_id and tf.adopted loop
    v_d := p_week_start + f.dow - 1;
    continue when v_d <= (now() at time zone 'Asia/Tokyo')::date;
    continue when private.is_closed(v_d);
    if exists (select 1 from public.availability where teacher_id = p_teacher_id and slot_date = v_d and period = f.period) then
      -- 休みを取り消した：講師未定にした授業を戻す
      select lesson_ids into v_ids from public.fixed_absences where teacher_id = p_teacher_id and slot_date = v_d and period = f.period;
      if found then
        update public.assignments x set teacher_id = p_teacher_id
         where x.id = any (v_ids) and x.teacher_id is null and x.teacher_name = ''
           and not exists (select 1 from public.assignments y where y.slot_date = v_d and y.period = f.period and y.teacher_id = p_teacher_id);
        delete from public.fixed_absences where teacher_id = p_teacher_id and slot_date = v_d and period = f.period;
        v_back := v_back || chr(10) || private.date_label(v_d, f.period);
      end if;
      continue;
    end if;
    -- 休み：生徒のいない自動の授業は消し、生徒の入った授業は講師未定に
    delete from public.assignments x
     where x.teacher_id = p_teacher_id and x.slot_date = v_d and x.period = f.period
       and cardinality(x.student_ids) = 0 and jsonb_array_length(coalesce(x.guests, '[]'::jsonb)) = 0 and x.note = '';
    delete from public.teacher_fixed_applied
     where week_start = p_week_start and teacher_id = p_teacher_id and dow = f.dow and period = f.period;
    with u as (
      update public.assignments x set teacher_id = null
       where x.teacher_id = p_teacher_id and x.slot_date = v_d and x.period = f.period
      returning x.id)
    select coalesce(array_agg(id), '{}') into v_ids from u;
    if not exists (select 1 from public.fixed_absences where teacher_id = p_teacher_id and slot_date = v_d and period = f.period) then
      insert into public.fixed_absences (teacher_id, slot_date, period, has_students, lesson_ids)
      values (p_teacher_id, v_d, f.period, cardinality(v_ids) > 0, v_ids);
      v_off := v_off || chr(10) || private.date_label(v_d, f.period) || case when cardinality(v_ids) > 0 then '（生徒あり→講師未定）' else '' end;
    elsif cardinality(v_ids) > 0 then
      update public.fixed_absences set has_students = true, lesson_ids = lesson_ids || v_ids, seen = false
       where teacher_id = p_teacher_id and slot_date = v_d and period = f.period;
    end if;
  end loop;
  if not v_admin then
    if v_off <> '' then
      insert into public.chat_messages (teacher_id, from_admin, body)
      values (p_teacher_id, false, '［自動メッセージ］' || chr(10) || '【お休みの連絡】いつもの授業に入れません' || v_off);
    end if;
    if v_back <> '' then
      insert into public.chat_messages (teacher_id, from_admin, body)
      values (p_teacher_id, false, '［自動メッセージ］' || chr(10) || '【お休みの取り消し】やっぱり入れます' || v_back);
    end if;
  end if;

  perform private.apply_lesson_fixed(null);
  perform private.apply_teacher_fixed(p_teacher_id);
end;
$$;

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
