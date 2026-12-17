import { forwardRef } from 'react'
import type { Assignment, Teacher } from '../api/types'
import { PERIODS, type ISODate } from '../lib/dates'

/*
 * 座席表（1日＝A4横1枚）。教室で使っている紙の座席表をできるだけ忠実に再現する。
 *   左：時限と時刻 ／ 右：講師・座番・生徒1〜4 の表（生徒欄は 名前｜学年｜科目｜（空＝手書き用））
 *   座番はコマごとに運営が決めた座席（1〜12）。科目が未定なら空欄のまま（手で書き込める）。
 * PDF は html2canvas で画像化するので、寸法は A4横 を 96dpi にした 1123×794px で組む。
 */

const PAGE_W = 1123
const PAGE_H = 794

const TOP = 85 // 最初の表の上端
const BOTTOM = 44 // ページ番号の分
const ROW = 14.5 // 1行の高さ
const GAP = 14 // 時限と時限のすき間
const LABEL_ROWS = 4 // 左の「1限／09:30／¦／10:55」が使う行数
const MAX_STUDENTS = 4

const WEEKDAY = ['日', '月', '火', '水', '木', '金', '土']

/** 「山田太郎(中2/数学)・佐藤花子(高1)」→ [{name, grade, subject}] */
export function parseStudents(s: string): { name: string; grade: string; subject: string }[] {
  if (!s) return []
  return s
    .split('・')
    .map((part) => {
      const m = part.match(/^(.*)\(([^()]+)\)$/)
      if (!m) return { name: part, grade: '', subject: '' }
      const [grade, ...rest] = m[2].split('/')
      return { name: m[1], grade, subject: rest.join('/') }
    })
    .filter((x) => x.name)
}

/** 科目の欄は狭いので、長い科目名は文字を小さくして収める */
const subjectFont = (subject: string, fs: number) => Math.min(fs, 26 / Math.max(1, [...subject].length))

const pad = (t: string) => (t.length === 4 ? `0${t}` : t) // 9:30 → 09:30

function dateTitle(date: ISODate): string {
  const [y, m, d] = date.split('-').map(Number)
  const dow = WEEKDAY[new Date(Date.UTC(y, m - 1, d, 12)).getUTCDay()]
  return `${y}年${m}月${d}日（${dow}）`
}

/** ファイル名用「1205(土)」 */
export function dateFileLabel(date: ISODate): string {
  const [y, m, d] = date.split('-').map(Number)
  const dow = WEEKDAY[new Date(Date.UTC(y, m - 1, d, 12)).getUTCDay()]
  return `${String(m).padStart(2, '0')}${String(d).padStart(2, '0')}(${dow})`
}

interface Props {
  date: ISODate
  assignments: Assignment[]
  teachers: Teacher[]
  page: number
}

export const SeatChartPage = forwardRef<HTMLDivElement, Props>(function SeatChartPage({ date, assignments, teachers, page }, ref) {
  const order = new Map(teachers.map((t, i) => [t.id, i]))
  const byId = new Map(teachers.map((t) => [t.id, t]))

  const blocks = PERIODS.map((p) => ({
    p,
    rows: assignments
      .filter((a) => a.slot_date === date && a.period === p.no)
      // 座席の番号順。座席が未定の講師は後ろに、講師の並び順で
      .sort((a, b) => (a.seat ?? 99) - (b.seat ?? 99) || (order.get(a.teacher_id ?? '') ?? 999) - (order.get(b.teacher_id ?? '') ?? 999)),
  }))

  // 1ページに収まらないときは、行の高さと文字を同じ割合で縮める
  const natural = blocks.reduce((h, b) => h + Math.max(LABEL_ROWS, b.rows.length + 1) * ROW + GAP, 0)
  const f = Math.min(1, (PAGE_H - TOP - BOTTOM) / natural)
  const row = ROW * f
  const font = Math.max(6.5, 9.5 * f)

  return (
    <div className="seatpage" ref={ref} style={{ width: PAGE_W, height: PAGE_H, ['--row' as string]: `${row}px`, ['--fs' as string]: `${font}px` }}>
      <div className="sp-title">座席表　{dateTitle(date)}</div>
      <div className="sp-body" style={{ top: TOP }}>
        {blocks.map(({ p, rows }) => (
          <div key={p.no} className="sp-block" style={{ height: Math.max(LABEL_ROWS, rows.length + 1) * row, marginBottom: GAP * f }}>
            <div className="sp-label">
              <div>{p.no}限</div>
              <div>{pad(p.start)}</div>
              <div>¦</div>
              <div>{pad(p.end)}</div>
            </div>
            <table className="sp-table">
              <colgroup>
                <col style={{ width: 76 }} />
                <col style={{ width: 48 }} />
                <col style={{ width: 161.25 }} />
                <col style={{ width: 161.25 }} />
                <col style={{ width: 161.25 }} />
                <col style={{ width: 161.25 }} />
              </colgroup>
              <thead>
                <tr>
                  <th>講師</th>
                  <th>座番</th>
                  <th>生徒1</th>
                  <th>生徒2</th>
                  <th>生徒3</th>
                  <th>生徒4</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((a) => {
                  const t = a.teacher_id ? byId.get(a.teacher_id) : undefined
                  const sts = parseStudents(a.students).slice(0, MAX_STUDENTS)
                  // students の並びは「登録の生徒（student_ids の順）→ 手入力の生徒」
                  const ids = a.student_ids ?? []
                  const isKoshu = (i: number) => (i < ids.length ? (a.koshu ?? []).includes(ids[i]) : !!a.guests?.[i - ids.length]?.koshu)
                  return (
                    <tr key={a.id}>
                      <td className="sp-teacher">{t?.name ?? a.teacher_name ?? ''}</td>
                      <td className="sp-seat">{a.seat ?? ''}</td>
                      {Array.from({ length: MAX_STUDENTS }, (_, i) => {
                        const s = sts[i]
                        return (
                          <td key={i} className="sp-st">
                            {s && (
                              <div className="sp-st-in">
                                <span className="n">{s.name}</span>
                                <span className={`g${isKoshu(i) ? ' koshu' : ''}`}>{s.grade}</span>
                                <span className="x" style={s.subject.length > 2 ? { fontSize: subjectFont(s.subject, font) } : undefined}>
                                  {s.subject}
                                </span>
                                <span className="x" />
                              </div>
                            )}
                          </td>
                        )
                      })}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ))}
      </div>
      <div className="sp-page">{page}</div>
    </div>
  )
})
