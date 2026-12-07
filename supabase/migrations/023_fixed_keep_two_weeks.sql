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
