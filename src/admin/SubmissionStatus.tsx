import type { ReactNode } from 'react'
import { api, type Teacher } from '../api'
import { APP_URL } from '../lib/appUrl'
import { ErrorBox, Loading, useDialog, useLoad, useToast } from '../components/ui'
import { DAY_LABELS, addDays, deadlineLabel, formatMD, isWeekOpen, weekDates, weekLabel, type ISODate, type Settings } from '../lib/dates'

/** 講師別の提出状況（誰がどの日の何限に入れるか、を一覧で） */
export function SubmissionStatus({ weekStart, weekNav, teachers, settings }: { weekStart: ISODate; weekNav: ReactNode; teachers: Teacher[]; settings: Settings }) {
  const toast = useToast()
  const dialog = useDialog()
  const end = addDays(weekStart, 5)
  const { data, error, loading, reload } = useLoad(async () => {
    const [avail, subs, assignments] = await Promise.all([
      api.getAvailability(weekStart, end),
      api.getSubmissions(weekStart, weekStart),
      api.getAssignments(weekStart, end),
    ])
    return { avail, subs, assignments }
  }, [weekStart])

  if (error) return <ErrorBox message={error} onRetry={reload} />
  if (loading && !data) return <Loading />
  if (!data) return null

  const days = weekDates(weekStart)
  const active = teachers.filter((t) => t.active)
  const subOf = new Map(data.subs.map((s) => [s.teacher_id, s]))
  const missing = active.filter((t) => !subOf.has(t.id))
  const open = isWeekOpen(weekStart, settings)
  // 未提出の人を上に
  const rows = [...missing, ...active.filter((t) => subOf.has(t.id))]

  async function copyReminder() {
    const text =
      `【シフト希望の提出のお願い】\n${weekLabel(weekStart)} の週がまだ未提出の方：\n` +
      missing.map((t) => `・${t.name}さん`).join('\n') +
      `\n締切は ${deadlineLabel(weekStart, settings)} です。アプリから提出をお願いします。\n${APP_URL}`
    try {
      await navigator.clipboard.writeText(text)
      toast('LINE用の連絡文をコピーしました')
    } catch {
      dialog.show('連絡文（選択してコピーしてください）', <textarea readOnly value={text} rows={8} onFocus={(e) => e.currentTarget.select()} />)
    }
  }

  return (
    <>
      <div className="toolbar">
        {weekNav}
        {missing.length > 0 && (
          <button className="btn" onClick={copyReminder}>
            未提出の人への連絡文をコピー
          </button>
        )}
      </div>

      <div className="facts">
        <span>
          提出 <b>{data.subs.length}</b>人
        </span>
        <span style={missing.length ? { color: 'var(--red)' } : undefined}>
          未提出 <b style={missing.length ? { color: 'var(--red)' } : undefined}>{missing.length}</b>人
        </span>
        <span>
          締切 {deadlineLabel(weekStart, settings)}（{open ? '受付中' : '締切済み'}）
        </span>
      </div>

      <section className="card flush table-wrap">
        <table className="list">
          <thead>
            <tr>
              <th style={{ paddingLeft: 16 }}>講師</th>
              {days.map((d, i) => (
                <th key={d}>
                  {DAY_LABELS[i]} <span style={{ fontWeight: 400 }}>{formatMD(d).replace(/\(.\)/, '')}</span>
                </th>
              ))}
              <th className="num">〇</th>
              <th className="num">担当</th>
              <th>講師からの連絡</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((t) => {
              const sub = subOf.get(t.id)
              const mine = data.avail.filter((a) => a.teacher_id === t.id)
              const assigned = data.assignments.filter((a) => a.teacher_id === t.id)
              return (
                <tr key={t.id}>
                  <td style={{ whiteSpace: 'nowrap', paddingLeft: 16 }}>
                    <b>{t.name}</b>
                    {!sub && (
                      <span className="badge warn" style={{ marginLeft: 8 }}>
                        未提出
                      </span>
                    )}
                  </td>
                  {days.map((d) => {
                    const ps = mine.filter((a) => a.slot_date === d).map((a) => a.period).sort((a, b) => a - b)
                    const as = new Set(assigned.filter((a) => a.slot_date === d).map((a) => a.period))
                    return (
                      <td key={d} style={{ whiteSpace: 'nowrap' }}>
                        {ps.length === 0 ? (sub ? <span className="muted">—</span> : '') : ps.map((p) => (
                          <span key={p} className={`pn${as.has(p) ? ' as' : ''}`}>{p}</span>
                        ))}
                      </td>
                    )
                  })}
                  <td className="num">{sub ? mine.length : ''}</td>
                  <td className="num">{assigned.length || ''}</td>
                  <td className="small" style={{ minWidth: 140 }}>{sub?.note}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </section>
      <div className="legend">
        <span>数字＝〇を出した時限</span>
        <span>
          <span className="pn as">5</span>＝担当に決まった時限
        </span>
      </div>
    </>
  )
}
