import { useEffect, useRef, useState } from 'react'
import { api, type TeacherAuth } from '../api'
import { ErrorBox, Loading, errorMessage, useToast } from '../components/ui'
import { addDays, dayOfWeek, fmtMin, monthEnd, monthStart, shiftMonth, todayJST, type ISODate } from '../lib/dates'
import { WageCard } from './WageCard'
import './TeacherAttendance.css'

const MAX_KOMA = 6
const JIMU_STEP = 5
const MAX_JIMU = 720
type Rec = { koma: number; jimu: number }
const DOW = ['日', '月', '火', '水', '木', '金', '土']

export function TeacherAttendance({ auth }: { auth: TeacherAuth }) {
  const toast = useToast()
  const today = todayJST()
  const oldest = shiftMonth(monthStart(today), -5)
  const [month, setMonth] = useState(monthStart(today))
  const [records, setRecords] = useState<Map<ISODate, Rec> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<ISODate | null>(null)
  const [draft, setDraft] = useState<number | null>(null)
  const [jimu, setJimu] = useState(0)
  const [showJimu, setShowJimu] = useState(false)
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
    api
      .myAttendance(auth, month, end)
      .then((data) => {
        if (!active) return
        const next = new Map(data.records.map((r) => [r.date, { koma: r.koma, jimu: r.jimu ?? 0 }]))
        setRecords(next)
        if (month === monthStart(today)) {
          setEditing(today)
          setDraft(next.get(today)?.koma ?? null)
          setJimu(next.get(today)?.jimu ?? 0)
          setShowJimu((next.get(today)?.jimu ?? 0) > 0)
        }
      })
      .catch((e) => {
        if (active) setError(errorMessage(e))
      })
    return () => {
      active = false
    }
  }, [month, auth.teacherId, auth.token, end, today, reload])

  function open(date: ISODate) {
    if (busy.current) return
    setEditing(editing === date ? null : date)
    setDraft(records?.get(date)?.koma ?? null)
    setJimu(records?.get(date)?.jimu ?? 0)
    setShowJimu((records?.get(date)?.jimu ?? 0) > 0)
    setSaveError(null)
  }

  async function save(date: ISODate) {
    if (busy.current || date > monthEnd(today) || date < oldest) return
    busy.current = true
    setSaving(true)
    setSaveError(null)
    try {
      // 事務だけの日は 0コマ として記録する
      // 0コマ・事務なしは記録なしと同じ（消す）
      const koma = jimu > 0 ? (draft ?? 0) : draft === 0 ? null : draft
      await api.setAttendance(auth, date, koma, koma === null ? 0 : jimu)
      setRecords((prev) => {
        const next = new Map(prev)
        if (koma === null) next.delete(date)
        else next.set(date, { koma, jimu })
        return next
      })
      setEditing(null)
      toast(
        koma === null
          ? '未記録に戻しました'
          : `${Number(date.slice(5, 7))}/${Number(date.slice(8))}・${koma}コマ${jimu ? `・事務${fmtMin(jimu)}` : ''}を保存しました`,
      )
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
  for (let d = month; d <= end; d = addDays(d, 1)) days.push(d)
  let total = 0
  let jimuTotal = 0
  let workDays = 0
  for (const [d, r] of records) {
    if (d < month || d > end) continue
    total += r.koma
    jimuTotal += r.jimu
    if (r.koma > 0 || r.jimu > 0) workDays++
  }
  const [year, monthNumber] = month.split('-').map(Number)

  return (
    <section className="card tap-att" aria-label="勤怠の記録">
      <div className="tap-att-title">
        <h2>勤怠</h2>
        <span>働いたコマ数を記録</span>
      </div>
      <div className="tap-att-month">
        <button
          type="button"
          onClick={() => setMonth(shiftMonth(month, -1))}
          disabled={saving || shiftMonth(month, -1) < monthStart(oldest)}
          aria-label="前の月"
        >
          ‹
        </button>
        <h3>
          {year}年{monthNumber}月
        </h3>
        <button type="button" onClick={() => setMonth(shiftMonth(month, 1))} disabled={saving || month >= monthStart(today)} aria-label="次の月">
          ›
        </button>
      </div>
      <div className="tap-att-total">
        <span>この月の合計</span>
        <span>
          <b>{total}</b> コマ{jimuTotal > 0 && <span className="tap-att-jimu-total">事務 {fmtMin(jimuTotal)}</span>}
          <span className="tap-att-workdays"> / {workDays}日勤務</span>
        </span>
      </div>
      <WageCard teacherId={auth.teacherId} koma={total} jimu={jimuTotal} />
      <p className="tap-att-hint">日付を選び、＋−で合わせて保存。</p>
      <ul className="tap-att-days">
        {days.map((date) => {
          const rec = records.get(date)
          const value = rec?.koma
          // 0コマ・事務なしは記録なしと同じ表示
          const shown =
            rec && (rec.koma > 0 || rec.jimu > 0)
              ? [rec.koma ? `${rec.koma}コマ` : '', rec.jimu ? `事務${fmtMin(rec.jimu)}` : ''].filter(Boolean).join('・')
              : null
          const isOpen = editing === date
          const canEdit = date >= oldest
          const label = `${monthNumber}/${Number(date.slice(8))}（${DOW[dayOfWeek(date)]}）`
          return (
            <li key={date} ref={date === today ? todayRef : undefined} className={isOpen ? 'is-open' : ''}>
              <button
                type="button"
                className="tap-att-day"
                onClick={() => open(date)}
                disabled={saving || !canEdit}
                aria-expanded={isOpen}
                aria-controls={isOpen ? 'attendance-picker' : undefined}
                aria-label={`${label} ${shown === null ? '記録なし' : `${shown}・記録済み`}${canEdit ? '' : '・変更期限外'}`}
              >
                <span className="tap-att-date">
                  {Number(date.slice(8))}
                  <small>（{DOW[dayOfWeek(date)]}）</small>
                  {date === today && <em>今日</em>}
                </span>
                <span className={`tap-att-value ${shown === null ? '' : 'recorded'}`}>
                  {shown ?? '-'}
                  <span aria-hidden="true">{canEdit ? (isOpen ? '−' : '＋') : '—'}</span>
                </span>
              </button>
              {isOpen && (
                <div id="attendance-picker" className="tap-att-picker" aria-busy={saving}>
                  <fieldset disabled={saving}>
                    <legend>{label}のコマ数</legend>
                    <div className="tap-att-stepper">
                      <button
                        type="button"
                        aria-label="1コマ減らす"
                        disabled={draft === null || draft <= 0}
                        onClick={() => setDraft(Math.max(0, (draft ?? 0) - 1))}
                      >
                        −
                      </button>
                      <output aria-live="polite" className={draft === null ? 'empty' : ''}>
                        {draft === null ? '—' : draft}
                        <small>コマ</small>
                      </output>
                      <button
                        type="button"
                        aria-label="1コマ増やす"
                        disabled={draft !== null && draft >= MAX_KOMA}
                        onClick={() => setDraft(draft === null ? 1 : Math.min(MAX_KOMA, draft + 1))}
                      >
                        ＋
                      </button>
                    </div>
                    {showJimu ? (
                      <>
                        <p className="tap-att-sub">事務作業</p>
                        <div className="tap-att-stepper jimu">
                          <button
                            type="button"
                            aria-label={`事務を${JIMU_STEP}分減らす`}
                            disabled={jimu <= 0}
                            onClick={() => setJimu(Math.max(0, jimu - JIMU_STEP))}
                          >
                            −
                          </button>
                          <output aria-live="polite" className={jimu === 0 ? 'empty' : ''}>
                            {jimu === 0 ? '0分' : fmtMin(jimu)}
                          </output>
                          <button
                            type="button"
                            aria-label={`事務を${JIMU_STEP}分増やす`}
                            disabled={jimu >= MAX_JIMU}
                            onClick={() => setJimu(Math.min(MAX_JIMU, jimu + JIMU_STEP))}
                          >
                            ＋
                          </button>
                        </div>
                      </>
                    ) : (
                      <button type="button" className="tap-att-jimu-open" onClick={() => setShowJimu(true)}>
                        ＋ 事務作業
                      </button>
                    )}
                    {value !== undefined && (
                      <button
                        type="button"
                        className="tap-att-clear"
                        aria-pressed={draft === null}
                        onClick={() => {
                          setDraft(null)
                          setJimu(0)
                        }}
                      >
                        未記録に戻す{draft === null ? ' ✓' : ''}
                      </button>
                    )}
                  </fieldset>
                  {saveError && (
                    <p className="error" role="alert">
                      {saveError}
                    </p>
                  )}
                  <div className="tap-att-actions">
                    <button type="button" className="btn" disabled={saving} onClick={() => setEditing(null)}>
                      閉じる
                    </button>
                    <button
                      type="button"
                      className="btn primary"
                      disabled={saving || (draft === (value ?? null) && jimu === (rec?.jimu ?? 0)) || (!draft && jimu === 0 && value === undefined)}
                      onClick={() => save(date)}
                    >
                      {saving ? '保存中…' : !draft && jimu === 0 ? (value === undefined ? '＋で入力' : '未記録に戻す') : '保存'}
                    </button>
                  </div>
                </div>
              )}
            </li>
          )
        })}
      </ul>
      <p className="tap-att-hint">今月の末まで先に記録できます。5か月前の月まで変更できます。</p>
    </section>
  )
}
