import { useEffect, useRef, useState } from 'react'
import { api, type Assignment, type Recruit, type Teacher, type TeacherAuth } from '../api'
import { ErrorBox, Loading, errorMessage, useDialog, useLoad, useScrollToActive, useToast } from '../components/ui'
import { recruitWhen } from '../admin/RecruitAdmin'
import {
  DAY_LABELS,
  PERIODS,
  addDays,
  formatMD,
  isClosedDay,
  shortWeekLabel,
  todayJST,
  weekDates,
  weekStartOf,
  type ISODate,
  type Settings,
} from '../lib/dates'
import { teacherName } from '../lib/teacherName'

export function PublishedSchedule({
  me,
  teachers,
  auth,
  settings,
  onChange,
}: {
  me: Teacher
  teachers: Teacher[]
  auth: TeacherAuth
  settings: Settings
  onChange: () => void
}) {
  const pubs = useLoad(() => api.listPublished(), [])
  const toast = useToast()
  const dialog = useDialog()
  const [busy, setBusy] = useState(false)
  const [sel, setSel] = useState<ISODate | null>(null)

  // 既定は「今週」。今週が未公開なら、今週以降で一番近い公開週
  useEffect(() => {
    if (!pubs.data || sel) return
    const thisWeek = weekStartOf(todayJST())
    const upcoming = pubs.data.filter((p) => p.week_start >= thisWeek)
    setSel((upcoming[upcoming.length - 1] ?? pubs.data[0])?.week_start ?? null)
  }, [pubs.data, sel])

  const weeksRef = useScrollToActive<HTMLElement>(`${sel}:${pubs.data?.length ?? 0}`)

  const week = useLoad(async () => {
    if (!sel) return null
    return api.getAssignments(sel, addDays(sel, 5))
  }, [sel])
  const recruits = useLoad(() => api.recruitList(auth), [auth.token])

  async function act(fn: () => Promise<unknown>, msg: string) {
    setBusy(true)
    try {
      await fn()
      toast(msg)
    } catch (e) {
      toast(errorMessage(e), true)
    } finally {
      setBusy(false)
      week.reload()
      recruits.reload()
      onChange()
    }
  }

  async function ask(a: Assignment) {
    let note = ''
    const ok = await dialog.confirm(
      <>
        <p>
          {recruitWhen(a)} の授業の代わりを探しますか？
          <br />
          ほかの講師に急募が出て、運営が代わりを決めます。
        </p>
        <input type="text" maxLength={200} placeholder="理由（任意）" aria-label="理由" onChange={(e) => (note = e.target.value)} />
      </>,
      { ok: '代わりを探す' },
    )
    if (ok) act(() => api.recruitRequest(auth, a.id, note), '急募を出しました')
  }

  async function withdraw(r: Recruit) {
    const ok = await dialog.confirm(`${recruitWhen(r)} の急募を取り下げますか？\n授業はあなたの担当に戻ります。`, { ok: '取り下げる' })
    if (ok) act(() => api.recruitWithdraw(auth, r.id), '取り下げました')
  }

  if (pubs.error) return <ErrorBox message={pubs.error} onRetry={pubs.reload} />
  if (!pubs.data) return <Loading />
  if (pubs.data.length === 0) return <section className="card empty">まだ公開されたシフト表はありません。</section>

  const thisWeek = weekStartOf(todayJST())
  // 古い順に並べて、右へ行くほど先の週
  const list = [...pubs.data].slice(0, 8).sort((a, b) => a.week_start.localeCompare(b.week_start))
  const assignments = week.data ?? []
  const mine = assignments.filter((a) => a.teacher_id === me.id)

  // これからの休校日（公開前の週の分も知らせる）
  const closedAhead = [...(settings.closed_days ?? [])].filter((d) => d >= todayJST()).sort()

  return (
    <>
      {closedAhead.length > 0 && (
        <div className="notice closed-notice">
          <b>休校日</b>
          {closedAhead.map(formatMD).join('、')}
        </div>
      )}
      <nav className="weeks" aria-label="週" ref={weeksRef}>
        {list.map((p) => (
          <button key={p.week_start} className={`wk${p.week_start === sel ? ' on' : ''}`} onClick={() => setSel(p.week_start)}>
            <span className="d">{shortWeekLabel(p.week_start)}</span>
            <span className="s">
              {p.week_start === thisWeek ? '今週' : p.week_start === addDays(thisWeek, 7) ? '来週' : p.week_start < thisWeek ? '過去' : ''}&nbsp;
            </span>
          </button>
        ))}
      </nav>

      {sel && week.data && (
        <>
          <div className="day-week-head">
            <span>
              あなたの担当 <b>{mine.length}</b>コマ
            </span>
          </div>
          <DaySlider
            key={sel}
            weekStart={sel}
            assignments={assignments}
            teachers={teachers}
            meId={me.id}
            isClosed={(d) => isClosedDay(d, settings)}
            asked={(recruits.data ?? []).filter((r) => r.mine && r.status === 'open')}
            busy={busy}
            onAsk={ask}
            onWithdraw={withdraw}
          />
        </>
      )}
      {week.loading && !week.data && <Loading />}
      {week.error && <ErrorBox message={week.error} onRetry={week.reload} />}
    </>
  )
}

