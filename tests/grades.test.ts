import { describe, expect, it } from 'vitest'
import { formatStudents, gradeLabel, levelOf, nextGrade } from '../src/lib/grades'

describe('grades', () => {
  it('学年の表示', () => {
    expect(gradeLabel(1)).toBe('小1')
    expect(gradeLabel(6)).toBe('小6')
    expect(gradeLabel(7)).toBe('中1')
    expect(gradeLabel(9)).toBe('中3')
    expect(gradeLabel(10)).toBe('高1')
    expect(gradeLabel(12)).toBe('高3')
  })

  it('小学生・中学生・高校生の区分', () => {
    expect(levelOf(6).id).toBe('elem')
    expect(levelOf(7).id).toBe('jh')
    expect(levelOf(10).id).toBe('hs')
  })

  it('進級：小6→中1、中3→高1、高3→卒業', () => {
    expect(nextGrade(6)).toBe(7)
    expect(nextGrade(9)).toBe(10)
    expect(nextGrade(12)).toBeNull()
  })

  it('シフト表の生徒の文字列は学年の低い順', () => {
    expect(
      formatStudents([
        { name: '佐藤', grade: 10 },
        { name: '山田', grade: 8 },
      ]),
    ).toBe('山田(中2)・佐藤(高1)')
    expect(formatStudents([])).toBe('')
  })
})
