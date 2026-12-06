import { useEffect, useRef, useState } from 'react'
import { api, type Assignment, type Teacher } from '../api'
import { ErrorBox, Loading, useLoad } from '../components/ui'
import { PdfButton } from '../components/PdfButton'
import { DAY_LABELS, PERIODS, addDays, formatMD, shortWeekLabel, todayJST, weekDates, weekStartOf, type ISODate } from '../lib/dates'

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
          <div className="day-week-head">
            <span>
              あなたの担当 <b>{mine.length}</b>コマ
            </span>
            <PdfButton weekStart={sel} assignments={assignments} teachers={teachers} />
          </div>
          <DaySlider key={sel} weekStart={sel} assignments={assignments} teachers={teachers} meId={me.id} />
        </>
      )}
      {week.loading && !week.data && <Loading />}
      {week.error && <ErrorBox message={week.error} onRetry={week.reload} />}
    </>
  )
}

/** 1日1ページ。横にスライド（スワイプ）して1週間を見る */
function DaySlider({ weekStart, assignments, teachers, meId }: { weekStart: ISODate; assignments: Assignment[]; teachers: Teacher[]; meId: string }) {
  const days = weekDates(weekStart)
  const today = todayJST()
  const first = Math.max(0, days.indexOf(today))
  const [idx, setIdx] = useState(first)
  const track = useRef<HTMLDivElement>(null)
  const names = new Map(teachers.map((t) => [t.id, t.name]))

  // 最初は今日（この週でなければ月曜）を出す
  useEffect(() => {
    const el = track.current
    if (el) el.scrollTo({ left: el.clientWidth * first, behavior: 'instant' as ScrollBehavior })
  }, [first])

  const go = (i: number) => {
    const el = track.current
    if (!el) return
    el.scrollTo({ left: el.clientWidth * i, behavior: 'smooth' })
  }
  const onScroll = () => {
    const el = track.current
    if (!el || !el.clientWidth) return
    const i = Math.round(el.scrollLeft / el.clientWidth)
    if (i !== idx) setIdx(i)
  }

  return (
    <section className="card flush day-slider">
      <nav className="ds-tabs" aria-label="曜日">
        {days.map((d, i) => {
          const n = assignments.filter((a) => a.slot_date === d && a.teacher_id === meId).length
          return (
            <button key={d} className={`${i === idx ? 'on' : ''}${d === today ? ' today' : ''}`} onClick={() => go(i)} aria-current={i === idx ? 'true' : undefined}>
              <b>{DAY_LABELS[i]}</b>
              <span className="dt">{formatMD(d).replace(/\(.\)/, '')}</span>
              <span className={`me${n ? ' on' : ''}`}>{n ? `担当${n}` : ''}</span>
            </button>
          )
        })}
      </nav>
      <div className="ds-track" ref={track} onScroll={onScroll}>
        {days.map((d) => {
          const list = assignments.filter((a) => a.slot_date === d)
          const periods = PERIODS.filter((p) => list.some((a) => a.period === p.no))
          return (
            <div key={d} className="ds-page">
              <h3 className="ds-date">
                {formatMD(d)}
                {d === today && <span className="badge">今日</span>}
              </h3>
              {periods.length === 0 ? (
                <p className="ds-none">授業はありません</p>
              ) : (
                periods.map((p) => {
                  const rows = list
                    .filter((a) => a.period === p.no)
                    .sort((a, b) => Number(b.teacher_id === meId) - Number(a.teacher_id === meId) || (a.seat ?? 99) - (b.seat ?? 99))
                  return (
                    <div key={p.no} className="ds-period">
                      <div className="ds-ph">
                        <b>{p.no}限</b>
                        <span>{p.start}〜{p.end}</span>
                      </div>
                      <ul>
                        {rows.map((a) => (
                          <li key={a.id} className={a.teacher_id === meId ? 'me' : ''}>
                            <span className="seat">{a.seat ?? '—'}</span>
                            <span className="who">{a.teacher_id ? (names.get(a.teacher_id) ?? '（削除済み）') : '講師未定'}</span>
                            <span className="st">
                              {a.students || '—'}
                              {a.note && <span className="muted">（{a.note}）</span>}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )
                })
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}
