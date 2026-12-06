// 「いつも同じ講師ばかり入る」を見える化・是正するための集計
import type { Assignment, Availability, Teacher } from '../api/types'
import { diffDays, type ISODate } from './dates'

export interface TeacherStat {
  teacher: Teacher
  /** 期間内に〇を付けたコマ数 */
  available: number
  /** 期間内に実際に割り当てられたコマ数 */
  assigned: number
  /** 割当 ÷ 〇（〇が0なら null） */
  rate: number | null
  lastAssigned: ISODate | null
}

export function computeStats(
  teachers: Teacher[],
  availability: Availability[],
  assignments: Assignment[],
): Map<string, TeacherStat> {
  const map = new Map<string, TeacherStat>()
  for (const t of teachers) map.set(t.id, { teacher: t, available: 0, assigned: 0, rate: null, lastAssigned: null })
  for (const a of availability) {
    const s = map.get(a.teacher_id)
    if (s) s.available++
  }
  for (const a of assignments) {
    if (!a.teacher_id) continue
    const s = map.get(a.teacher_id)
    if (!s) continue
    s.assigned++
    if (!s.lastAssigned || a.slot_date > s.lastAssigned) s.lastAssigned = a.slot_date
  }
  for (const s of map.values()) s.rate = s.available > 0 ? s.assigned / s.available : null
  return map
}

/**
 * 候補講師の「おすすめ順」。
 * 1) 期間内の割当が少ない人 2) 〇に対する充足率が低い人 3) 最後に入った日が古い人 を優先する。
 */
export function rankCandidates(ids: string[], stats: Map<string, TeacherStat>): string[] {
  const key = (id: string) => stats.get(id)
  return [...ids].sort((a, b) => {
    const A = key(a)
    const B = key(b)
    if (!A || !B) return 0
    if (A.assigned !== B.assigned) return A.assigned - B.assigned
    const ra = A.rate ?? 0
    const rb = B.rate ?? 0
    if (ra !== rb) return ra - rb
    return (A.lastAssigned ?? '').localeCompare(B.lastAssigned ?? '')
  })
}

/** 〇はたくさん出しているのに入れていない講師（離職リスクのサイン） */
export function isNeglected(s: TeacherStat, today: ISODate): boolean {
  if (s.available < 4) return false
  if (s.assigned === 0) return true
  return s.lastAssigned !== null && diffDays(today, s.lastAssigned) >= 14 && (s.rate ?? 0) < 0.15
}

/** 割当コマの多い上位 n 人が全体の何割を占めているか（偏りの指標） */
export function topShare(stats: TeacherStat[], n: number): number {
  const total = stats.reduce((sum, s) => sum + s.assigned, 0)
  if (total === 0) return 0
  const top = [...stats].sort((a, b) => b.assigned - a.assigned).slice(0, n)
  return top.reduce((sum, s) => sum + s.assigned, 0) / total
}
