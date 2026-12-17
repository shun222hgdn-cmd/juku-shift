-- =====================================================================
-- シフト提出・管理：データベースの設計図（本番から書き出した最新の定義）
-- 書き出した日：2026-12-17
--
-- これ1枚が「今の本番」です。同じ処理の古い版は入っていません。
--   ・新しく Supabase を作るとき：SQL Editor にこのファイルを全部貼って Run（README の手順）
--   ・変更の経緯を知りたいとき：supabase/migrations/（1回ごとの変更）と
--     supabase/history/schema_history.sql（040 までの追記の積み重ね）
--   ・DB を変えたら：migrations に 0NN_*.sql を足して本番で実行 →
--     supabase/tools/dump_schema.sql を本番で実行して、このファイルを書き出し直す
--
-- 並び：拡張機能 → 表（列・主キー・制約・索引）→ 外部キー → 関数（スキーマ・名前順）
--       → トリガー → RLS → 表の権限 → 毎日の自動処理 → 最初の1行
-- 秘密の値（LINE の鍵・cron_secret など）は入っていません。line_config に別途入れます。
-- =====================================================================

set search_path = public, extensions;
set check_function_bodies = false;

-- ========== 拡張機能・スキーマ ==========
create extension if not exists pgcrypto with schema extensions;
create extension if not exists pg_cron;
create extension if not exists pg_net;
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- ========== 表 ==========

-- ---------- private.app_config ----------
create table private.app_config (
  key text not null,
  value text not null,
  constraint app_config_pkey PRIMARY KEY (key)
);

-- ---------- private.group_reads ----------
create table private.group_reads (
  teacher_id uuid not null,
  read_at timestamp with time zone not null default now(),
  constraint group_reads_pkey PRIMARY KEY (teacher_id)
);

-- ---------- private.initial_attempts ----------
create table private.initial_attempts (
  at timestamp with time zone not null default now()
);

-- ---------- private.teacher_secrets ----------
create table private.teacher_secrets (
  teacher_id uuid not null,
  pass_hash text not null,
  failed integer not null default 0,
  locked_until timestamp with time zone,
  set_at timestamp with time zone not null default now(),
  constraint teacher_secrets_pkey PRIMARY KEY (teacher_id)
);

-- ---------- private.teacher_sessions ----------
create table private.teacher_sessions (
  token text not null,
  teacher_id uuid not null,
  created_at timestamp with time zone not null default now(),
  last_used timestamp with time zone not null default now(),
  constraint teacher_sessions_pkey PRIMARY KEY (token)
);
CREATE INDEX teacher_sessions_teacher_idx ON private.teacher_sessions USING btree (teacher_id);

-- ---------- private.user_roles ----------
create table private.user_roles (
  user_id uuid not null,
  role text not null,
  constraint user_roles_pkey PRIMARY KEY (user_id),
  constraint user_roles_role_check CHECK ((role = ANY (ARRAY['teacher'::text, 'admin'::text])))
);

-- ---------- public.app_settings ----------
create table public.app_settings (
  id integer not null default 1,
  deadline_days integer not null default 14,
  max_days_ahead integer not null default 50,
  notice text not null default ''::text,
  updated_at timestamp with time zone not null default now(),
  closed_days date[] not null default '{}'::date[],
  constraint app_settings_pkey PRIMARY KEY (id),
  constraint app_settings_closed_days_len CHECK ((cardinality(closed_days) <= 300)),
  constraint app_settings_deadline_days_check CHECK (((deadline_days >= 0) AND (deadline_days <= 60))),
  constraint app_settings_id_check CHECK ((id = 1)),
  constraint app_settings_max_days_ahead_check CHECK (((max_days_ahead >= 7) AND (max_days_ahead <= 120))),
  constraint app_settings_notice_check CHECK ((char_length(notice) <= 1000))
);

-- ---------- public.assignments ----------
create table public.assignments (
  id uuid not null default gen_random_uuid(),
  slot_date date not null,
  period smallint not null,
  teacher_id uuid,
  students text not null default ''::text,
  note text not null default ''::text,
  updated_at timestamp with time zone not null default now(),
  student_ids uuid[] not null default '{}'::uuid[],
  seat smallint,
  subjects jsonb not null default '{}'::jsonb,
  teacher_name text not null default ''::text,
  guests jsonb not null default '[]'::jsonb,
  fixed_id uuid,
  koshu uuid[] not null default '{}'::uuid[],
  constraint assignments_pkey PRIMARY KEY (id),
  constraint assignments_slot_date_period_teacher_id_key UNIQUE (slot_date, period, teacher_id),
  constraint assignments_note_check CHECK ((char_length(note) <= 200)),
  constraint assignments_period_check CHECK (((period >= 1) AND (period <= 8))),
  constraint assignments_seat_check CHECK (((seat >= 1) AND (seat <= 12))),
  constraint assignments_slot_date_check CHECK (((EXTRACT(isodow FROM slot_date) >= (1)::numeric) AND (EXTRACT(isodow FROM slot_date) <= (6)::numeric))),
  constraint assignments_students_check CHECK ((char_length(students) <= 600)),
  constraint assignments_subjects_check CHECK ((jsonb_typeof(subjects) = 'object'::text)),
  constraint assignments_teacher_name_len CHECK ((char_length(teacher_name) <= 20))
);
CREATE INDEX assignments_date_idx ON public.assignments USING btree (slot_date);
CREATE UNIQUE INDEX assignments_seat_uniq ON public.assignments USING btree (slot_date, period, seat) WHERE (seat IS NOT NULL);

-- ---------- public.attendance ----------
create table public.attendance (
  teacher_id uuid not null,
  work_date date not null,
  koma smallint not null,
  updated_at timestamp with time zone not null default now(),
  jimu_min smallint not null default 0,
  constraint attendance_pkey PRIMARY KEY (teacher_id, work_date),
  constraint attendance_jimu_min_check CHECK (((jimu_min >= 0) AND (jimu_min <= 720))),
  constraint attendance_koma_check CHECK (((koma >= 0) AND (koma <= 12)))
);

-- ---------- public.availability ----------
create table public.availability (
  teacher_id uuid not null,
  slot_date date not null,
  period smallint not null,
  created_at timestamp with time zone not null default now(),
  constraint availability_pkey PRIMARY KEY (teacher_id, slot_date, period),
  constraint availability_period_check CHECK (((period >= 1) AND (period <= 8))),
  constraint availability_slot_date_check CHECK (((EXTRACT(isodow FROM slot_date) >= (1)::numeric) AND (EXTRACT(isodow FROM slot_date) <= (6)::numeric)))
);
CREATE INDEX availability_date_idx ON public.availability USING btree (slot_date);

-- ---------- public.chat_messages ----------
create table public.chat_messages (
  id uuid not null default gen_random_uuid(),
  teacher_id uuid not null,
  from_admin boolean not null,
  body text not null default ''::text,
  created_at timestamp with time zone not null default now(),
  read_at timestamp with time zone,
  unsent boolean not null default false,
  constraint chat_messages_pkey PRIMARY KEY (id),
  constraint chat_messages_body_check CHECK ((char_length(body) <= 1000))
);
CREATE INDEX chat_messages_teacher_idx ON public.chat_messages USING btree (teacher_id, created_at);

-- ---------- public.feedback ----------
create table public.feedback (
  id uuid not null default gen_random_uuid(),
  category text not null default 'その他'::text,
  body text not null,
  created_on date not null default ((now() AT TIME ZONE 'Asia/Tokyo'::text))::date,
  status text not null default 'new'::text,
  reply text not null default ''::text,
  is_public boolean not null default false,
  done_at timestamp with time zone,
  constraint feedback_pkey PRIMARY KEY (id),
  constraint feedback_body_check CHECK (((char_length(btrim(body)) >= 1) AND (char_length(btrim(body)) <= 2000))),
  constraint feedback_category_check CHECK ((category = ANY (ARRAY['シフト'::text, '業務'::text, '環境'::text, 'その他'::text]))),
  constraint feedback_reply_check CHECK ((char_length(reply) <= 2000)),
  constraint feedback_status_check CHECK ((status = ANY (ARRAY['new'::text, 'read'::text, 'done'::text])))
);

