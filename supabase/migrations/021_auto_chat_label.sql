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
