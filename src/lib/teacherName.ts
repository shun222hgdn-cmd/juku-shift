import type { Assignment } from '../api'

/** 授業の講師名。登録講師なら名前、手入力ならその名前、どちらもなければ null（講師未定） */
export function teacherName(a: Pick<Assignment, 'teacher_id' | 'teacher_name'>, names: Map<string, string>): string | null {
  if (a.teacher_id) return names.get(a.teacher_id) ?? '（削除済み）'
  return a.teacher_name?.trim() || null
}
