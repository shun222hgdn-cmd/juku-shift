import { fmtMin } from '../teacher/TeacherAttendance'
import { Fragment, useState } from 'react'
import { api, type Teacher } from '../api'
import { ErrorBox, Loading, useLoad, useToast } from '../components/ui'
import { addDays, dayOfWeek, todayJST, type ISODate } from '../lib/dates'

const monthStart = (d: ISODate) => `${d.slice(0, 7)}-01`
function monthEnd(start: ISODate): ISODate {
  const [y, m] = start.split('-').map(Number)
  return `${start.slice(0, 7)}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`
}
function shiftMonth(start: ISODate, n: number): ISODate {
  const [y, m] = start.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 + n, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`
}

/** 運営：講師が記録したコマ数の月ごとの一覧（記録がない日は0コマ） */
export function AttendanceAdmin({ teachers }: { teachers: Teacher[] }) {
  const toast = useToast()
  const today = todayJST()
  const [month, setMonth] = useState(monthStart(addDays(today, -1)))
  const [open, setOpen] = useState<string | null>(null)
  const end = monthEnd(month)
  const { data, error, reload } = useLoad(() => api.attendanceAdmin(month, end), [month])

  if (error) return <ErrorBox message={error} onRetry={reload} />
  const [y, m] = month.split('-').map(Number)
  const head = (
    <div className="sec-head">
      <div className="row">
        <button className="btn small" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="前の月">
          ◀
        </button>
        <h2>
          {y}年{m}月の勤怠
        </h2>
        <button className="btn small" onClick={() => setMonth(shiftMonth(month, 1))} disabled={month >= monthStart(today)} aria-label="次の月">
          ▶
        </button>
      </div>
      {data && (
        <button className="btn small" onClick={copy}>
          CSVをコピー
        </button>
      )}
    </div>
  )
  if (!data)
    return (
      <section className="card">
        {head}
        <Loading />
      </section>
    )

  const rec = new Map<string, { d: ISODate; koma: number; jimu: number }[]>()
  for (const r of data.records) if (r.koma > 0 || (r.jimu ?? 0) > 0) (rec.get(r.teacher_id!) ?? rec.set(r.teacher_id!, []).get(r.teacher_id!)!).push({ d: r.date, koma: r.koma, jimu: r.jimu ?? 0 })

  const rows = teachers
    .filter((t) => t.active || rec.has(t.id))
    .map((t) => {
      const days = (rec.get(t.id) ?? []).sort((a, b) => a.d.localeCompare(b.d))
      return { t, days, koma: days.reduce((a, x) => a + x.koma, 0), jimu: days.reduce((a, x) => a + x.jimu, 0) }
    })

  function copy() {
    const lines = [['講師', '出勤日数', 'コマ合計', '事務（分）'].join(',')]
    for (const x of rows) lines.push([x.t.name, x.days.length, x.koma, x.jimu].join(','))
    lines.push('', ['講師', '日付', 'コマ', '事務（分）'].join(','))
    for (const x of rows) for (const d of x.days) lines.push([x.t.name, d.d, d.koma, d.jimu].join(','))
    navigator.clipboard.writeText(lines.join('\n')).then(
      () => toast('CSVをコピーしました'),
      () => toast('コピーできませんでした', true),
    )
  }

  return (
    <section className="card">
      {head}
      <table className="list att-admin">
        <thead>
          <tr>
            <th>講師</th>
            <th className="num">出勤日</th>
            <th className="num">コマ</th>
            <th className="num">事務</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((x) => (
            <Fragment key={x.t.id}>
              <tr className={`att-row${x.koma === 0 && x.jimu === 0 ? ' dim' : ''}`} onClick={() => setOpen(open === x.t.id ? null : x.t.id)}>
                <td>
                  <button type="button" className={`att-name${open === x.t.id ? ' on' : ''}`} aria-expanded={open === x.t.id}>
                    {x.t.name}
                  </button>
                </td>
                <td className="num">{x.days.length}</td>
                <td className="num">
                  <b>{x.koma}</b>
                </td>
                <td className="num">{x.jimu ? fmtMin(x.jimu) : '—'}</td>
              </tr>
              {open === x.t.id && (
                <tr className="att-detail">
                  <td colSpan={4}>
                    <MonthCalendar month={month} end={end} today={today} koma={new Map(x.days.map((d) => [d.d, d.koma]))} />
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td>合計</td>
            <td className="num">{rows.reduce((a, x) => a + x.days.length, 0)}</td>
            <td className="num">
              <b>{rows.reduce((a, x) => a + x.koma, 0)}</b>
            </td>
            <td className="num">{fmtMin(rows.reduce((a, x) => a + x.jimu, 0))}</td>
          </tr>
        </tfoot>
      </table>
    </section>
  )
}

/** 1か月のカレンダー（日〜土）。記録のある日にコマ数 */
function MonthCalendar({ month, end, today, koma }: { month: ISODate; end: ISODate; today: ISODate; koma: Map<ISODate, number> }) {
  const cells: (ISODate | null)[] = Array(dayOfWeek(month)).fill(null)
  for (let d = month; d <= end; d = addDays(d, 1)) cells.push(d)
  while (cells.length % 7) cells.push(null)
  return (
    <table className="att-month">
      <thead>
        <tr>
          {['日', '月', '火', '水', '木', '金', '土'].map((w, i) => (
            <th key={w} className={`d${i}`}>
              {w}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {Array.from({ length: cells.length / 7 }, (_, r) => (
          <tr key={r}>
            {cells.slice(r * 7, r * 7 + 7).map((d, i) => {
              if (!d) return <td key={i} className="blank" />
              const k = koma.get(d)
              return (
                <td key={d} className={[`d${i}`, k ? 'has' : '', d === today ? 'today' : '', d > today ? 'future' : ''].filter(Boolean).join(' ')}>
                  <span className="dn">{Number(d.slice(8))}</span>
                  <span className="kv">{k ? <>{k}<small>コマ</small></> : ''}</span>
                </td>
              )
            })}
          </tr>
        ))}
      </tbody>
    </table>
  )
}
