-- 032: 振替リストから振替の日時を決める。決めた日が過ぎたら「済」にする
alter table public.makeups add column if not exists to_date date;
alter table public.makeups add column if not exists to_period smallint check (to_period between 1 and 8);
