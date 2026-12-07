import { useEffect, useRef, useState } from 'react'
import { api, type TeacherAuth } from '../api'
import { ErrorBox, Loading, errorMessage, useToast } from '../components/ui'
import { addDays, dayOfWeek, todayJST, type ISODate } from '../lib/dates'

const DOW = ['日', '月', '火', '水', '木', '金', '土']
const monthStart = (d: ISODate) => `${d.slice(0, 7)}-01`
function monthEnd(start: ISODate): ISODate {
  const [y, m] = start.split('-').map(Number)
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return `${start.slice(0, 7)}-${String(last).padStart(2, '0')}`
}
function shiftMonth(start: ISODate, n: number): ISODate {
  const [y, m] = start.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 + n, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`
}

/** 講師：縦のカレンダー。日付を押して、その日に担当したコマ数を入れる */
export function TeacherAttendance({ auth }: { auth: TeacherAuth }) {
  const toast = useToast()
  const today = todayJST()
  const oldest = addDays(today, -62)
  const [month, setMonth] = useState(monthStart(today))
  const [records, setRecords] = useState<Map<ISODate, number> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<ISODate | null>(null)
  const [draft, setDraft] = useState('')
  const todayRef = useRef<HTMLLIElement>(null)

  const end = monthEnd(month)

  async function load() {
    try {
      const d = await api.myAttendance(auth, month, end < today ? end : today)
      setRecords(new Map(d.records.map((r) => [r.date, r.koma])))
      setError(null)
    } catch (e) {
      setError(errorMessage(e))
    }
  }
  useEffect(() => {
    setRecords(null)
    setEditing(null)
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month, auth.token])
  const loaded = records !== null
  useEffect(() => {
    if (loaded && month === monthStart(today)) todayRef.current?.scrollIntoView({ block: 'center' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, month])

  function open(d: ISODate) {
    setEditing(d)
    setDraft(records?.has(d) ? String(records.get(d)) : '')
  }

  async function commit(d: ISODate, text: string) {
    setEditing(null)
    const t = text.trim()
    const koma = t === '' ? null : Number(t)
    if (koma != null && (!Number.isInteger(koma) || koma < 0 || koma > 12)) {
      toast('コマ数は0〜12で入れてください', true)
      return
    }
    if ((records?.get(d) ?? null) === koma) return
    setRecords((prev) => {
      const next = new Map(prev)
      if (koma == null) next.delete(d)
      else next.set(d, koma)
      return next
    })
    try {
      await api.setAttendance(auth, d, koma)
    } catch (e) {
      toast(errorMessage(e), true)
      load()
    }
  }

  if (error && !records) return <ErrorBox message={error} onRetry={load} />
  if (!records) return <Loading />

  const days: ISODate[] = []
  for (let d = month; d <= end; d = addDays(d, 1)) days.push(d)
  let total = 0
  let workDays = 0
  for (const [d, k] of records) {
    if (d < month || d > end) continue
    total += k
    if (k > 0) workDays++
  }
  const [y, m] = month.split('-').map(Number)

  return (
    <section className="card att">
      <div className="att-head">
        <button className="btn small" onClick={() => setMonth(shiftMonth(month, -1))} disabled={shiftMonth(month, -1) < monthStart(oldest)} aria-label="前の月">
          ◀
        </button>
        <h2>
          {y}年{m}月
        </h2>
        <button className="btn small" onClick={() => setMonth(shiftMonth(month, 1))} disabled={month >= monthStart(today)} aria-label="次の月">
          ▶
        </button>
        <span className="grow" />
        <span className="att-sum">
          <b>{workDays}</b>日・<b>{total}</b>コマ
        </span>
      </div>

      <ul className="att-cal">
        {days.map((d) => {
          const dow = dayOfWeek(d)
          const can = d <= today && d >= oldest
          const v = records.get(d)
          const day = Number(d.slice(8))
          const cls = [`d${dow}`, d === today ? 'today' : '', can ? '' : 'off', v ? 'has' : ''].filter(Boolean).join(' ')
          return (
            <li key={d} ref={d === today ? todayRef : undefined} className={cls}>
              {editing === d ? (
                <div className="att-cell editing">
                  <span className="att-date">
                    <b>{day}</b>
                    <small>{DOW[dow]}</small>
                  </span>
                  <span className="att-val">
                    <input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={12}
                      autoFocus
                      value={draft}
                      placeholder="0"
                      aria-label={`${m}/${day}のコマ数`}
                      onChange={(e) => setDraft(e.target.value)}
                      onFocus={(e) => e.target.select()}
                      onBlur={() => commit(d, draft)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') e.currentTarget.blur()
                        if (e.key === 'Escape') setEditing(null)
                      }}
                    />
                    <small>コマ</small>
                  </span>
                </div>
              ) : (
                <button type="button" className="att-cell" disabled={!can} onClick={() => open(d)} aria-label={`${m}/${day}(${DOW[dow]}) ${v ?? 0}コマ`}>
                  <span className="att-date">
                    <b>{day}</b>
                    <small>{DOW[dow]}</small>
                  </span>
                  {d === today && <span className="att-today">今日</span>}
                  <span className="att-val">
                    {can &&
                      (v ? (
                        <>
                          {v}
                          <small>コマ</small>
                        </>
                      ) : (
                        <span className="zero">—</span>
                      ))}
                  </span>
                </button>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
