import { api, type Teacher } from '../api'
import { ErrorBox, Loading, useDialog, useLoad, useToast } from '../components/ui'
import { DAY_LABELS, addDays, deadlineLabel, isWeekOpen, weekDates, weekLabel, type ISODate, type Settings } from '../lib/dates'

/** 講師別の提出状況（誰がどの日の何限に入れるか、を一覧で） */
export function SubmissionStatus({ weekStart, teachers, settings }: { weekStart: ISODate; teachers: Teacher[]; settings: Settings }) {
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

  async function copyReminder() {
    const text =
      `【シフト希望の提出のお願い】\n${weekLabel(weekStart)} の週がまだ未提出の方：\n` +
      missing.map((t) => `・${t.name}さん`).join('\n') +
      `\n締切は ${deadlineLabel(weekStart, settings)} です。アプリから提出をお願いします。`
    try {
      await navigator.clipboard.writeText(text)
      toast('LINE用の催促文をコピーしました')
    } catch {
      dialog.show('催促文（長押し・選択してコピー）', <textarea readOnly value={text} rows={8} onFocus={(e) => e.currentTarget.select()} />)
    }
  }

  return (
    <>
      <section className="card">
        <div className="row between">
          <div className="row">
            <span className="badge ok">提出 {data.subs.length}人</span>
            <span className={`badge ${missing.length ? 'warn' : ''}`}>未提出 {missing.length}人</span>
            <span className="muted small">締切 {deadlineLabel(weekStart, settings)}{isWeekOpen(weekStart, settings) ? '（受付中）' : '（締切済み）'}</span>
          </div>
          {missing.length > 0 && (
            <button className="btn" onClick={copyReminder}>未提出者への催促文をコピー</button>
          )}
        </div>
        {missing.length > 0 && <p className="muted small">未提出：{missing.map((t) => t.name).join('、')}</p>}
      </section>

      <section className="card table-wrap">
        <table className="list">
          <thead>
            <tr>
              <th>講師</th>
              {days.map((d, i) => (
                <th key={d}>{DAY_LABELS[i]}</th>
              ))}
              <th className="num">〇</th>
              <th className="num">割当</th>
              <th>メモ</th>
            </tr>
          </thead>
          <tbody>
            {active.map((t) => {
              const sub = subOf.get(t.id)
              const mine = data.avail.filter((a) => a.teacher_id === t.id)
              const assigned = data.assignments.filter((a) => a.teacher_id === t.id)
              return (
                <tr key={t.id} className={sub ? '' : 'dim'}>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <b>{t.name}</b>
                    {!sub && <span className="badge warn" style={{ marginLeft: 6 }}>未提出</span>}
                  </td>
                  {days.map((d) => {
                    const ps = mine.filter((a) => a.slot_date === d).map((a) => a.period).sort((a, b) => a - b)
                    const as = new Set(assigned.filter((a) => a.slot_date === d).map((a) => a.period))
                    return (
                      <td key={d} style={{ whiteSpace: 'nowrap' }}>
                        {ps.length === 0 ? (sub ? <span className="muted">—</span> : '') : ps.map((p) => (
                          <span key={p} className={`chip ${as.has(p) ? 'assigned' : 'cand'}`} style={{ display: 'inline-block' }}>{p}</span>
                        ))}
                      </td>
                    )
                  })}
                  <td className="num">{mine.length}</td>
                  <td className="num">{assigned.length}</td>
                  <td className="small">{sub?.note}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        <p className="muted small">数字は時限。<span className="chip assigned" style={{ display: 'inline-block' }}>濃い色</span>は割当済み。</p>
      </section>
    </>
  )
}
