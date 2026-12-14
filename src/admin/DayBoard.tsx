import type { Assignment, Availability, Teacher } from '../api'
import { isNeglected, rankCandidates, type TeacherStat } from '../lib/fairness'
import { DAY_LABELS, PERIODS, formatMD, todayJST, type ISODate } from '../lib/dates'
import { teacherName } from '../lib/teacherName'

const SEATS = Array.from({ length: 12 }, (_, i) => i + 1)

/** モーダルをどう開くか：既存の授業に合わせる（focus）か、新しい授業を足す（start） */
export interface OpenSlot {
  date: ISODate
  period: number
  start?: { seat?: number; teacher_id?: string }
  focus?: { seat?: number; teacher_id?: string }
}

/**
 * 1日ぶんをまとめて組む画面。
 * 上：時限×座席の表（紙の座席表と同じ向き）。空いた席を押すとその席に授業を足せる。
 * 下：講師ごとの1日（どの時限に入っているか・〇を出しているか）。〇を押すとその講師で授業を足せる。
 */
export function DayBoard({
  days,
  day,
  onDay,
  assignments,
  avail,
  teachers,
  stats,
  onOpen,
  isRecruiting,
  isClosed,
}: {
  days: ISODate[]
  day: ISODate
  onDay: (d: ISODate) => void
  /** その週の割当 */
  assignments: Assignment[]
  /** その週の〇 */
  avail: Availability[]
  teachers: Teacher[]
  stats: Map<string, TeacherStat>
  onOpen: (o: OpenSlot) => void
  isRecruiting: (a: Assignment) => boolean
  /** 休校日か */
  isClosed: (d: ISODate) => boolean
}) {
  const today = todayJST()
  const names = new Map(teachers.map((t) => [t.id, t.name]))
  const dayAssign = assignments.filter((a) => a.slot_date === day)
  const dayAvail = avail.filter((a) => a.slot_date === day)
  const at = (p: number) => dayAssign.filter((a) => a.period === p)

  const teacherCount = new Set(dayAssign.map((a) => a.teacher_id).filter(Boolean)).size
  const studentCount = dayAssign.reduce((n, a) => n + (a.student_ids?.length ?? 0), 0)
  const tbd = dayAssign.filter((a) => !teacherName(a, names)).length

  // 講師ごとの1日：その日に〇を出した人＋入っている人。最近の担当が少ない順
  const ids = [...new Set([...dayAvail.map((a) => a.teacher_id), ...dayAssign.map((a) => a.teacher_id).filter((x): x is string => !!x)])]
  const rows = rankCandidates(ids, stats).filter((id) => names.has(id))
  const availSet = new Set(dayAvail.map((a) => `${a.teacher_id}:${a.period}`))

  return (
    <>
      <div className="day-tabs" role="tablist">
        {days.map((d, i) => {
          const n = assignments.filter((a) => a.slot_date === d).length
          return (
            <button key={d} role="tab" aria-selected={d === day} className={`${d === day ? 'on' : ''}${d === today ? ' today' : ''}`} onClick={() => onDay(d)}>
              <b>
                {DAY_LABELS[i]} {formatMD(d).replace(/\(.\)/, '')}
              </b>
              <span className="sub">{isClosed(d) ? '休校' : n > 0 ? `${n}組` : '—'}</span>
            </button>
          )
        })}
      </div>

      {isClosed(day) ? (
        <section className="card day-closed">
          <b>休校日</b>
          この日は授業を入れられません。休校日を外すときは「設定」から。
        </section>
      ) : (
        <>
          <div className="facts">
            <span>
              授業 <b>{dayAssign.length}</b>組
            </span>
            <span>
              講師 <b>{teacherCount}</b>人
            </span>
            <span>
              生徒 <b>{studentCount}</b>人
            </span>
            {tbd > 0 && <span style={{ color: 'var(--red)' }}>講師未定 {tbd}組</span>}
            <span>
              〇を出した講師 <b>{new Set(dayAvail.map((a) => a.teacher_id)).size}</b>人
            </span>
          </div>

          <section className="day-sec">
            <h3>座席</h3>
            <div className="board-wrap">
              <table className="board day-grid">
                <thead>
                  <tr>
                    <th className="ph" />
                    {SEATS.map((n) => (
                      <th key={n}>{n}</th>
                    ))}
                    <th className="noseat">席未定</th>
                  </tr>
                </thead>
                <tbody>
                  {PERIODS.map((p) => {
                    const list = at(p.no)
                    const unseated = list.filter((a) => a.seat == null)
                    const freeCands = dayAvail.filter((a) => a.period === p.no && !list.some((x) => x.teacher_id === a.teacher_id)).length
                    return (
                      <tr key={p.no}>
                        <th className="ph">
                          {p.no}限<span className="t">{p.start}〜</span>
                          <span className="t">〇 空き{freeCands}人</span>
                        </th>
                        {SEATS.map((n) => {
                          const a = list.find((x) => x.seat === n)
                          return (
                            <td key={n}>
                              {a ? (
                                <button
                                  className="dcell"
                                  onClick={() => onOpen({ date: day, period: p.no, focus: { seat: n } })}
                                  aria-label={`${p.no}限 座席${n}`}
                                >
                                  <Lesson a={a} names={names} recruiting={isRecruiting(a)} />
                                </button>
                              ) : (
                                <button
                                  className="dcell free"
                                  onClick={() => onOpen({ date: day, period: p.no, start: { seat: n } })}
                                  aria-label={`${p.no}限 座席${n} に授業を入れる`}
                                >
                                  ＋
                                </button>
                              )}
                            </td>
                          )
                        })}
                        <td className="noseat">
                          <button
                            className={`dcell${unseated.length ? '' : ' free'}`}
                            onClick={() => onOpen({ date: day, period: p.no })}
                            aria-label={`${p.no}限 席未定`}
                          >
                            {unseated.length ? unseated.map((a) => <Lesson key={a.id} a={a} names={names} recruiting={isRecruiting(a)} />) : '＋'}
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <section className="day-sec">
            <h3>講師</h3>
            {rows.length === 0 ? (
              <p className="muted small">この日に〇を出した講師はいません。</p>
            ) : (
              <div className="board-wrap">
                <table className="board day-teachers">
                  <thead>
                    <tr>
                      <th className="nm">講師</th>
                      {PERIODS.map((p) => (
                        <th key={p.no}>{p.no}限</th>
                      ))}
                      <th className="sum">この日</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((id) => {
                      const s = stats.get(id)
                      const fresh = s && (s.assigned <= 1 || isNeglected(s, today))
                      const mine = dayAssign.filter((a) => a.teacher_id === id)
                      const okCount = PERIODS.filter((p) => availSet.has(`${id}:${p.no}`)).length
                      return (
                        <tr key={id}>
                          <th className="nm">
                            <span className={fresh ? 'fresh' : ''}>{names.get(id)}</span>
                            <span className="t">最近4週 {s ? s.assigned : 0}コマ</span>
                          </th>
                          {PERIODS.map((p) => {
                            const a = mine.find((x) => x.period === p.no)
                            const ok = availSet.has(`${id}:${p.no}`)
                            return (
                              <td key={p.no}>
                                {a ? (
                                  <button
                                    className={`tcell on${ok ? '' : ' x'}`}
                                    onClick={() => onOpen({ date: day, period: p.no, focus: { teacher_id: id } })}
                                    title={ok ? undefined : '〇を出していない時限です'}
                                  >
                                    {a.seat != null ? `席${a.seat}` : '席未定'}
                                    <small>{a.student_ids?.length ? `生徒${a.student_ids.length}` : '生徒なし'}</small>
                                  </button>
                                ) : ok ? (
                                  <button
                                    className="tcell ok"
                                    onClick={() => onOpen({ date: day, period: p.no, start: { teacher_id: id } })}
                                    aria-label={`${names.get(id)} を ${p.no}限 に入れる`}
                                  >
                                    〇
                                  </button>
                                ) : (
                                  <span className="tcell" />
                                )}
                              </td>
                            )
                          })}
                          <td className="sum">
                            <b>{mine.length}</b>
                            <span className="t">／〇{okCount}</span>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </>
  )
}

function Lesson({ a, names, recruiting }: { a: Assignment; names: Map<string, string>; recruiting: boolean }) {
  return (
    <span className="dl">
      <b>{teacherName(a, names) ?? <span className="tbd">{recruiting ? '募集中' : '講師未定'}</span>}</b>
      {a.students ? (
        a.students.split('・').map((s, i) => (
          <span key={i} className="st">
            {s}
          </span>
        ))
      ) : (
        <span className="st muted">生徒なし</span>
      )}
    </span>
  )
}
