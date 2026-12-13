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
