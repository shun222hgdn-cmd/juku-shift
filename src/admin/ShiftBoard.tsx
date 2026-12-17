import { useLayoutEffect, useMemo, useState, type ReactNode } from 'react'
import { api, type FixedAbsence, type Student, type Teacher, type TeacherFixedRow } from '../api'
import { ErrorBox, Loading, errorMessage, useDialog, useLoad, useToast } from '../components/ui'
import { PdfButton } from '../components/PdfButton'
import { computeStats } from '../lib/fairness'
import {
  DAY_LABELS,
  PERIODS,
  addDays,
  dayOfWeek,
  deadlineLabel,
  formatMD,
  isWeekOpen,
  todayJST,
  weekDates,
  weekLabel,
  weekStartOf,
  type ISODate,
  type Settings,
  isClosedDay,
} from '../lib/dates'
import { SlotModal } from './SlotModal'
import { DayBoard, type OpenSlot } from './DayBoard'
import { teacherName } from '../lib/teacherName'

/** 公平性を見る期間：対象週を含む直近4週 */
const LOOKBACK_DAYS = 21

export function ShiftBoard({
  weekStart,
  weekNav,
  teachers,
  students,
  settings,
  onWeek,
  onAbsenceSeen,
  onMakeup,
}: {
  weekStart: ISODate
  weekNav: ReactNode
  teachers: Teacher[]
  students: Student[]
  settings: Settings
  onWeek: (ws: ISODate) => void
  onAbsenceSeen: () => void
  onMakeup?: () => void
}) {
  const fitRef = useFitToScreen()
  const toast = useToast()
  const dialog = useDialog()
  const [slot, setSlot] = useState<OpenSlot | null>(null)
  /** 表示：1週間の一覧 か 1日ずつ組む */
  const [mode, setMode] = useState<'week' | 'day'>('week')
  const [dayIdx, setDayIdx] = useState(0)
  const [busy, setBusy] = useState(false)
  const from = addDays(weekStart, -LOOKBACK_DAYS)
  const to = addDays(weekStart, 5)

  const { data, error, loading, reload } = useLoad(async () => {
    const [avail, assignments, subs, pubs, recruits, absences, fixed] = await Promise.all([
      api.getAvailability(from, to),
      api.getAssignments(from, to),
      api.getSubmissions(weekStart, weekStart),
      api.listPublished(),
      api.recruitAdminList().catch(() => []),
      api.listAbsences().catch((): FixedAbsence[] => []),
      api.listTeacherFixed().catch((): TeacherFixedRow[] => []),
    ])
    return {
      fixed: fixed.filter((f) => f.adopted),
      absences,
      recruits: recruits.filter((r) => r.status === 'open'),
      avail,
      assignments,
      subs,
      published: pubs.find((p) => p.week_start === weekStart) ?? null,
    }
  }, [weekStart])

  const stats = useMemo(() => (data ? computeStats(teachers, data.avail, data.assignments) : new Map()), [data, teachers])

  if (error) return <ErrorBox message={error} onRetry={reload} />
  if (loading && !data) return <Loading />
  if (!data) return null

  const days = weekDates(weekStart)
  const today = todayJST()
  const names = new Map(teachers.map((t) => [t.id, t.name]))
  const weekAvail = data.avail.filter((a) => a.slot_date >= weekStart)
  const weekAssign = data.assignments.filter((a) => a.slot_date >= weekStart)
  const activeCount = teachers.filter((t) => t.active).length
  const open = isWeekOpen(weekStart, settings)
  /** 募集中（急募）の授業か */
  const recruitingOf = (date: string, period: number) =>
    data.recruits.filter((r) => r.slot_date === date && r.period === period).map((r) => r.student_ids ?? [])
  const isRecruiting = (a: { slot_date: string; period: number; student_ids: string[] }) =>
    recruitingOf(a.slot_date, a.period).some((ids) => ids.some((id) => (a.student_ids ?? []).includes(id)))
  const unseen = data.absences.filter((b) => !b.seen)
  const offsAt = (d: string, p: number) => data.absences.filter((b) => b.slot_date === d && b.period === p)
  /** その時限に入れる講師：〇を出した講師と、毎週固定の講師（休みにした日は除く） */
  const okAt = (d: ISODate, p: number) => {
    const off = new Set(offsAt(d, p).map((b) => b.teacher_id))
    const ids = [
      ...weekAvail.filter((a) => a.slot_date === d && a.period === p).map((a) => a.teacher_id),
      ...data.fixed.filter((f) => f.dow === dayOfWeek(d) && f.period === p).map((f) => f.teacher_id),
      ...weekAssign.filter((a) => a.slot_date === d && a.period === p && a.fixed_id && a.teacher_id).map((a) => a.teacher_id!),
    ]
    return [...new Set(ids)].filter((id) => !off.has(id))
  }

  async function seeAbsence(b?: FixedAbsence) {
    try {
      await api.seeAbsences(b ? { teacher_id: b.teacher_id, slot_date: b.slot_date, period: b.period } : undefined)
      onAbsenceSeen()
      reload()
    } catch (e) {
      toast(errorMessage(e), true)
    }
  }

  async function togglePublish() {
    const willPublish = !data!.published
    const ok = willPublish
      ? await dialog.confirm(`${weekLabel(weekStart)} のシフト表を講師に公開しますか？\n（公開後に修正しても、講師の画面にはすぐ反映されます）`, {
          ok: '公開する',
        })
      : await dialog.confirm('公開を取り消して、講師から見えない状態に戻しますか？', { ok: '取り消す', danger: true })
    if (!ok) return
    setBusy(true)
    try {
      await api.setPublished(weekStart, willPublish)
      toast(willPublish ? '公開しました' : '公開を取り消しました')
      reload()
    } catch (e) {
      toast(errorMessage(e), true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="toolbar">
        <div className="row">
          {weekNav}
          <div className="mode-switch" role="tablist" aria-label="表示">
            <button role="tab" aria-selected={mode === 'week'} className={mode === 'week' ? 'on' : ''} onClick={() => setMode('week')}>
              1週間
            </button>
            <button role="tab" aria-selected={mode === 'day'} className={mode === 'day' ? 'on' : ''} onClick={() => setMode('day')}>
              1日ずつ組む
            </button>
          </div>
        </div>
        <div className="row">
          <PdfButton weekStart={weekStart} assignments={weekAssign} teachers={teachers} />
          <button className={`btn ${data.published ? 'danger' : 'primary'}`} onClick={togglePublish} disabled={busy}>
            {data.published ? '公開を取り消す' : '講師に公開する'}
          </button>
        </div>
      </div>

      {unseen.length > 0 && (
        <section className="absence-box" aria-label="いつもの授業のお休み">
          <div className="ab-head">
            <b>いつもの授業のお休み</b>
            <span className="count">{unseen.length}</span>
            <span className="grow" />
            <button className="btn small" onClick={() => seeAbsence()}>
              すべて確認した
            </button>
          </div>
          <ul>
            {unseen.map((b) => (
              <li key={`${b.teacher_id}${b.slot_date}${b.period}`}>
                <button className="link" onClick={() => onWeek(weekStartOf(b.slot_date))}>
                  {formatMD(b.slot_date)} {b.period}限
                </button>
                <b>{names.get(b.teacher_id) ?? '講師'}</b>
                {b.has_students ? (
                  <span className="ab-st">講師未定：{b.students.replace(/\([^)]*\)/g, '') || '生徒あり'}</span>
                ) : (
                  <span className="muted small">生徒なし</span>
                )}
                <span className="grow" />
                <button className="btn small" onClick={() => seeAbsence(b)}>
                  確認した
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="facts">
        {data.published ? <span className="badge ok">公開中</span> : <span className="badge warn">未公開</span>}
        <span>
          提出 <b>{data.subs.length}</b>/{activeCount}人
        </span>
        <span>
          割当 <b>{weekAssign.length}</b>コマ
        </span>
        {open && <span style={{ color: 'var(--red)' }}>講師の提出受付中（締切 {deadlineLabel(weekStart, settings)}）</span>}
      </div>

      {mode === 'day' ? (
        <DayBoard
          days={days}
          day={days[dayIdx] ?? days[0]}
          onDay={(d) => setDayIdx(days.indexOf(d))}
          assignments={weekAssign}
          avail={weekAvail}
          teachers={teachers}
          stats={stats}
          onOpen={setSlot}
          isRecruiting={isRecruiting}
          isClosed={(d) => isClosedDay(d, settings)}
        />
      ) : (
        <>
          <div className="board-wrap">
            <table className="board" ref={fitRef}>
              <thead>
                <tr>
                  <th className="ph" />
                  {days.map((d, i) => (
                    <th key={d} className={[d === today && 'today', isClosedDay(d, settings) && 'closed'].filter(Boolean).join(' ') || undefined}>
                      <button
                        className="day-link"
                        onClick={() => {
                          setDayIdx(i)
                          setMode('day')
                        }}
                      >
                        {DAY_LABELS[i]} {formatMD(d).replace(/\(.\)/, '')}
                        {isClosedDay(d, settings) && <span className="closed-tag">休校</span>}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {PERIODS.map((p) => (
                  <tr key={p.no}>
                    <th className="ph">
                      {p.no}限<span className="t">{p.start}〜</span>
                    </th>
                    {days.map((d) => {
                      if (isClosedDay(d, settings))
                        return (
                          <td key={d} className="closed" aria-label={`${formatMD(d)} ${p.no}限 休校日`}>
                            {p.no === 1 ? '休校日' : ''}
                          </td>
                        )
                      const assigned = weekAssign.filter((a) => a.slot_date === d && a.period === p.no)
                      const availCount = okAt(d, p.no).length
                      return (
                        <td key={d}>
                          <button
                            className={`slot${assigned.length === 0 && availCount === 0 ? ' none' : ''}`}
                            onClick={() => setSlot({ date: d, period: p.no })}
                            aria-label={`${formatMD(d)} ${p.no}限`}
                          >
                            {assigned.map((a) => (
                              <span key={a.id} className="as">
                                <b>
                                  {a.seat != null && <span className="seatno">{a.seat}</span>}
                                  {a.fixed_id && (
                                    <span className="fixmark" title="毎週固定">
                                      固
                                    </span>
                                  )}
                                  {teacherName(a, names) ?? <span className="tbd">{isRecruiting(a) ? '募集中' : '講師未定'}</span>}
                                </b>
                                {a.students ? <span className="st">{a.students.replace(/\([^)]*\)/g, '')}</span> : <span className="stu-tbd">生徒未定</span>}
                              </span>
                            ))}
                            {offsAt(d, p.no).map((b) => (
                              <span key={b.teacher_id} className="offmark">
                                休 {names.get(b.teacher_id)}
                              </span>
                            ))}
                            {availCount > 0 && <span className="okn">〇{availCount}</span>}
                          </button>
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {slot && (
        <SlotModal
          date={slot.date}
          period={slot.period}
          teachers={teachers}
          students={students}
          stats={stats}
          available={okAt(slot.date, slot.period)}
          assignments={weekAssign.filter((a) => a.slot_date === slot.date && a.period === slot.period)}
          start={slot.start}
          recruiting={recruitingOf(slot.date, slot.period)}
          focus={slot.focus}
          onMakeup={onMakeup}
          onClose={() => setSlot(null)}
          onSaved={() => {
            setSlot(null)
            reload()
          }}
        />
      )}
    </>
  )
}

/** 表の行に使える高さ（画面の下端 − 表の上端 − 見出し）を --avail に入れる。上の内容や画面の大きさが変わったら入れ直す */
function useFitToScreen() {
  const [el, setEl] = useState<HTMLTableElement | null>(null)
  useLayoutEffect(() => {
    if (!el) return
    const fit = () => {
      const top = el.getBoundingClientRect().top + window.scrollY
      const head = el.tHead?.offsetHeight ?? 0
      el.style.setProperty('--avail', `${Math.max(0, window.innerHeight - top - head - 12)}px`)
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el.closest('main') ?? document.body)
    window.addEventListener('resize', fit)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', fit)
    }
  }, [el])
  return setEl
}
