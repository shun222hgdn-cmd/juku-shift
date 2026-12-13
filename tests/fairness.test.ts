import { describe, expect, it } from 'vitest'
import { computeStats, isNeglected, rankCandidates, topShare } from '../src/lib/fairness'
import type { Assignment, Availability, Teacher } from '../src/api/types'

const t = (id: string): Teacher => ({ id, name: id, active: true, sort_order: 0 })
const av = (teacher_id: string, slot_date: string, period = 6): Availability => ({ teacher_id, slot_date, period })
const as = (teacher_id: string, slot_date: string, period = 6): Assignment => ({
  id: `${teacher_id}${slot_date}${period}`,
  teacher_id,
  slot_date,
  period,
  students: '',
  note: '',
  updated_at: '',
})

describe('公平性', () => {
  const teachers = [t('A'), t('B'), t('C')]
  const avail = [...['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'].flatMap((d) => [av('A', d), av('B', d), av('C', d)])]
  const assigns = [as('A', '2026-12-01'), as('A', '2026-12-02'), as('A', '2026-12-03'), as('B', '2026-12-01')]
  const stats = computeStats(teachers, avail, assigns)

  it('〇と割当を数える', () => {
    expect(stats.get('A')).toMatchObject({ available: 4, assigned: 3, lastAssigned: '2026-12-03' })
    expect(stats.get('C')).toMatchObject({ available: 4, assigned: 0, rate: 0, lastAssigned: null })
  })
  it('割当が少ない人ほど上に並ぶ', () => {
    expect(rankCandidates(['A', 'B', 'C'], stats)).toEqual(['C', 'B', 'A'])
  })
  it('〇を出しているのに0コマの人は要注意', () => {
    expect(isNeglected(stats.get('C')!, '2026-12-05')).toBe(true)
    expect(isNeglected(stats.get('A')!, '2026-12-05')).toBe(false)
  })
  it('上位n人の占有率', () => {
    expect(topShare([...stats.values()], 1)).toBe(0.75)
  })
})
