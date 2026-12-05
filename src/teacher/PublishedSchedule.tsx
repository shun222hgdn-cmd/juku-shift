import { useEffect, useState } from 'react'
import { api, type Teacher } from '../api'
import { ScheduleTable } from '../components/ScheduleTable'
import { ErrorBox, Loading, useLoad } from '../components/ui'
import { PdfButton } from '../components/PdfButton'
import { PERIODS, addDays, formatMD, shortWeekLabel, todayJST, weekDates, weekLabel, weekStartOf, type ISODate } from '../lib/dates'

export function PublishedSchedule({ me, teachers }: { me: Teacher; teachers: Teacher[] }) {
  const pubs = useLoad(() => api.listPublished(), [])
  const [sel, setSel] = useState<ISODate | null>(null)

  // 既定は「今週」。今週が未公開なら、今週以降で一番近い公開週
  useEffect(() => {
    if (!pubs.data || sel) return
    const thisWeek = weekStartOf(todayJST())
    const upcoming = pubs.data.filter((p) => p.week_start >= thisWeek)
    setSel((upcoming[upcoming.length - 1] ?? pubs.data[0])?.week_start ?? null)
  }, [pubs.data, sel])

  const week = useLoad(async () => {
    if (!sel) return null
    return api.getAssignments(sel, addDays(sel, 5))
  }, [sel])

  if (pubs.error) return <ErrorBox message={pubs.error} onRetry={pubs.reload} />
  if (!pubs.data) return <Loading />
  if (pubs.data.length === 0) return <section className="card empty">まだ公開されたシフト表はありません。</section>

  const thisWeek = weekStartOf(todayJST())
  // 古い順に並べて、右へ行くほど先の週
  const list = [...pubs.data].slice(0, 8).sort((a, b) => a.week_start.localeCompare(b.week_start))
  const assignments = week.data ?? []
  const mine = assignments.filter((a) => a.teacher_id === me.id)
  const publishedAt = pubs.data.find((p) => p.week_start === sel)?.published_at
  const byDay = sel
    ? weekDates(sel)
        .map((d) => ({ d, items: mine.filter((a) => a.slot_date === d).sort((a, b) => a.period - b.period) }))
        .filter((x) => x.items.length > 0)
    : []

  return (
    <>
      <nav className="weeks" aria-label="週">
        {list.map((p) => (
          <button key={p.week_start} className={`wk${p.week_start === sel ? ' on' : ''}`} onClick={() => setSel(p.week_start)}>
            <span className="d">{shortWeekLabel(p.week_start)}</span>
            <span className="s">{p.week_start === thisWeek ? '今週' : p.week_start === addDays(thisWeek, 7) ? '来週' : p.week_start < thisWeek ? '過去' : ''}&nbsp;</span>
          </button>
        ))}
      </nav>

      {sel && week.data && (
        <>
          <section className="card">
            <div className="sec-head">
              <h2>あなたの担当</h2>
              <span className="sub">
                {weekLabel(sel)}　<b style={{ color: 'var(--ink)' }}>{mine.length}</b> コマ
              </span>
            </div>
            {byDay.length === 0 ? (
              <p className="muted">この週の担当はありません。</p>
            ) : (
              <div className="my-days">
                {byDay.map(({ d, items }) => (
                  <div key={d} className="my-day">
                    <div className="d">{formatMD(d)}</div>
                    <ul>
                      {items.map((a) => {
                        const p = PERIODS[a.period - 1]
                        return (
                          <li key={a.id}>
                            <span className="p">{a.period}限</span>
                            <span className="t">{p ? `${p.start}〜${p.end}` : ''}</span>
                            <span>
                              {a.seat != null && <span className="seatno" title="座席">座席{a.seat}</span>}
                              {a.students || '生徒未定'}
                              {a.note && <span className="muted">（{a.note}）</span>}
                            </span>
                          </li>
                        )
                      })}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="card">
            <div className="sec-head">
              <h2>全体のシフト表</h2>
              <PdfButton weekStart={sel} assignments={assignments} teachers={teachers} />
            </div>
            <div className="sched-wrap">
              <ScheduleTable
                weekStart={sel}
                assignments={assignments}
                teachers={teachers}
                highlightTeacherId={me.id}
                subtitle={publishedAt ? `${new Date(publishedAt).toLocaleDateString('ja-JP', { month: 'numeric', day: 'numeric' })} 公開` : ''}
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
