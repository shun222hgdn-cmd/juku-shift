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