/** 1日1ページ。横にスライド（スワイプ）して1週間を見る */
function DaySlider({
  weekStart,
  assignments,
  teachers,
  meId,
  asked,
  busy,
  onAsk,
  onWithdraw,
  isClosed,
}: {
  weekStart: ISODate
  assignments: Assignment[]
  teachers: Teacher[]
  meId: string
  /** 自分が出して募集中の急募 */
  asked: Recruit[]
  busy: boolean
  onAsk: (a: Assignment) => void
  onWithdraw: (r: Recruit) => void
  isClosed: (d: ISODate) => boolean
}) {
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
            <button
              key={d}
              className={`${i === idx ? 'on' : ''}${d === today ? ' today' : ''}`}
              onClick={() => go(i)}
              aria-current={i === idx ? 'true' : undefined}
            >
              <b>{DAY_LABELS[i]}</b>
              <span className="dt">{formatMD(d).replace(/\(.\)/, '')}</span>
              <span className={`me${n ? ' on' : ''}`}>{isClosed(d) ? '休校' : n ? `担当${n}` : ''}</span>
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
              {isClosed(d) ? (
                <p className="ds-none">休校日です</p>
              ) : periods.length === 0 ? (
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
                        <span>
                          {p.start}〜{p.end}
                        </span>
                      </div>
                      <ul>
                        {rows.map((a) => {
                          const mine = a.teacher_id === meId
                          const req = !a.teacher_id
                            ? asked.find((r) => r.slot_date === a.slot_date && r.period === a.period && r.students === a.students)
                            : undefined
                          return (
                            <li key={a.id} className={mine ? 'me' : req ? 'asked' : ''}>
                              <span className="seat">{a.seat ?? '—'}</span>
                              <span className="who">{req ? '代わりを募集中' : (teacherName(a, names) ?? '講師未定')}</span>
                              <span className="st">
                                {a.students || (a.teacher_id || a.teacher_name ? <span className="stu-tbd">生徒は調整中</span> : '—')}
                                {a.note && <span className="muted">（{a.note}）</span>}
                              </span>
                              {mine && d >= today && a.student_ids.length > 0 && (
                                <span className="ds-act">
                                  <button className="link small" disabled={busy} onClick={() => onAsk(a)}>
                                    代わりを探す
                                  </button>
                                </span>
                              )}
                              {req && (
                                <span className="ds-act">
                                  <button className="link small" disabled={busy} onClick={() => onWithdraw(req)}>
                                    取り下げる
                                  </button>
                                </span>
                              )}
                            </li>
                          )
                        })}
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
