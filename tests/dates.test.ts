import { describe, expect, it } from 'vitest'
import {
  addDays,
  diffDays,
  fmtMin,
  monthEnd,
  monthStart,
  shiftMonth,
  deadlineLabel,
  deadlineOf,
  isWeekOpen,
  listInputWeeks,
  todayJST,
  weekStartOf,
  DEFAULT_SETTINGS,
} from '../src/lib/dates'

const S = DEFAULT_SETTINGS // 締切14日前・50日先まで
const at = (iso: string) => new Date(iso)

describe('日付（日本時間）', () => {
  it('UTCでは前日でも、日本時間の日付を返す', () => {
    expect(todayJST(at('2026-12-06T16:00:00Z'))).toBe('2026-12-07') // JST 12/7 01:00
  })
  it('週の開始は月曜。日曜は前の週に属する', () => {
    expect(weekStartOf('2026-12-09')).toBe('2026-12-07') // 水
    expect(weekStartOf('2026-12-07')).toBe('2026-12-07') // 月
    expect(weekStartOf('2026-12-12')).toBe('2026-12-07') // 土
    expect(weekStartOf('2026-12-13')).toBe('2026-12-07') // 日
  })
  it('月またぎ・年またぎ', () => {
    expect(addDays('2026-12-28', 7)).toBe('2027-01-04')
    expect(weekStartOf('2027-01-01')).toBe('2026-12-28')
  })
})

describe('締切', () => {
  it('12/21週の締切は 12/7(月) 0:00 JST、表示は 12/6(日) 23:59', () => {
    expect(deadlineOf('2026-12-21', S).toISOString()).toBe('2026-12-06T15:00:00.000Z')
    expect(deadlineLabel('2026-12-21', S)).toBe('12/6(日) 23:59')
  })
  it('締切の1分前は提出でき、締切時刻ちょうどで締まる', () => {
    expect(isWeekOpen('2026-12-21', S, at('2026-12-06T14:59:00Z'))).toBe(true)
    expect(isWeekOpen('2026-12-21', S, at('2026-12-06T15:00:00Z'))).toBe(false)
  })
  it('50日より先の週はまだ入力できない', () => {
    const now = at('2026-12-05T03:00:00Z') // JST 12/5(土)
    expect(isWeekOpen('2027-01-18', S, now)).toBe(true) // 44日後
    expect(isWeekOpen('2027-01-25', S, now)).toBe(false) // 51日後
  })
  it('月曜以外は週として扱わない', () => {
    expect(isWeekOpen('2026-12-22', S, at('2026-12-01T00:00:00Z'))).toBe(false)
  })
})

describe('提出対象の週一覧', () => {
  it('2026/12/5(土)時点：来週は締切済み、その先が受付中', () => {
    const weeks = listInputWeeks(S, at('2026-12-05T03:00:00Z'))
    expect(weeks.map((w) => [w.weekStart, w.open])).toEqual([
      ['2026-12-07', false],
      ['2026-12-14', false],
      ['2026-12-21', true],
      ['2026-12-28', true],
      ['2027-01-04', true],
      ['2027-01-11', true],
      ['2027-01-18', true],
    ])
  })
})

describe('月', () => {
  it('月初・月末・月をずらす', () => {
    expect(monthStart('2026-12-13')).toBe('2026-12-01')
    expect(monthEnd('2026-02-01')).toBe('2026-02-28')
    expect(monthEnd('2028-02-01')).toBe('2028-02-29')
    expect(shiftMonth('2026-12-01', -5)).toBe('2026-07-01')
    expect(shiftMonth('2026-12-01', 1)).toBe('2027-01-01')
  })
})

describe('fmtMin', () => {
  it('分を「時間・分」で表す', () => {
    expect(fmtMin(0)).toBe('0分')
    expect(fmtMin(45)).toBe('45分')
    expect(fmtMin(60)).toBe('1時間')
    expect(fmtMin(75)).toBe('1時間15分')
  })
})

describe('diffDays', () => {
  it('後の日付 − 前の日付', () => {
    expect(diffDays('2026-12-18', '2026-12-13')).toBe(5)
    expect(diffDays('2026-12-13', '2026-12-13')).toBe(0)
    expect(diffDays('2027-01-02', '2026-12-30')).toBe(3)
  })
})
