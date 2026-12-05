import { useEffect, useRef, useState } from 'react'
import { api, type Teacher } from '../api'
import { ScheduleTable } from '../components/ScheduleTable'
import { ErrorBox, Loading, useLoad } from '../components/ui'
import { PdfButton } from '../components/PdfButton'
import { addDays, formatMD, periodLabel, todayJST, weekLabel, weekStartOf, type ISODate } from '../lib/dates'

export function PublishedSchedule({ me, teachers }: { me: Teacher; teachers: Teacher[] }) {
  const pubs = useLoad(() => api.listPublished(), [])
  const [sel, setSel] = useState<ISODate | null>(null)
  const printRef = useRef<HTMLDivElement>(null)

  // 既定は「今週以降で一番新しい公開週」
  useEffect(() => {
    if (!pubs.data || sel) return
    const thisWeek = weekStartOf(todayJST())
    const upcoming = pubs.data.filter((p) => p.week_start >= thisWeek)
    setSel((upcoming[upcoming.length - 1] ?? upcoming[0] ?? pubs.data[0])?.week_start ?? null)
  }, [pubs.data, sel])

  const week = useLoad(async () => {
    if (!sel) return null
    // 自分の出勤状況（直近4週）も一緒に取る
    const from = addDays(sel, -21)
    const to = addDays(sel, 5)
    const [assignments, avail] = await Promise.all([api.getAssignments(from, to), api.getAvailability(from, to)])
    return { assignments, avail }
  }, [sel])

  if (pubs.error) return <ErrorBox message={pubs.error} onRetry={pubs.reload} />
  if (!pubs.data) return <Loading />
  if (pubs.data.length === 0) return <section className="card empty">まだ公開されたシフト表はありません。</section>

  const weekAssignments = (week.data?.assignments ?? []).filter((a) => sel && a.slot_date >= sel && a.slot_date <= addDays(sel, 5))
  const mine = weekAssignments.filter((a) => a.teacher_id === me.id).sort((a, b) => a.slot_date.localeCompare(b.slot_date) || a.period - b.period)
  const myAssigned4w = (week.data?.assignments ?? []).filter((a) => a.teacher_id === me.id).length
  const myAvail4w = (week.data?.avail ?? []).filter((a) => a.teacher_id === me.id).length
  const publishedAt = pubs.data.find((p) => p.week_start === sel)?.published_at

  return (
    <>
      <section className="card">
        <div className="week-chips">
          {pubs.data.slice(0, 8).map((p) => (
            <button key={p.week_start} className={`week-chip${p.week_start === sel ? ' on' : ''}`} onClick={() => setSel(p.week_start)}>
              <div className="w">{weekLabel(p.week_start)}</div>
            </button>
          ))}
        </div>
      </section>

      {sel && week.data && (
        <>
          <section className="card">
            <div className="row between">
              <h2>あなたのシフト（{mine.length}コマ）</h2>
              <span className="muted small">直近4週：〇 {myAvail4w}コマ中 {myAssigned4w}コマ出勤</span>
            </div>
            {mine.length === 0 ? (
              <p className="muted">この週の担当はありません。</p>
            ) : (
              <div className="table-wrap">
                <table className="list">
                  <tbody>
                    {mine.map((a) => (
                      <tr key={a.id}>
                        <td style={{ whiteSpace: 'nowrap' }}>{formatMD(a.slot_date)}</td>
                        <td style={{ whiteSpace: 'nowrap' }}>{periodLabel(a.period)}</td>
                        <td>{a.students || '—'}{a.note && <span className="muted">（{a.note}）</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="card">
            <div className="row between">
              <h2>全体のシフト表</h2>
              <PdfButton target={printRef} filename={`シフト表_${sel}.pdf`} />
            </div>
            <div className="sched-wrap">
              <ScheduleTable
                ref={printRef}
                weekStart={sel}
                assignments={weekAssignments}
                teachers={teachers}
                highlightTeacherId={me.id}
                subtitle={publishedAt ? `公開 ${new Date(publishedAt).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}` : ''}
              />
            </div>
          </section>
        </>
      )}
      {week.loading && !week.data && <Loading />}
      {week.error && <ErrorBox message={week.error} onRetry={week.reload} />}
    </>
  )
}
