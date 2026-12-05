import { describe, expect, it } from 'vitest'
import { formatStudents } from '../src/lib/grades'
import { parseStudents } from '../src/components/SeatChart'

describe('科目つきの生徒表示', () => {
  it('科目があれば学年のあとに「/科目」を付ける', () => {
    const list = [
      { id: 'a', name: '佐藤', grade: 10 },
      { id: 'b', name: '山田', grade: 8 },
    ]
    expect(formatStudents(list, { b: '数学' })).toBe('山田(中2/数学)・佐藤(高1)')
  })

  it('座席表用に 名前・学年・科目 に分けられる', () => {
    expect(parseStudents('山田 太郎(中2/数学)・佐藤(高1)')).toEqual([
      { name: '山田 太郎', grade: '中2', subject: '数学' },
      { name: '佐藤', grade: '高1', subject: '' },
    ])
    expect(parseStudents('')).toEqual([])
  })
})
