-- 045: 今日のコマ数だけを記録する専用リンク（パスワードなし）
--   ・リンクに入っている合言葉（128bitの乱数）を知っている人だけが使える。運営が作り直すと、前のリンクは使えなくなる
--   ・できるのは「在籍中の講師の名前を見る」「今日のコマ数を記録・取り消す」だけ。ほかの日・事務の時間・時給には触れない
--   ・誰が何コマかは返さない（記録ずみかどうかだけ）

create or replace function private.koma_check(p_key text) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_key is null or not exists (select 1 from private.app_config where key = 'koma_key' and value = p_key) then
    raise exception 'このリンクは使えません。運営に新しいリンクを聞いてください' using errcode = '42501';
  end if;
end;
$$;
revoke execute on function private.koma_check(text) from public, anon, authenticated;

create or replace function public.koma_open(p_key text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_today date := (now() at time zone 'Asia/Tokyo')::date;
begin
  perform private.koma_check(p_key);
  return jsonb_build_object('today', v_today, 'teachers', coalesce((
    select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'done', coalesce(a.koma > 0, false)) order by t.sort_order, t.name)
    from public.teachers t left join public.attendance a on a.teacher_id = t.id and a.work_date = v_today
    where t.active), '[]'::jsonb));
end;
$$;
revoke execute on function public.koma_open(text) from public;
grant execute on function public.koma_open(text) to anon, authenticated;

-- p_koma が null なら今日の記録を取り消す。事務の時間はどちらでも残す
create or replace function public.koma_record(p_key text, p_teacher uuid, p_date date, p_koma integer) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.koma_check(p_key);
  if p_date is distinct from (now() at time zone 'Asia/Tokyo')::date then
    raise exception '日付が変わりました。もう一度選んでください' using errcode = '22023';
  end if;
  if not exists (select 1 from public.teachers where id = p_teacher and active) then
    raise exception 'この講師は見つかりません' using errcode = '22023';
  end if;
  if p_koma is null then
    delete from public.attendance where teacher_id = p_teacher and work_date = p_date and jimu_min = 0;
    update public.attendance set koma = 0, updated_at = now() where teacher_id = p_teacher and work_date = p_date;
    return;
  end if;
  if p_koma not between 1 and 12 then
    raise exception 'コマ数は1〜12で入れてください' using errcode = '22023';
  end if;
  insert into public.attendance (teacher_id, work_date, koma, updated_at) values (p_teacher, p_date, p_koma, now())
  on conflict (teacher_id, work_date) do update set koma = excluded.koma, updated_at = now();
end;
$$;
revoke execute on function public.koma_record(text, uuid, date, integer) from public;
grant execute on function public.koma_record(text, uuid, date, integer) to anon, authenticated;

-- 運営：リンクの合言葉。なければ作る。p_reset で作り直す
create or replace function public.admin_koma_key(p_reset boolean default false) returns text
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception '権限がありません' using errcode = '42501'; end if;
  if p_reset then delete from private.app_config where key = 'koma_key'; end if;
  insert into private.app_config (key, value) values ('koma_key', encode(extensions.gen_random_bytes(16), 'hex'))
  on conflict (key) do nothing;
  return (select value from private.app_config where key = 'koma_key');
end;
$$;
revoke execute on function public.admin_koma_key(boolean) from public, anon;
grant execute on function public.admin_koma_key(boolean) to authenticated;