-- ---------- public.fixed_absences ----------
create table public.fixed_absences (
  teacher_id uuid not null,
  slot_date date not null,
  period smallint not null,
  has_students boolean not null default false,
  lesson_ids uuid[] not null default '{}'::uuid[],
  seen boolean not null default false,
  created_at timestamp with time zone not null default now(),
  constraint fixed_absences_pkey PRIMARY KEY (teacher_id, slot_date, period)
);

-- ---------- public.group_messages ----------
create table public.group_messages (
  id uuid not null default gen_random_uuid(),
  teacher_id uuid not null,
  body text not null default ''::text,
  created_at timestamp with time zone not null default now(),
  unsent boolean not null default false,
  constraint group_messages_pkey PRIMARY KEY (id),
  constraint group_messages_body_check CHECK ((char_length(body) <= 1000))
);
CREATE INDEX group_messages_created_idx ON public.group_messages USING btree (created_at);

-- ---------- public.lesson_fixed ----------
create table public.lesson_fixed (
  id uuid not null default gen_random_uuid(),
  dow smallint not null,
  period smallint not null,
  start_date date not null,
  teacher_id uuid,
  teacher_name text not null default ''::text,
  seat smallint,
  student_ids uuid[] not null default '{}'::uuid[],
  subjects jsonb not null default '{}'::jsonb,
  guests jsonb not null default '[]'::jsonb,
  note text not null default ''::text,
  created_at timestamp with time zone not null default now(),
  constraint lesson_fixed_pkey PRIMARY KEY (id),
  constraint lesson_fixed_dow_check CHECK (((dow >= 1) AND (dow <= 6))),
  constraint lesson_fixed_period_check CHECK (((period >= 1) AND (period <= 8))),
  constraint lesson_fixed_seat_check CHECK (((seat >= 1) AND (seat <= 12)))
);

-- ---------- public.lesson_fixed_applied ----------
create table public.lesson_fixed_applied (
  week_start date not null,
  fixed_id uuid not null,
  constraint lesson_fixed_applied_pkey PRIMARY KEY (week_start, fixed_id)
);

-- ---------- public.line_admin_codes ----------
create table public.line_admin_codes (
  code text not null,
  expires_at timestamp with time zone not null,
  constraint line_admin_codes_pkey PRIMARY KEY (code)
);

-- ---------- public.line_admin_links ----------
create table public.line_admin_links (
  line_user_id text not null,
  name text not null default ''::text,
  linked_at timestamp with time zone not null default now(),
  constraint line_admin_links_pkey PRIMARY KEY (line_user_id)
);

-- ---------- public.line_config ----------
create table public.line_config (
  key text not null,
  value text not null,
  constraint line_config_pkey PRIMARY KEY (key)
);

-- ---------- public.line_link_codes ----------
create table public.line_link_codes (
  code text not null,
  teacher_id uuid not null,
  expires_at timestamp with time zone not null,
  constraint line_link_codes_pkey PRIMARY KEY (code),
  constraint line_link_codes_teacher_id_key UNIQUE (teacher_id)
);

-- ---------- public.line_links ----------
create table public.line_links (
  teacher_id uuid not null,
  line_user_id text not null,
  linked_at timestamp with time zone not null default now(),
  constraint line_links_pkey PRIMARY KEY (teacher_id),
  constraint line_links_line_user_id_key UNIQUE (line_user_id)
);

-- ---------- public.line_outbox ----------
create table public.line_outbox (
  id bigint generated always as identity not null,
  to_user text not null,
  msg text not null,
  created_at timestamp with time zone not null default now(),
  constraint line_outbox_pkey PRIMARY KEY (id)
);

-- ---------- public.line_sent ----------
create table public.line_sent (
  sent_for date not null,
  teacher_id uuid not null,
  sent_at timestamp with time zone not null default now(),
  constraint line_sent_pkey PRIMARY KEY (sent_for, teacher_id)
);

-- ---------- public.makeups ----------
create table public.makeups (
  id uuid not null default gen_random_uuid(),
  slot_date date not null,
  period smallint not null,
  teacher_name text not null default ''::text,
  student_id uuid,
  student_name text not null,
  grade smallint,
  subject text not null default ''::text,
  done boolean not null default false,
  done_at timestamp with time zone,
  created_at timestamp with time zone not null default now(),
  constraint makeups_pkey PRIMARY KEY (id),
  constraint makeups_grade_check CHECK (((grade >= 1) AND (grade <= 12))),
  constraint makeups_period_check CHECK (((period >= 1) AND (period <= 8))),
  constraint makeups_student_name_check CHECK (((char_length(btrim(student_name)) >= 1) AND (char_length(btrim(student_name)) <= 40))),
  constraint makeups_subject_check CHECK ((char_length(subject) <= 20)),
  constraint makeups_teacher_name_check CHECK ((char_length(teacher_name) <= 40))
);
CREATE INDEX makeups_done_date_idx ON public.makeups USING btree (done, slot_date);

-- ---------- public.published_weeks ----------
create table public.published_weeks (
  week_start date not null,
  published_at timestamp with time zone not null default now(),
  constraint published_weeks_pkey PRIMARY KEY (week_start),
  constraint published_weeks_week_start_check CHECK ((EXTRACT(isodow FROM week_start) = (1)::numeric))
);

-- ---------- public.recruit_applies ----------
create table public.recruit_applies (
  recruit_id uuid not null,
  teacher_id uuid not null,
  created_at timestamp with time zone not null default now(),
  constraint recruit_applies_pkey PRIMARY KEY (recruit_id, teacher_id)
);

-- ---------- public.recruits ----------
create table public.recruits (
  id uuid not null default gen_random_uuid(),
  slot_date date not null,
  period smallint not null,
  student_ids uuid[] not null default '{}'::uuid[],
  subjects jsonb not null default '{}'::jsonb,
  students text not null default ''::text,
  seat smallint,
  note text not null default ''::text,
  status text not null default 'open'::text,
  chosen_teacher uuid,
  created_at timestamp with time zone not null default now(),
  closed_at timestamp with time zone,
  requested_by uuid,
  constraint recruits_pkey PRIMARY KEY (id),
  constraint recruits_note_check CHECK ((char_length(note) <= 200)),
  constraint recruits_period_check CHECK (((period >= 1) AND (period <= 8))),
  constraint recruits_seat_check CHECK (((seat >= 1) AND (seat <= 12))),
  constraint recruits_status_check CHECK ((status = ANY (ARRAY['open'::text, 'filled'::text, 'cancelled'::text]))),
  constraint recruits_students_check CHECK ((char_length(students) <= 600))
);
CREATE INDEX recruits_date_idx ON public.recruits USING btree (slot_date);

-- ---------- public.student_fixed ----------
create table public.student_fixed (
  id uuid not null default gen_random_uuid(),
  student_id uuid not null,
  dow smallint not null,
  period smallint not null,
  subject text not null default ''::text,
  constraint student_fixed_pkey PRIMARY KEY (id),
  constraint student_fixed_student_id_dow_period_key UNIQUE (student_id, dow, period),
  constraint student_fixed_dow_check CHECK (((dow >= 1) AND (dow <= 6))),
  constraint student_fixed_period_check CHECK (((period >= 1) AND (period <= 8))),
  constraint student_fixed_subject_check CHECK ((char_length(subject) <= 4))
);
CREATE INDEX student_fixed_student_idx ON public.student_fixed USING btree (student_id);

-- ---------- public.students ----------
create table public.students (
  id uuid not null default gen_random_uuid(),
  name text not null,
  grade smallint not null,
  active boolean not null default true,
  created_at timestamp with time zone not null default now(),
  constraint students_pkey PRIMARY KEY (id),
  constraint students_grade_check CHECK (((grade >= 1) AND (grade <= 12))),
  constraint students_name_check CHECK (((char_length(btrim(name)) >= 1) AND (char_length(btrim(name)) <= 40)))
);
CREATE INDEX students_active_grade_idx ON public.students USING btree (active, grade);

-- ---------- public.submissions ----------
create table public.submissions (
  teacher_id uuid not null,
  week_start date not null,
  submitted_at timestamp with time zone not null default now(),
  constraint submissions_pkey PRIMARY KEY (teacher_id, week_start),
  constraint submissions_week_start_check CHECK ((EXTRACT(isodow FROM week_start) = (1)::numeric))
);

