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
