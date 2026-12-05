-- 運営用アカウントを Authentication → Users で作ったあとに実行してください。
-- メールアドレスは実際に作ったものに書き換えてください（講師はログイン不要なのでアカウント不要）。
insert into private.user_roles (user_id, role)
select id, 'admin' from auth.users where email = '運営のメールアドレス'
on conflict (user_id) do update set role = excluded.role;

-- 確認
select u.email, r.role from private.user_roles r join auth.users u on u.id = r.user_id;
