-- 042: 使われていないものを消す（機能は変わらない）
--   ・student_fixed とその関数：「いつもの授業」は lesson_fixedに置き換え済み。本番は 0 件
--   ・line_linked_admin：画面からも LINE 送信からも呼ばれていない
--   ・attendance_set の 3 引数版：画面は事務作業の分数つき（4 引数）だけを呼ぶ
-- cascade は付けない（まだ何かが使っていれば止まる）

drop function public.apply_fixed(date);
drop function public.set_student_fixed(uuid, jsonb);
drop table public.student_fixed;
drop function public.line_linked_admin();
drop function public.attendance_set(text, date, integer);
