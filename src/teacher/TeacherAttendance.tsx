import { useEffect, useRef, useState } from 'react'
import { api, type TeacherAuth } from '../api'
import { ErrorBox, Loading, errorMessage, useToast } from '../components/ui'
import { addDays, dayOfWeek, todayJST, type ISODate } from '../lib/dates'
import './TeacherAttendance.css'

const MAX_KOMA = 6
const DOW = ['日', '月', '火', '水', '木', '金', '土']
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

export function TeacherAttendance({ auth }: { auth: TeacherAuth }) {
  const toast = useToast()
  const today = todayJST()
  const oldest = addDays(today, -62)
  const [month, setMonth] = useState(monthStart(today))
  const [records, setRecords] = useState<Map<ISODate, number> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<ISODate | null>(null)
  const [draft, setDraft] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [reload, setReload] = useState(0)
  const busy = useRef(false)
  const todayRef = useRef<HTMLLIElement>(null)
  const end = monthEnd(month)

  useEffect(() => {
    let active = true
    setRecords(null)
    setError(null)
    setSaveError(null)
    setEditing(null)
    api.myAttendance(auth, month, end < today ? end : today).then((data) => {
      if (!active) return
      const next = new Map(data.records.map((r) => [r.date, r.koma]))
      setRecords(next)
      if (month === monthStart(today)) {
        setEditing(today)
        setDraft(next.get(today) ?? null)
      }
    }).catch((e) => { if (active) setError(errorMessage(e)) })
    return () => { active = false }
  }, [month, auth.teacherId, auth.token, end, today, reload])

  function open(date: ISODate) {
    if (busy.current) return
    setEditing(editing === date ? null : date)
    setDraft(records?.get(date) ?? null)
    setSaveError(null)
  }

  async function save(date: ISODate) {
    if (busy.current || date > today || date < oldest) return
    busy.current = true
    setSaving(true)
    setSaveError(null)
    try {
      await api.setAttendance(auth, date, draft)
      setRecords((prev) => {
        const next = new Map(prev)
        if (draft === null) next.delete(date)
        else next.set(date, draft)
        return next
      })
      setEditing(null)
      toast(draft === null ? '未記録に戻しました' : `${Number(date.slice(5, 7))}/${Number(date.slice(8))}・${draft}コマを保存しました`)
    } catch (e) {
      setSaveError(`保存できませんでした。${errorMessage(e)}`)
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  const loaded = records !== null
  useEffect(() => {
    if (loaded && month === monthStart(today)) todayRef.current?.scrollIntoView({ block: 'center' })
  }, [loaded, month, today])

  if (error) return <ErrorBox message={error} onRetry={() => setReload((v) => v + 1)} />
  if (!records) return <Loading />
  const days: ISODate[] = []
  for (let d = month; d <= (end < today ? end : today); d = addDays(d, 1)) days.push(d)
  let total = 0
  let workDays = 0
  for (const [d, k] of records) {
    if (d < month || d > end) continue
    total += k
    if (k > 0) workDays++
  }
  const [year, monthNumber] = month.split('-').map(Number)

  return (
    <section className="card tap-att" aria-label="勤怠の記録">
      <div className="tap-att-title"><h2>勤怠</h2><span>働いたコマ数を記録</span></div>
      <div className="tap-att-month">
        <button type="button" onClick={() => setMonth(shiftMonth(month, -1))} disabled={saving || shiftMonth(month, -1) < monthStart(oldest)} aria-label="前の月">‹</button>
        <h3>{year}年{monthNumber}月</h3>
        <button type="button" onClick={() => setMonth(shiftMonth(month, 1))} disabled={saving || month >= monthStart(today)} aria-label="次の月">›</button>
      </div>
      <div className="tap-att-total"><span>この月の合計</span><span><b>{total}</b> コマ<span className="tap-att-workdays"> / {workDays}日勤務</span></span></div>
      <p className="tap-att-hint">日付を選び、＋−で合わせて保存。</p>
      <ul className="tap-att-days">
        {days.map((date) => {
          const value = records.get(date)
          const isOpen = editing === date
          const canEdit = date >= oldest
          const label = `${monthNumber}/${Number(date.slice(8))}（${DOW[dayOfWeek(date)]}）`
          return (
            <li key={date} ref={date === today ? todayRef : undefined} className={isOpen ? 'is-open' : ''}>
              <button type="button" className="tap-att-day" onClick={() => open(date)} disabled={saving || !canEdit} aria-expanded={isOpen} aria-controls={isOpen ? 'attendance-picker' : undefined} aria-label={`${label} ${value === undefined ? '未記録' : `${value}コマ・記録済み`}${canEdit ? '' : '・変更期限外'}`}>
                <span className="tap-att-date">{Number(date.slice(8))}<small>（{DOW[dayOfWeek(date)]}）</small>{date === today && <em>今日</em>}</span>
                <span className={`tap-att-value ${value === undefined ? '' : 'recorded'}`}>{value === undefined ? '未記録' : `${value}コマ`}<span aria-hidden="true">{canEdit ? (isOpen ? '−' : '＋') : '—'}</span></span>
              </button>
              {isOpen && <div id="attendance-picker" className="tap-att-picker" aria-busy={saving}>
                <fieldset disabled={saving}>
                  <legend>{label}のコマ数</legend>
                  <div className="tap-att-stepper">
                    <button type="button" aria-label="1コマ減らす" disabled={draft === null || draft <= 0} onClick={() => setDraft(Math.max(0, (draft ?? 0) - 1))}>−</button>
                    <output aria-live="polite" className={draft === null ? 'empty' : ''}>{draft === null ? '—' : draft}<small>コマ</small></output>
                    <button type="button" aria-label="1コマ増やす" disabled={draft !== null && draft >= MAX_KOMA} onClick={() => setDraft(draft === null ? 1 : Math.min(MAX_KOMA, draft + 1))}>＋</button>
                  </div>
                  {value !== undefined && <button type="button" className="tap-att-clear" aria-pressed={draft === null} onClick={() => setDraft(null)}>未記録に戻す{draft === null ? ' ✓' : ''}</button>}
                </fieldset>
                {saveError && <p className="error" role="alert">{saveError}</p>}
                <div className="tap-att-actions">
                  <button type="button" className="btn" disabled={saving} onClick={() => setEditing(null)}>閉じる</button>
                  <button type="button" className="btn primary" disabled={saving || draft === (value ?? null)} onClick={() => save(date)}>{saving ? '保存中…' : draft === null ? (value === undefined ? '＋で入力' : '未記録に戻す') : `${draft}コマを保存`}</button>
                </div>
              </div>}
            </li>
          )
        })}
      </ul>
      <p className="tap-att-hint">過去62日前まで変更できます。未来の日付は表示されません。</p>
    </section>
  )
}
