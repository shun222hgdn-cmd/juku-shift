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
