import { useState } from 'react'
import { api, type Teacher } from '../api'
import { ErrorBox, Loading, useLoad } from '../components/ui'
import { DAY_LABELS, PERIODS, addDays, formatMD, todayJST, weekDates, weekStartOf } from '../lib/dates'

const WEEKS = 5

/** 講師ごとの予定表（今週から1か月先まで、〇・授業・× をひと目で） */
export function TeacherCalendar({ teachers }: { teachers: Teacher[] }) {
  const today = todayJST()
  const active = teachers.filter((t) => t.active)
  const [tid, setTid] = useState(() => active[0]?.id ?? '')
  const [start, setStart] = useState(() => weekStartOf(today))
  const end = addDays(start, WEEKS * 7 - 2)

  const { data, error, loading, reload } = useLoad(async () => {
    const [avail, subs, assignments] = await Promise.all([api.getAvailability(start, end), api.getSubmissions(start, end), api.getAssignments(start, end)])
    return { avail, subs, assignments }
  }, [start])

  const weeks = Array.from({ length: WEEKS }, (_, i) => addDays(start, i * 7))
  const t = active.find((x) => x.id === tid) ?? active[0]

  return (
    <>
      <div className="tc-names" role="tablist" aria-label="講師">
        {active.map((x) => (
          <button key={x.id} role="tab" aria-selected={x.id === t?.id} className={x.id === t?.id ? 'on' : ''} onClick={() => setTid(x.id)}>
            {x.name}
          </button>
        ))}
      </div>

      <div className="toolbar">
        <div className="week-nav">
          <button className="arrow" onClick={() => setStart(addDays(start, -7))} aria-label="前の週">
            ◀
          </button>
          <span className="label">
            {formatMD(start)}〜{formatMD(end)}
          </span>
          <button className="arrow" onClick={() => setStart(addDays(start, 7))} aria-label="次の週">
            ▶
          </button>
          {start !== weekStartOf(today) && (
            <button className="link" style={{ marginLeft: 6 }} onClick={() => setStart(weekStartOf(today))}>
              今週に戻る
            </button>
          )}
        </div>
      </div>

      {error && <ErrorBox message={error} onRetry={reload} />}
      {loading && !data && <Loading />}
      {data && t && (
        <>
          <div className="tc-legend">
            <span>
              <i className="tc-k as">固定授業</i>
            </span>
            <span>
              <i className="tc-k ok">〇</i>入れる
            </span>
            <span>
              <i className="tc-k no" />
              入れない
            </span>
            <span>
              <i className="tc-k ns">未</i>未提出
            </span>
          </div>
          <div className="tc-weeks">
            {weeks.map((ws) => {
              const days = weekDates(ws)
              const submitted = data.subs.some((s) => s.teacher_id === t.id && s.week_start === ws)
              const ok = new Set(data.avail.filter((a) => a.teacher_id === t.id).map((a) => `${a.slot_date}_${a.period}`))
              const lessons = new Map(
                data.assignments.filter((a) => a.teacher_id === t.id && days.includes(a.slot_date)).map((a) => [`${a.slot_date}_${a.period}`, a]),
              )
              const okCount = days.reduce((n, d) => n + PERIODS.filter((p) => ok.has(`${d}_${p.no}`)).length, 0)
              return (
                <section key={ws} className={`tc-week${submitted ? '' : ' unsub'}`}>
                  <header>
                    <b>
                      {formatMD(ws)}〜{formatMD(days[5])}
                    </b>
                    {submitted ? (
                      <span className="muted">
                        〇 {okCount}・固定授業 {lessons.size}
                      </span>
                    ) : (
                      <span className="badge warn">未提出{lessons.size ? `・固定授業 ${lessons.size}` : ''}</span>
                    )}
                  </header>
                  <table className="tc-grid">
                    <thead>
                      <tr>
                        <th />
                        {days.map((d, i) => (
                          <th key={d} className={d === today ? 'today' : ''}>
                            <span>{DAY_LABELS[i]}</span>
                            <small>{formatMD(d).replace(/\(.\)/, '')}</small>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {PERIODS.map((p) => (
                        <tr key={p.no}>
                          <th>{p.start}</th>
                          {days.map((d) => {
                            const k = `${d}_${p.no}`
                            const l = lessons.get(k)
                            const past = d < today
                            const cls = l ? 'as' : !submitted ? 'ns' : ok.has(k) ? 'ok' : 'no'
                            return (
                              <td key={d} className={`${cls}${past ? ' past' : ''}`} title={l ? l.students || '固定授業（生徒未定）' : undefined}>
                                {l ? '固定授業' : cls === 'ok' ? '〇' : ''}
                              </td>
                            )
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </section>
              )
            })}
          </div>
        </>
      )}
    </>
  )
}