-- ---------- public.teacher_fixed ----------
create table public.teacher_fixed (
  teacher_id uuid not null,
  dow smallint not null,
  period smallint not null,
  adopted boolean not null default false,
  created_at timestamp with time zone not null default now(),
  by_lesson boolean not null default false,
  constraint teacher_fixed_pkey PRIMARY KEY (teacher_id, dow, period),
  constraint teacher_fixed_dow_check CHECK (((dow >= 1) AND (dow <= 6))),
  constraint teacher_fixed_period_check CHECK (((period >= 1) AND (period <= 8)))
);

-- ---------- public.teacher_fixed_applied ----------
create table public.teacher_fixed_applied (
  week_start date not null,
  teacher_id uuid not null,
  dow smallint not null,
  period smallint not null,
  constraint teacher_fixed_applied_pkey PRIMARY KEY (week_start, teacher_id, dow, period)
);

-- ---------- public.teacher_skills ----------
create table public.teacher_skills (
  teacher_id uuid not null,
  skills jsonb not null default '{}'::jsonb,
  updated_at timestamp with time zone not null default now(),
  constraint teacher_skills_pkey PRIMARY KEY (teacher_id),
  constraint teacher_skills_skills_check CHECK ((jsonb_typeof(skills) = 'object'::text))
);

-- ---------- public.teachers ----------
create table public.teachers (
  id uuid not null default gen_random_uuid(),
  name text not null,
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamp with time zone not null default now(),
  constraint teachers_pkey PRIMARY KEY (id),
  constraint teachers_name_check CHECK (((char_length(btrim(name)) >= 1) AND (char_length(btrim(name)) <= 40)))
);
CREATE UNIQUE INDEX teachers_active_name_uq ON public.teachers USING btree (name) WHERE active;

-- ========== 表どうしのつながり（外部キー） ==========
alter table private.group_reads add constraint group_reads_teacher_id_fkey FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE CASCADE;
alter table private.teacher_secrets add constraint teacher_secrets_teacher_id_fkey FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE CASCADE;
alter table private.teacher_sessions add constraint teacher_sessions_teacher_id_fkey FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE CASCADE;
alter table private.user_roles add constraint user_roles_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.assignments add constraint assignments_fixed_id_fkey FOREIGN KEY (fixed_id) REFERENCES lesson_fixed(id) ON DELETE SET NULL;
alter table public.assignments add constraint assignments_teacher_id_fkey FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE CASCADE;
alter table public.attendance add constraint attendance_teacher_id_fkey FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE CASCADE;
alter table public.availability add constraint availability_teacher_id_fkey FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE CASCADE;
alter table public.chat_messages add constraint chat_messages_teacher_id_fkey FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE CASCADE;
alter table public.fixed_absences add constraint fixed_absences_teacher_id_fkey FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE CASCADE;
alter table public.group_messages add constraint group_messages_teacher_id_fkey FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE CASCADE;
alter table public.lesson_fixed add constraint lesson_fixed_teacher_id_fkey FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE SET NULL;
alter table public.lesson_fixed_applied add constraint lesson_fixed_applied_fixed_id_fkey FOREIGN KEY (fixed_id) REFERENCES lesson_fixed(id) ON DELETE CASCADE;
alter table public.line_link_codes add constraint line_link_codes_teacher_id_fkey FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE CASCADE;
alter table public.line_links add constraint line_links_teacher_id_fkey FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE CASCADE;
alter table public.line_sent add constraint line_sent_teacher_id_fkey FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE CASCADE;
alter table public.makeups add constraint makeups_student_id_fkey FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE SET NULL;
alter table public.recruit_applies add constraint recruit_applies_recruit_id_fkey FOREIGN KEY (recruit_id) REFERENCES recruits(id) ON DELETE CASCADE;
alter table public.recruit_applies add constraint recruit_applies_teacher_id_fkey FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE CASCADE;
alter table public.recruits add constraint recruits_chosen_teacher_fkey FOREIGN KEY (chosen_teacher) REFERENCES teachers(id) ON DELETE SET NULL;
alter table public.recruits add constraint recruits_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES teachers(id) ON DELETE SET NULL;
alter table public.student_fixed add constraint student_fixed_student_id_fkey FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE;
alter table public.submissions add constraint submissions_teacher_id_fkey FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE CASCADE;
alter table public.teacher_fixed add constraint teacher_fixed_teacher_id_fkey FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE CASCADE;
alter table public.teacher_fixed_applied add constraint teacher_fixed_applied_teacher_id_fkey FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE CASCADE;
alter table public.teacher_skills add constraint teacher_skills_teacher_id_fkey FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE CASCADE;

-- ========== 関数 ==========

CREATE OR REPLACE FUNCTION private.apply_lesson_fixed(p_fixed uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
revoke all on function private.apply_lesson_fixed(p_fixed uuid) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.apply_teacher_fixed(p_teacher uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
revoke all on function private.apply_teacher_fixed(p_teacher uuid) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.closed_days_changed()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
revoke all on function private.closed_days_changed() from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.cron_health_notify()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v text[] := private.cron_problems();
begin
  if cardinality(v) = 0 or not exists (select 1 from public.line_admin_links) then return; end if;
  insert into public.line_outbox (to_user, msg)
  select line_user_id,
    '【注意】シフトアプリの自動処理が止まっています' || chr(10) || chr(10)
    || array_to_string(v, chr(10)) || chr(10) || chr(10)
    || 'Supabase の管理画面（Integrations → Cron）で確認してください。'
  from public.line_admin_links;
  perform net.http_post(
    url := 'https://qldfuwijzkuuxrrokzay.supabase.co/functions/v1/line',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select value from public.line_config where key = 'cron_secret')),
    body := '{"kind":"outbox"}'::jsonb
  );
end;
$function$
;
revoke all on function private.cron_health_notify() from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.cron_problems()
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_out text[] := '{}';
  w record;
  v_job record;
  v_last record;
  v_ok timestamptz;
begin
  for w in select * from (values
      ('juku-shift-purge', '古いデータの削除'),
      ('juku-shift-fixed', 'いつもの授業の自動投入'),
      ('juku-shift-line', '講師へのLINE通知'),
      ('juku-shift-line-urgent', '急募のLINE（夕方）')) as t(job, label)
  loop
    select * into v_job from cron.job j where j.jobname = w.job;
    if not found then
      v_out := v_out || (w.label || '：登録されていません');
      continue;
    end if;
    if not v_job.active then
      v_out := v_out || (w.label || '：止められています');
      continue;
    end if;
    select d.status, d.start_time, d.return_message into v_last
      from cron.job_run_details d where d.jobid = v_job.jobid order by d.start_time desc limit 1;
    select max(d.start_time) into v_ok from cron.job_run_details d where d.jobid = v_job.jobid and d.status = 'succeeded';
    if v_last.status is not null and v_last.status not in ('succeeded', 'running', 'starting') then
      v_out := v_out || (w.label || '：前回の実行が失敗しました（' || left(coalesce(v_last.return_message, ''), 80) || '）');
    elsif v_ok is null or v_ok < now() - interval '26 hours' then
      v_out := v_out || (w.label || '：' || case when v_ok is null then 'まだ一度も成功していません'
        else to_char(v_ok at time zone 'Asia/Tokyo', 'FMMM/FMDD HH24:MI') || ' から動いていません' end);
    end if;
  end loop;
  return v_out;
end;
$function$
;
revoke all on function private.cron_problems() from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.date_label(p_date date, p_period integer)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select extract(month from p_date)::int || '/' || extract(day from p_date)::int
      || '(' || (array['月','火','水','木','金','土','日'])[extract(isodow from p_date)::int] || ')' || p_period || '限'
$function$
;
revoke all on function private.date_label(p_date date, p_period integer) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.drop_fixed_lessons(p_teacher uuid, p_dow integer, p_period integer, p_keep_days integer DEFAULT 0)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  delete from public.assignments x
  where x.teacher_id = p_teacher and x.period = p_period and extract(isodow from x.slot_date) = p_dow
    and x.slot_date > (now() at time zone 'Asia/Tokyo')::date
    and x.slot_date >= (now() at time zone 'Asia/Tokyo')::date + p_keep_days
    and cardinality(x.student_ids) = 0 and jsonb_array_length(coalesce(x.guests, '[]'::jsonb)) = 0 and x.note = '';
  delete from public.teacher_fixed_applied a
  where a.teacher_id = p_teacher and a.dow = p_dow and a.period = p_period
    and a.week_start >= (now() at time zone 'Asia/Tokyo')::date - 6;
