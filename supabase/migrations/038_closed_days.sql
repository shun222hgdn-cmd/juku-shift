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
