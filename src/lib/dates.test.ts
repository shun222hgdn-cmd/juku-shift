import { describe, expect, it } from 'vitest'
import { diffDays, fmtMin } from './dates'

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