$function$
;
revoke all on function private.drop_fixed_lessons(p_teacher uuid, p_dow integer, p_period integer, p_keep_days integer) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.initial_ok(p_initial text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
revoke all on function private.initial_ok(p_initial text) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.is_closed(p_date date)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce((select p_date = any (s.closed_days) from public.app_settings s where s.id = 1), false)
$function$
;
revoke all on function private.is_closed(p_date date) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.lesson_text(p_ids uuid[], p_subj jsonb, p_guests jsonb)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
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
$function$
;
revoke all on function private.lesson_text(p_ids uuid[], p_subj jsonb, p_guests jsonb) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.line_urgent_evening()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
revoke all on function private.line_urgent_evening() from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.line_urgent_recruit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
revoke all on function private.line_urgent_recruit() from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.skip_closed_day()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if private.is_closed(new.slot_date) then return null; end if;
  return new;
end;
$function$
;
revoke all on function private.skip_closed_day() from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.slot_label(p_dow integer, p_period integer)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select (array['月','火','水','木','金','土'])[p_dow] || p_period::text
$function$
;
revoke all on function private.slot_label(p_dow integer, p_period integer) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_cron_status()
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.is_admin() then
    raise exception '権限がありません' using errcode = '42501';
  end if;
  return private.cron_problems();
end;
$function$
;
revoke all on function public.admin_cron_status() from public, anon, authenticated, service_role;
grant execute on function public.admin_cron_status() to authenticated;

CREATE OR REPLACE FUNCTION public.admin_reset_teacher_password(p_teacher uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.is_admin() then
    raise exception '権限がありません' using errcode = '42501';
  end if;
  delete from private.teacher_secrets where teacher_id = p_teacher;
  delete from private.teacher_sessions where teacher_id = p_teacher;
end;
$function$
;
revoke all on function public.admin_reset_teacher_password(p_teacher uuid) from public, anon, authenticated, service_role;
grant execute on function public.admin_reset_teacher_password(p_teacher uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.admin_teachers_with_password()
 RETURNS SETOF uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.is_admin() then
    raise exception '権限がありません' using errcode = '42501';
  end if;
  return query select teacher_id from private.teacher_secrets;
end;
$function$
;
revoke all on function public.admin_teachers_with_password() from public, anon, authenticated, service_role;
grant execute on function public.admin_teachers_with_password() to authenticated;

CREATE OR REPLACE FUNCTION public.app_role()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when auth.role() = 'anon' then 'teacher'
    else (select role from private.user_roles where user_id = auth.uid())
  end
$function$
;
revoke all on function public.app_role() from public, anon, authenticated, service_role;
grant execute on function public.app_role() to anon;
grant execute on function public.app_role() to authenticated;
grant execute on function public.app_role() to public;

CREATE OR REPLACE FUNCTION public.apply_fixed(p_week_start date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
revoke all on function public.apply_fixed(p_week_start date) from public, anon, authenticated, service_role;
grant execute on function public.apply_fixed(p_week_start date) to authenticated;

CREATE OR REPLACE FUNCTION public.apply_teacher_fixed()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.is_admin() then raise exception '権限がありません' using errcode = '42501'; end if;
  return private.apply_lesson_fixed(null) + private.apply_teacher_fixed(null);
end;
$function$
;
revoke all on function public.apply_teacher_fixed() from public, anon, authenticated, service_role;
grant execute on function public.apply_teacher_fixed() to authenticated;

CREATE OR REPLACE FUNCTION public.attendance_admin(p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
revoke all on function public.attendance_admin(p_from date, p_to date) from public, anon, authenticated, service_role;
grant execute on function public.attendance_admin(p_from date, p_to date) to authenticated;

CREATE OR REPLACE FUNCTION public.attendance_mine(p_token text, p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
revoke all on function public.attendance_mine(p_token text, p_from date, p_to date) from public, anon, authenticated, service_role;
grant execute on function public.attendance_mine(p_token text, p_from date, p_to date) to anon;
grant execute on function public.attendance_mine(p_token text, p_from date, p_to date) to authenticated;

CREATE OR REPLACE FUNCTION public.attendance_set(p_token text, p_date date, p_koma integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
revoke all on function public.attendance_set(p_token text, p_date date, p_koma integer) from public, anon, authenticated, service_role;
grant execute on function public.attendance_set(p_token text, p_date date, p_koma integer) to anon;
grant execute on function public.attendance_set(p_token text, p_date date, p_koma integer) to authenticated;

CREATE OR REPLACE FUNCTION public.attendance_set(p_token text, p_date date, p_koma integer, p_jimu integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
revoke all on function public.attendance_set(p_token text, p_date date, p_koma integer, p_jimu integer) from public, anon, authenticated, service_role;
grant execute on function public.attendance_set(p_token text, p_date date, p_koma integer, p_jimu integer) to anon;
grant execute on function public.attendance_set(p_token text, p_date date, p_koma integer, p_jimu integer) to authenticated;

CREATE OR REPLACE FUNCTION public.chat_admin_list(p_teacher uuid, p_mark_read boolean DEFAULT false)
 RETURNS TABLE(id uuid, from_admin boolean, body text, created_at timestamp with time zone, read_at timestamp with time zone, unsent boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
revoke all on function public.chat_admin_list(p_teacher uuid, p_mark_read boolean) from public, anon, authenticated, service_role;
grant execute on function public.chat_admin_list(p_teacher uuid, p_mark_read boolean) to authenticated;

CREATE OR REPLACE FUNCTION public.chat_admin_send(p_teacher uuid, p_body text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.is_admin() then
    raise exception '権限がありません' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_body, ''))) not between 1 and 1000 then
    raise exception 'メッセージは1〜1000文字で入力してください' using errcode = '22023';
  end if;
  insert into public.chat_messages (teacher_id, from_admin, body) values (p_teacher, true, btrim(p_body));
end;
$function$
;
revoke all on function public.chat_admin_send(p_teacher uuid, p_body text) from public, anon, authenticated, service_role;
grant execute on function public.chat_admin_send(p_teacher uuid, p_body text) to authenticated;

CREATE OR REPLACE FUNCTION public.chat_admin_threads()
 RETURNS TABLE(teacher_id uuid, last_body text, last_at timestamp with time zone, last_from_admin boolean, last_unsent boolean, unread integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
revoke all on function public.chat_admin_threads() from public, anon, authenticated, service_role;
grant execute on function public.chat_admin_threads() to authenticated;

CREATE OR REPLACE FUNCTION public.chat_admin_unsend(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.is_admin() then
    raise exception '権限がありません' using errcode = '42501';
  end if;
  update public.chat_messages m set unsent = true, body = '' where m.id = p_id and m.from_admin;
end;
$function$
;
revoke all on function public.chat_admin_unsend(p_id uuid) from public, anon, authenticated, service_role;
grant execute on function public.chat_admin_unsend(p_id uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.chat_list(p_token text, p_mark_read boolean DEFAULT false)
 RETURNS TABLE(id uuid, from_admin boolean, body text, created_at timestamp with time zone, read_at timestamp with time zone, unsent boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
revoke all on function public.chat_list(p_token text, p_mark_read boolean) from public, anon, authenticated, service_role;
grant execute on function public.chat_list(p_token text, p_mark_read boolean) to anon;
grant execute on function public.chat_list(p_token text, p_mark_read boolean) to authenticated;

CREATE OR REPLACE FUNCTION public.chat_require(p_token text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v uuid := public.chat_teacher_of(p_token);
begin
  if v is null then
    raise exception 'もう一度パスワードを入れてください' using errcode = '28000';
  end if;
  return v;
end;
$function$
;
revoke all on function public.chat_require(p_token text) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.chat_send(p_token text, p_body text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v uuid := public.chat_require(p_token);
begin
  if char_length(btrim(coalesce(p_body, ''))) not between 1 and 1000 then
    raise exception 'メッセージは1〜1000文字で入力してください' using errcode = '22023';
  end if;
  insert into public.chat_messages (teacher_id, from_admin, body) values (v, false, btrim(p_body));
end;
$function$
;
revoke all on function public.chat_send(p_token text, p_body text) from public, anon, authenticated, service_role;
grant execute on function public.chat_send(p_token text, p_body text) to anon;
grant execute on function public.chat_send(p_token text, p_body text) to authenticated;

CREATE OR REPLACE FUNCTION public.chat_teacher_of(p_token text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
revoke all on function public.chat_teacher_of(p_token text) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.chat_unread(p_token text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v uuid := public.chat_teacher_of(p_token);
begin
  return (select count(*)::int from public.chat_messages m
    where m.teacher_id = v and m.from_admin and m.read_at is null and not m.unsent
      and m.created_at >= now() - interval '1 month');
end;
$function$
;
revoke all on function public.chat_unread(p_token text) from public, anon, authenticated, service_role;
grant execute on function public.chat_unread(p_token text) to anon;
grant execute on function public.chat_unread(p_token text) to authenticated;

CREATE OR REPLACE FUNCTION public.chat_unsend(p_token text, p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v uuid := public.chat_require(p_token);
begin
  update public.chat_messages m set unsent = true, body = ''
  where m.id = p_id and m.teacher_id = v and not m.from_admin;
end;
$function$
;
revoke all on function public.chat_unsend(p_token text, p_id uuid) from public, anon, authenticated, service_role;
grant execute on function public.chat_unsend(p_token text, p_id uuid) to anon;
grant execute on function public.chat_unsend(p_token text, p_id uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.feedback_set_done_at()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
$function$
;
revoke all on function public.feedback_set_done_at() from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fixed_absences_admin()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
revoke all on function public.fixed_absences_admin() from public, anon, authenticated, service_role;
grant execute on function public.fixed_absences_admin() to authenticated;

CREATE OR REPLACE FUNCTION public.fixed_absences_seen(p_teacher uuid DEFAULT NULL::uuid, p_date date DEFAULT NULL::date, p_period integer DEFAULT NULL::integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.is_admin() then raise exception '権限がありません' using errcode = '42501'; end if;
  update public.fixed_absences set seen = true
  where p_teacher is null or (teacher_id = p_teacher and slot_date = p_date and period = p_period);
end;
$function$
;
revoke all on function public.fixed_absences_seen(p_teacher uuid, p_date date, p_period integer) from public, anon, authenticated, service_role;
grant execute on function public.fixed_absences_seen(p_teacher uuid, p_date date, p_period integer) to authenticated;

CREATE OR REPLACE FUNCTION public.grade_label(p_grade integer)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case
    when p_grade between 1 and 6 then '小' || p_grade
    when p_grade between 7 and 9 then '中' || (p_grade - 6)
    when p_grade between 10 and 12 then '高' || (p_grade - 9)
    else '?'
  end
$function$
;
revoke all on function public.grade_label(p_grade integer) from public, anon, authenticated, service_role;
grant execute on function public.grade_label(p_grade integer) to anon;
grant execute on function public.grade_label(p_grade integer) to authenticated;
grant execute on function public.grade_label(p_grade integer) to public;

CREATE OR REPLACE FUNCTION public.group_list(p_token text, p_mark_read boolean DEFAULT false)
 RETURNS TABLE(id uuid, teacher_id uuid, sender text, body text, created_at timestamp with time zone, unsent boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
revoke all on function public.group_list(p_token text, p_mark_read boolean) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.group_send(p_token text, p_body text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v uuid := public.chat_require(p_token);
begin
  if char_length(btrim(coalesce(p_body, ''))) not between 1 and 1000 then
    raise exception 'メッセージは1〜1000文字で入力してください' using errcode = '22023';
  end if;
  insert into public.group_messages (teacher_id, body) values (v, btrim(p_body));
  insert into private.group_reads (teacher_id, read_at) values (v, now())
  on conflict (teacher_id) do update set read_at = excluded.read_at;
end;
$function$
;
revoke all on function public.group_send(p_token text, p_body text) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.group_unread(p_token text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v uuid := public.chat_teacher_of(p_token);
begin
  if v is null then return 0; end if;
  return (select count(*)::int from public.group_messages m
    where m.teacher_id <> v and not m.unsent
      and m.created_at >= now() - interval '1 month'
      and m.created_at > coalesce((select r.read_at from private.group_reads r where r.teacher_id = v), '-infinity'::timestamptz));
end;
$function$
;
revoke all on function public.group_unread(p_token text) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.group_unsend(p_token text, p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v uuid := public.chat_require(p_token);
begin
  update public.group_messages m set unsent = true, body = '' where m.id = p_id and m.teacher_id = v;
end;
$function$
;
revoke all on function public.group_unsend(p_token text, p_id uuid) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.is_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select coalesce(public.app_role() = 'admin', false)
$function$
;
revoke all on function public.is_admin() from public, anon, authenticated, service_role;
grant execute on function public.is_admin() to anon;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.is_admin() to public;

CREATE OR REPLACE FUNCTION public.is_staff()
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select public.app_role() is not null
$function$
;
revoke all on function public.is_staff() from public, anon, authenticated, service_role;
grant execute on function public.is_staff() to anon;
grant execute on function public.is_staff() to authenticated;
grant execute on function public.is_staff() to public;

CREATE OR REPLACE FUNCTION public.jst_now()
 RETURNS timestamp without time zone
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select (now() at time zone 'Asia/Tokyo')
$function$
;
revoke all on function public.jst_now() from public, anon, authenticated, service_role;
grant execute on function public.jst_now() to anon;
grant execute on function public.jst_now() to authenticated;
grant execute on function public.jst_now() to public;

CREATE OR REPLACE FUNCTION public.lesson_fix(p_date date, p_period integer, p_items jsonb, p_fixed_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
revoke all on function public.lesson_fix(p_date date, p_period integer, p_items jsonb, p_fixed_id uuid) from public, anon, authenticated, service_role;
grant execute on function public.lesson_fix(p_date date, p_period integer, p_items jsonb, p_fixed_id uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.lesson_unfix(p_fixed_id uuid, p_after date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
revoke all on function public.lesson_unfix(p_fixed_id uuid, p_after date) from public, anon, authenticated, service_role;
grant execute on function public.lesson_unfix(p_fixed_id uuid, p_after date) to authenticated;

CREATE OR REPLACE FUNCTION public.line_admin_code()
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
revoke all on function public.line_admin_code() from public, anon, authenticated, service_role;
grant execute on function public.line_admin_code() to authenticated;

CREATE OR REPLACE FUNCTION public.line_admin_status()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.is_admin() then raise exception '権限がありません' using errcode = '42501'; end if;
  delete from public.line_admin_codes where expires_at < now();
  return jsonb_build_object(
    'links', coalesce((select jsonb_agg(jsonb_build_object('id', line_user_id, 'name', name, 'linked_at', linked_at) order by linked_at)
                        from public.line_admin_links), '[]'::jsonb),
    'code', (select code from public.line_admin_codes order by expires_at desc limit 1)
  );
end;
$function$
;
revoke all on function public.line_admin_status() from public, anon, authenticated, service_role;
grant execute on function public.line_admin_status() to authenticated;

CREATE OR REPLACE FUNCTION public.line_admin_unlink(p_id text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.is_admin() then raise exception '権限がありません' using errcode = '42501'; end if;
  delete from public.line_admin_links where line_user_id = p_id;
end;
$function$
;
revoke all on function public.line_admin_unlink(p_id text) from public, anon, authenticated, service_role;
grant execute on function public.line_admin_unlink(p_id text) to authenticated;

CREATE OR REPLACE FUNCTION public.line_code(p_token text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
revoke all on function public.line_code(p_token text) from public, anon, authenticated, service_role;
grant execute on function public.line_code(p_token text) to anon;
grant execute on function public.line_code(p_token text) to authenticated;

CREATE OR REPLACE FUNCTION public.line_forget(p_user text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  delete from public.line_links where line_user_id = p_user;
  delete from public.line_admin_links where line_user_id = p_user;
$function$
;
revoke all on function public.line_forget(p_user text) from public, anon, authenticated, service_role;
grant execute on function public.line_forget(p_user text) to service_role;

CREATE OR REPLACE FUNCTION public.line_link_by_code(p_code text, p_user text, p_name text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
revoke all on function public.line_link_by_code(p_code text, p_user text, p_name text) from public, anon, authenticated, service_role;
grant execute on function public.line_link_by_code(p_code text, p_user text, p_name text) to service_role;

CREATE OR REPLACE FUNCTION public.line_linked_admin()
 RETURNS SETOF uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.is_admin() then raise exception '権限がありません' using errcode = '42501'; end if;
  return query select teacher_id from public.line_links;
end;
$function$
;
revoke all on function public.line_linked_admin() from public, anon, authenticated, service_role;
grant execute on function public.line_linked_admin() to authenticated;

CREATE OR REPLACE FUNCTION public.line_outbox_take(p_secret text)
 RETURNS TABLE(to_user text, msg text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_secret is null or p_secret <> (select value from public.line_config where key = 'cron_secret') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query delete from public.line_outbox o returning o.to_user, o.msg;
end;
$function$
;
revoke all on function public.line_outbox_take(p_secret text) from public, anon, authenticated, service_role;
grant execute on function public.line_outbox_take(p_secret text) to service_role;

CREATE OR REPLACE FUNCTION public.line_status(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v uuid := public.chat_require(p_token);
begin
  return jsonb_build_object(
    'linked', exists (select 1 from public.line_links where teacher_id = v),
    'code', (select code from public.line_link_codes where teacher_id = v and expires_at > now())
  );
end;
$function$
;
revoke all on function public.line_status(p_token text) from public, anon, authenticated, service_role;
grant execute on function public.line_status(p_token text) to anon;
grant execute on function public.line_status(p_token text) to authenticated;

CREATE OR REPLACE FUNCTION public.line_tomorrow(p_secret text)
 RETURNS TABLE(to_user text, msg text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
revoke all on function public.line_tomorrow(p_secret text) from public, anon, authenticated, service_role;
grant execute on function public.line_tomorrow(p_secret text) to service_role;

CREATE OR REPLACE FUNCTION public.line_unlink(p_token text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v uuid := public.chat_require(p_token);
begin
  delete from public.line_links where teacher_id = v;
end;
$function$
;
revoke all on function public.line_unlink(p_token text) from public, anon, authenticated, service_role;
grant execute on function public.line_unlink(p_token text) to anon;
grant execute on function public.line_unlink(p_token text) to authenticated;

CREATE OR REPLACE FUNCTION public.promote_students()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
revoke all on function public.promote_students() from public, anon, authenticated, service_role;
grant execute on function public.promote_students() to authenticated;

CREATE OR REPLACE FUNCTION public.purge_old()
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  delete from public.chat_messages where created_at < now() - interval '1 month';
  delete from public.group_messages where created_at < now() - interval '1 month';
  delete from public.feedback where status = 'done' and done_at < now() - interval '14 days';
  delete from private.teacher_sessions where last_used < now() - interval '180 days';
  delete from public.recruits where (status <> 'open' and closed_at < now() - interval '30 days') or slot_date < (now() at time zone 'Asia/Tokyo')::date - 30;
  delete from public.makeups where done and done_at < now() - interval '7 days';
$function$
;
revoke all on function public.purge_old() from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.recruit_admin_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
revoke all on function public.recruit_admin_list() from public, anon, authenticated, service_role;
grant execute on function public.recruit_admin_list() to authenticated;

CREATE OR REPLACE FUNCTION public.recruit_apply(p_token text, p_id uuid, p_ok boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
revoke all on function public.recruit_apply(p_token text, p_id uuid, p_ok boolean) from public, anon, authenticated, service_role;
grant execute on function public.recruit_apply(p_token text, p_id uuid, p_ok boolean) to anon;
grant execute on function public.recruit_apply(p_token text, p_id uuid, p_ok boolean) to authenticated;

CREATE OR REPLACE FUNCTION public.recruit_cancel(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.is_admin() then
    raise exception '権限がありません' using errcode = '42501';
  end if;
  update public.recruits set status = 'cancelled', closed_at = now() where id = p_id and status = 'open';
end;
$function$
;
revoke all on function public.recruit_cancel(p_id uuid) from public, anon, authenticated, service_role;
grant execute on function public.recruit_cancel(p_id uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.recruit_choose(p_id uuid, p_teacher uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    v_seat := r.seat;
    if v_seat is not null and exists (select 1 from public.assignments where slot_date = r.slot_date and period = r.period and seat = v_seat) then
      v_seat := null;
    end if;
    insert into public.assignments (slot_date, period, teacher_id, seat, student_ids, subjects, students, note)
    values (r.slot_date, r.period, p_teacher, v_seat, r.student_ids, r.subjects, r.students, '');
  end if;
  update public.recruits set status = 'filled', chosen_teacher = p_teacher, closed_at = now() where id = p_id;
end;
$function$
;
revoke all on function public.recruit_choose(p_id uuid, p_teacher uuid) from public, anon, authenticated, service_role;
grant execute on function public.recruit_choose(p_id uuid, p_teacher uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.recruit_create(p_date date, p_period integer, p_student_ids uuid[], p_note text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
revoke all on function public.recruit_create(p_date date, p_period integer, p_student_ids uuid[], p_note text) from public, anon, authenticated, service_role;
grant execute on function public.recruit_create(p_date date, p_period integer, p_student_ids uuid[], p_note text) to authenticated;

CREATE OR REPLACE FUNCTION public.recruit_list(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
revoke all on function public.recruit_list(p_token text) from public, anon, authenticated, service_role;
grant execute on function public.recruit_list(p_token text) to anon;
grant execute on function public.recruit_list(p_token text) to authenticated;

CREATE OR REPLACE FUNCTION public.recruit_request(p_token text, p_assignment uuid, p_note text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
revoke all on function public.recruit_request(p_token text, p_assignment uuid, p_note text) from public, anon, authenticated, service_role;
grant execute on function public.recruit_request(p_token text, p_assignment uuid, p_note text) to anon;
grant execute on function public.recruit_request(p_token text, p_assignment uuid, p_note text) to authenticated;

CREATE OR REPLACE FUNCTION public.recruit_withdraw(p_token text, p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
revoke all on function public.recruit_withdraw(p_token text, p_id uuid) from public, anon, authenticated, service_role;
grant execute on function public.recruit_withdraw(p_token text, p_id uuid) to anon;
grant execute on function public.recruit_withdraw(p_token text, p_id uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.save_slot(p_date date, p_period integer, p_items jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
revoke all on function public.save_slot(p_date date, p_period integer, p_items jsonb) from public, anon, authenticated, service_role;
grant execute on function public.save_slot(p_date date, p_period integer, p_items jsonb) to authenticated;

CREATE OR REPLACE FUNCTION public.set_student_fixed(p_student uuid, p_items jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
revoke all on function public.set_student_fixed(p_student uuid, p_items jsonb) from public, anon, authenticated, service_role;
grant execute on function public.set_student_fixed(p_student uuid, p_items jsonb) to authenticated;

CREATE OR REPLACE FUNCTION public.skills_all()
 RETURNS TABLE(teacher_id uuid, skills jsonb, updated_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.is_admin() then raise exception '権限がありません' using errcode = '42501'; end if;
  return query select s.teacher_id, s.skills, s.updated_at from public.teacher_skills s;
end;
$function$
;
revoke all on function public.skills_all() from public, anon, authenticated, service_role;
grant execute on function public.skills_all() to authenticated;

CREATE OR REPLACE FUNCTION public.skills_mine(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v uuid := public.chat_require(p_token);
begin
  return coalesce((select jsonb_build_object('skills', skills, 'updated_at', updated_at) from public.teacher_skills where teacher_id = v),
                  jsonb_build_object('skills', '{}'::jsonb, 'updated_at', null));
end;
$function$
;
revoke all on function public.skills_mine(p_token text) from public, anon, authenticated, service_role;
grant execute on function public.skills_mine(p_token text) to anon;
grant execute on function public.skills_mine(p_token text) to authenticated;

CREATE OR REPLACE FUNCTION public.skills_set(p_token text, p_skills jsonb)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
revoke all on function public.skills_set(p_token text, p_skills jsonb) from public, anon, authenticated, service_role;
grant execute on function public.skills_set(p_token text, p_skills jsonb) to anon;
grant execute on function public.skills_set(p_token text, p_skills jsonb) to authenticated;

CREATE OR REPLACE FUNCTION public.submit_availability(p_token text, p_teacher_id uuid, p_week_start date, p_slots jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
revoke all on function public.submit_availability(p_token text, p_teacher_id uuid, p_week_start date, p_slots jsonb) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.teacher_check(p_token text)
 RETURNS uuid
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select public.chat_teacher_of(p_token)
$function$
;
revoke all on function public.teacher_check(p_token text) from public, anon, authenticated, service_role;
grant execute on function public.teacher_check(p_token text) to anon;
grant execute on function public.teacher_check(p_token text) to authenticated;

CREATE OR REPLACE FUNCTION public.teacher_check_initial(p_teacher uuid, p_initial text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if exists (select 1 from private.teacher_secrets where teacher_id = p_teacher) then
    raise exception 'パスワードはもう決まっています' using errcode = 'P0001';
  end if;
  return private.initial_ok(p_initial);
end;
$function$
;
revoke all on function public.teacher_check_initial(p_teacher uuid, p_initial text) from public, anon, authenticated, service_role;
grant execute on function public.teacher_check_initial(p_teacher uuid, p_initial text) to anon;
grant execute on function public.teacher_check_initial(p_teacher uuid, p_initial text) to authenticated;

CREATE OR REPLACE FUNCTION public.teacher_fixed_adopt(p_teacher uuid, p_dow integer, p_period integer, p_adopt boolean)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
revoke all on function public.teacher_fixed_adopt(p_teacher uuid, p_dow integer, p_period integer, p_adopt boolean) from public, anon, authenticated, service_role;
grant execute on function public.teacher_fixed_adopt(p_teacher uuid, p_dow integer, p_period integer, p_adopt boolean) to authenticated;

CREATE OR REPLACE FUNCTION public.teacher_fixed_all()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.is_admin() then raise exception '権限がありません' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('teacher_id', teacher_id, 'dow', dow, 'period', period, 'adopted', adopted) order by dow, period)
    from public.teacher_fixed), '[]'::jsonb);
end;
$function$
;
revoke all on function public.teacher_fixed_all() from public, anon, authenticated, service_role;
grant execute on function public.teacher_fixed_all() to authenticated;

CREATE OR REPLACE FUNCTION public.teacher_fixed_mine(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v uuid := public.chat_require(p_token);
begin
  return coalesce((select jsonb_agg(jsonb_build_object('dow', dow, 'period', period, 'adopted', adopted) order by dow, period)
    from public.teacher_fixed where teacher_id = v), '[]'::jsonb);
end;
$function$
;
revoke all on function public.teacher_fixed_mine(p_token text) from public, anon, authenticated, service_role;
grant execute on function public.teacher_fixed_mine(p_token text) to anon;
grant execute on function public.teacher_fixed_mine(p_token text) to authenticated;

CREATE OR REPLACE FUNCTION public.teacher_fixed_set(p_token text, p_slots jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
revoke all on function public.teacher_fixed_set(p_token text, p_slots jsonb) from public, anon, authenticated, service_role;
grant execute on function public.teacher_fixed_set(p_token text, p_slots jsonb) to anon;
grant execute on function public.teacher_fixed_set(p_token text, p_slots jsonb) to authenticated;

CREATE OR REPLACE FUNCTION public.teacher_has_password(p_teacher uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (select 1 from private.teacher_secrets where teacher_id = p_teacher)
$function$
;
revoke all on function public.teacher_has_password(p_teacher uuid) from public, anon, authenticated, service_role;
grant execute on function public.teacher_has_password(p_teacher uuid) to anon;
grant execute on function public.teacher_has_password(p_teacher uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.teacher_login(p_teacher uuid, p_password text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
revoke all on function public.teacher_login(p_teacher uuid, p_password text) from public, anon, authenticated, service_role;
grant execute on function public.teacher_login(p_teacher uuid, p_password text) to anon;
grant execute on function public.teacher_login(p_teacher uuid, p_password text) to authenticated;

CREATE OR REPLACE FUNCTION public.teacher_logout(p_token text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  delete from private.teacher_sessions where token = p_token
$function$
;
revoke all on function public.teacher_logout(p_token text) from public, anon, authenticated, service_role;
grant execute on function public.teacher_logout(p_token text) to anon;
grant execute on function public.teacher_logout(p_token text) to authenticated;

CREATE OR REPLACE FUNCTION public.teacher_new_session(p_teacher uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v text := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
begin
  insert into private.teacher_sessions (token, teacher_id) values (v, p_teacher);
  return v;
end;
$function$
;
revoke all on function public.teacher_new_session(p_teacher uuid) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.teacher_set_password(p_teacher uuid, p_password text, p_initial text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
revoke all on function public.teacher_set_password(p_teacher uuid, p_password text, p_initial text) from public, anon, authenticated, service_role;
grant execute on function public.teacher_set_password(p_teacher uuid, p_password text, p_initial text) to anon;
grant execute on function public.teacher_set_password(p_teacher uuid, p_password text, p_initial text) to authenticated;

CREATE OR REPLACE FUNCTION public.teachers_guard_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if old.active then
    raise exception '在籍中の講師は削除できません。先に「退職」にしてください' using errcode = 'P0001';
  end if;
  return old;
end;
$function$
;
revoke all on function public.teachers_guard_delete() from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.week_is_open(p_week date)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select extract(isodow from p_week) = 1
     and public.jst_now() < (p_week - s.deadline_days)::timestamp
     and p_week <= public.jst_now()::date + s.max_days_ahead
  from public.app_settings s
  where s.id = 1
$function$
;
revoke all on function public.week_is_open(p_week date) from public, anon, authenticated, service_role;
grant execute on function public.week_is_open(p_week date) to anon;
grant execute on function public.week_is_open(p_week date) to authenticated;
grant execute on function public.week_is_open(p_week date) to public;
-- ========== トリガー ==========
CREATE TRIGGER app_settings_closed AFTER UPDATE OF closed_days ON public.app_settings FOR EACH ROW WHEN ((old.closed_days IS DISTINCT FROM new.closed_days)) EXECUTE FUNCTION private.closed_days_changed();
CREATE TRIGGER assignments_closed BEFORE INSERT OR UPDATE ON public.assignments FOR EACH ROW EXECUTE FUNCTION private.skip_closed_day();
CREATE TRIGGER availability_closed BEFORE INSERT OR UPDATE ON public.availability FOR EACH ROW EXECUTE FUNCTION private.skip_closed_day();
CREATE TRIGGER feedback_done_at BEFORE INSERT OR UPDATE ON public.feedback FOR EACH ROW EXECUTE FUNCTION feedback_set_done_at();
CREATE TRIGGER fixed_absences_closed BEFORE INSERT ON public.fixed_absences FOR EACH ROW EXECUTE FUNCTION private.skip_closed_day();
CREATE TRIGGER recruits_closed BEFORE INSERT ON public.recruits FOR EACH ROW EXECUTE FUNCTION private.skip_closed_day();
CREATE TRIGGER recruits_line_urgent AFTER INSERT ON public.recruits FOR EACH ROW EXECUTE FUNCTION private.line_urgent_recruit();
CREATE TRIGGER teachers_guard_delete BEFORE DELETE ON public.teachers FOR EACH ROW EXECUTE FUNCTION teachers_guard_delete();

-- ========== 行ごとの読み書き制限（RLS） ==========
alter table public.feedback enable row level security;
alter table private.user_roles enable row level security;
alter table public.availability enable row level security;
alter table public.students enable row level security;
alter table public.published_weeks enable row level security;
alter table public.teachers enable row level security;
alter table public.submissions enable row level security;
alter table public.chat_messages enable row level security;
alter table public.app_settings enable row level security;
alter table public.assignments enable row level security;
alter table private.teacher_secrets enable row level security;
alter table private.teacher_sessions enable row level security;
alter table public.student_fixed enable row level security;
alter table public.recruit_applies enable row level security;
alter table public.recruits enable row level security;
alter table public.teacher_fixed_applied enable row level security;
alter table public.lesson_fixed enable row level security;
alter table public.lesson_fixed_applied enable row level security;
alter table public.fixed_absences enable row level security;
alter table public.attendance enable row level security;
alter table public.teacher_fixed enable row level security;
alter table public.teacher_skills enable row level security;
alter table public.line_links enable row level security;
alter table public.line_link_codes enable row level security;
alter table public.line_sent enable row level security;
alter table public.line_config enable row level security;
alter table private.app_config enable row level security;
alter table private.initial_attempts enable row level security;
alter table public.line_admin_links enable row level security;
alter table public.line_admin_codes enable row level security;
alter table public.line_outbox enable row level security;
alter table private.group_reads enable row level security;
alter table public.makeups enable row level security;
alter table public.group_messages enable row level security;
create policy feedback_read on public.feedback for select to anon, authenticated using (((is_admin() OR (is_staff() AND is_public)) AND (NOT ((status = 'done'::text) AND (done_at < (now() - '14 days'::interval))))));
create policy feedback_insert on public.feedback for insert to anon, authenticated with check (is_staff());
create policy feedback_admin_delete on public.feedback for delete to authenticated using (is_admin());
create policy feedback_admin_update on public.feedback for update to authenticated using (is_admin()) with check (is_admin());
create policy availability_read on public.availability for select to anon, authenticated using (is_staff());
create policy availability_admin on public.availability for all to authenticated using (is_admin()) with check (is_admin());
create policy students_admin on public.students for all to authenticated using (is_admin()) with check (is_admin());
create policy published_read on public.published_weeks for select to anon, authenticated using (is_staff());
create policy published_admin on public.published_weeks for all to authenticated using (is_admin()) with check (is_admin());
create policy teachers_read on public.teachers for select to anon, authenticated using (is_staff());
create policy teachers_admin on public.teachers for all to authenticated using (is_admin()) with check (is_admin());
create policy submissions_read on public.submissions for select to anon, authenticated using (is_staff());
create policy submissions_admin on public.submissions for all to authenticated using (is_admin()) with check (is_admin());
create policy settings_read on public.app_settings for select to anon, authenticated using (is_staff());
create policy settings_admin on public.app_settings for update to authenticated using (is_admin()) with check (is_admin());
create policy assignments_read on public.assignments for select to anon, authenticated using ((is_admin() OR (is_staff() AND (EXISTS ( SELECT 1
   FROM published_weeks pw
  WHERE (pw.week_start = (assignments.slot_date - ((EXTRACT(isodow FROM assignments.slot_date))::integer - 1))))))));
create policy assignments_admin on public.assignments for all to authenticated using (is_admin()) with check (is_admin());
create policy student_fixed_admin on public.student_fixed for select to authenticated using (is_admin());
create policy makeups_admin on public.makeups for all to authenticated using ((is_admin() AND (NOT (done AND (done_at < (now() - '7 days'::interval)))))) with check (is_admin());

-- ========== 表の権限 ==========
revoke all on table private.app_config from anon, authenticated, service_role;
revoke all on table private.group_reads from anon, authenticated, service_role;
revoke all on table private.initial_attempts from anon, authenticated, service_role;
revoke all on table private.teacher_secrets from anon, authenticated, service_role;
revoke all on table private.teacher_sessions from anon, authenticated, service_role;
revoke all on table private.user_roles from anon, authenticated, service_role;
grant maintain, references, trigger, truncate on table public.app_settings to service_role;
grant select on table public.app_settings to anon;
grant select, update on table public.app_settings to authenticated;
revoke all on table public.app_settings from anon, authenticated, service_role;
grant delete, insert, select, update on table public.assignments to authenticated;
grant maintain, references, trigger, truncate on table public.assignments to service_role;
grant select on table public.assignments to anon;
revoke all on table public.assignments from anon, authenticated, service_role;
grant maintain, references, trigger, truncate on table public.attendance to service_role;
revoke all on table public.attendance from anon, authenticated, service_role;
grant delete, insert, select, update on table public.availability to authenticated;
grant maintain, references, trigger, truncate on table public.availability to service_role;
grant select on table public.availability to anon;
revoke all on table public.availability from anon, authenticated, service_role;
grant maintain, references, trigger, truncate on table public.chat_messages to service_role;
revoke all on table public.chat_messages from anon, authenticated, service_role;
grant delete, select on table public.feedback to authenticated;
grant maintain, references, trigger, truncate on table public.feedback to service_role;
grant select on table public.feedback to anon;
revoke all on table public.feedback from anon, authenticated, service_role;
grant maintain, references, trigger, truncate on table public.fixed_absences to service_role;
revoke all on table public.fixed_absences from anon, authenticated, service_role;
grant maintain, references, trigger, truncate on table public.group_messages to service_role;
revoke all on table public.group_messages from anon, authenticated, service_role;
grant maintain, references, trigger, truncate on table public.lesson_fixed to service_role;
revoke all on table public.lesson_fixed from anon, authenticated, service_role;
grant maintain, references, trigger, truncate on table public.lesson_fixed_applied to service_role;
revoke all on table public.lesson_fixed_applied from anon, authenticated, service_role;
grant maintain, references, trigger, truncate on table public.line_admin_codes to service_role;
revoke all on table public.line_admin_codes from anon, authenticated, service_role;
grant maintain, references, trigger, truncate on table public.line_admin_links to service_role;
revoke all on table public.line_admin_links from anon, authenticated, service_role;
grant maintain, references, trigger, truncate on table public.line_config to service_role;
revoke all on table public.line_config from anon, authenticated, service_role;
grant maintain, references, trigger, truncate on table public.line_link_codes to service_role;
revoke all on table public.line_link_codes from anon, authenticated, service_role;
grant maintain, references, trigger, truncate on table public.line_links to service_role;
revoke all on table public.line_links from anon, authenticated, service_role;
grant maintain, references, trigger, truncate on table public.line_outbox to service_role;
revoke all on table public.line_outbox from anon, authenticated, service_role;
grant maintain, references, trigger, truncate on table public.line_sent to service_role;
revoke all on table public.line_sent from anon, authenticated, service_role;
grant delete, insert, select, update on table public.makeups to authenticated;
grant maintain, references, trigger, truncate on table public.makeups to service_role;
revoke all on table public.makeups from anon, authenticated, service_role;
grant delete, insert, select, update on table public.published_weeks to authenticated;
grant maintain, references, trigger, truncate on table public.published_weeks to service_role;
grant select on table public.published_weeks to anon;
revoke all on table public.published_weeks from anon, authenticated, service_role;
grant maintain, references, trigger, truncate on table public.recruit_applies to service_role;
revoke all on table public.recruit_applies from anon, authenticated, service_role;
grant maintain, references, trigger, truncate on table public.recruits to service_role;
revoke all on table public.recruits from anon, authenticated, service_role;
grant maintain, references, trigger, truncate on table public.student_fixed to service_role;
grant select on table public.student_fixed to authenticated;
revoke all on table public.student_fixed from anon, authenticated, service_role;
grant delete, insert, select, update on table public.students to authenticated;
grant maintain, references, trigger, truncate on table public.students to service_role;
revoke all on table public.students from anon, authenticated, service_role;
grant delete, insert, select, update on table public.submissions to authenticated;
grant maintain, references, trigger, truncate on table public.submissions to service_role;
grant select on table public.submissions to anon;
revoke all on table public.submissions from anon, authenticated, service_role;
grant maintain, references, trigger, truncate on table public.teacher_fixed to service_role;
revoke all on table public.teacher_fixed from anon, authenticated, service_role;
grant maintain, references, trigger, truncate on table public.teacher_fixed_applied to service_role;
revoke all on table public.teacher_fixed_applied from anon, authenticated, service_role;
grant maintain, references, trigger, truncate on table public.teacher_skills to service_role;
revoke all on table public.teacher_skills from anon, authenticated, service_role;
grant delete, insert, select, update on table public.teachers to authenticated;
grant maintain, references, trigger, truncate on table public.teachers to service_role;
grant select on table public.teachers to anon;
revoke all on table public.teachers from anon, authenticated, service_role;

-- ========== 毎日の自動処理（pg_cron） ==========
select cron.schedule('juku-shift-fixed', '0 17 * * *', 'select private.apply_lesson_fixed(null); select private.apply_teacher_fixed(null)');
select cron.schedule('juku-shift-health', '30 23 * * *', 'select private.cron_health_notify()');
select cron.schedule('juku-shift-line', '0 9 * * *', '
  select net.http_post(
    url := ''https://qldfuwijzkuuxrrokzay.supabase.co/functions/v1/line'',
    headers := jsonb_build_object(''Content-Type'', ''application/json'',
      ''x-cron-secret'', (select value from public.line_config where key = ''cron_secret'')),
    body := ''{}''::jsonb
  )
');
select cron.schedule('juku-shift-line-urgent', '0 10 * * *', 'select private.line_urgent_evening()');
select cron.schedule('juku-shift-purge', '0 18 * * *', 'select public.purge_old()');

-- ========== 最初の1行 ==========
insert into public.app_settings (id) values (1) on conflict (id) do nothing;
