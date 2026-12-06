import { useMemo, useState, type ReactNode } from 'react'
import { api, type Student, type Teacher } from '../api'
import { ErrorBox, Loading, errorMessage, useDialog, useLoad, useToast } from '../components/ui'
import { PdfButton } from '../components/PdfButton'
import { computeStats } from '../lib/fairness'
import { DAY_LABELS, PERIODS, addDays, deadlineLabel, formatMD, isWeekOpen, todayJST, weekDates, weekLabel, type ISODate, type Settings } from '../lib/dates'
import { SlotModal } from './SlotModal'
import { DayBoard, type OpenSlot } from './DayBoard'
import { teacherName } from '../lib/teacherName'

/** 公平性を見る期間：対象週を含む直近4週 */
const LOOKBACK_DAYS = 21

export function ShiftBoard({ weekStart, weekNav, teachers, students, settings }: { weekStart: ISODate; weekNav: ReactNode; teachers: Teacher[]; students: Student[]; settings: Settings }) {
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
    const [avail, assignments, subs, pubs, recruits] = await Promise.all([
      api.getAvailability(from, to),
      api.getAssignments(from, to),
      api.getSubmissions(weekStart, weekStart),
      api.listPublished(),
      api.recruitAdminList().catch(() => []),
    ])
    return { recruits: recruits.filter((r) => r.status === 'open'), avail, assignments, subs, published: pubs.find((p) => p.week_start === weekStart) ?? null }
  }, [weekStart])

  const stats = useMemo(
    () => (data ? computeStats(teachers, data.avail, data.assignments) : new Map()),
    [data, teachers],
  )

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
  const recruitingOf = (date: string, period: number) => data.recruits.filter((r) => r.slot_date === date && r.period === period).map((r) => r.student_ids ?? [])
  const isRecruiting = (a: { slot_date: string; period: number; student_ids: string[] }) =>
    recruitingOf(a.slot_date, a.period).some((ids) => ids.some((id) => (a.student_ids ?? []).includes(id)))
  const notes = new Map(data.subs.filter((s) => s.note).map((s) => [s.teacher_id, s.note]))

  async function applyFixed() {
    const ok = await dialog.confirm(`${weekLabel(weekStart)} に、生徒の固定授業（生徒と科目）を入れますか？
講師と席は未定で入ります。すでに入っている生徒はそのままです。`, { ok: '入れる' })
    if (!ok) return
    setBusy(true)
    try {
      const n = await api.applyFixed(weekStart)
      toast(n > 0 ? `固定授業を ${n}件 入れました` : '新しく入れる固定授業はありませんでした')
      reload()
    } catch (e) {
      toast(errorMessage(e), true)
    } finally {
      setBusy(false)
    }
  }

  async function togglePublish() {
    const willPublish = !data!.published
    const ok = willPublish
      ? await dialog.confirm(`${weekLabel(weekStart)} のシフト表を講師に公開しますか？\n（公開後に修正しても、講師の画面にはすぐ反映されます）`, { ok: '公開する' })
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
            <button role="tab" aria-selected={mode === 'week'} className={mode === 'week' ? 'on' : ''} onClick={() => setMode('week')}>1週間</button>
            <button role="tab" aria-selected={mode === 'day'} className={mode === 'day' ? 'on' : ''} onClick={() => setMode('day')}>1日ずつ組む</button>
          </div>
        </div>
        <div className="row">
          <button className="btn" onClick={applyFixed} disabled={busy}>固定授業を入れる</button>
          <PdfButton weekStart={weekStart} assignments={weekAssign} teachers={teachers} />
          <button className={`btn ${data.published ? 'danger' : 'primary'}`} onClick={togglePublish} disabled={busy}>
            {data.published ? '公開を取り消す' : '講師に公開する'}
          </button>
        </div>
      </div>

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
          notes={notes}
          onOpen={setSlot}
          isRecruiting={isRecruiting}
        />
      ) : (
      <>
      <div className="board-wrap">
        <table className="board">
          <thead>
            <tr>
              <th className="ph" />
              {days.map((d, i) => (
                <th key={d} className={d === today ? 'today' : undefined}>
                  <button className="day-link" onClick={() => { setDayIdx(i); setMode('day') }}>
                    {DAY_LABELS[i]} {formatMD(d).replace(/\(.\)/, '')}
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
                  const assigned = weekAssign.filter((a) => a.slot_date === d && a.period === p.no)
                  const availCount = weekAvail.filter((a) => a.slot_date === d && a.period === p.no).length
                  return (
                    <td key={d}>
                      <button className={`slot${assigned.length === 0 && availCount === 0 ? ' none' : ''}`} onClick={() => setSlot({ date: d, period: p.no })} aria-label={`${formatMD(d)} ${p.no}限`}>
                        {assigned.map((a) => (
                          <span key={a.id} className="as">
                            <b>
                              {a.seat != null && <span className="seatno">{a.seat}</span>}
                              {teacherName(a, names) ?? <span className="tbd">{isRecruiting(a) ? '募集中' : '講師未定'}</span>}
                            </b>
                            {a.students && <span className="st">{a.students.replace(/\([^)]*\)/g, '')}</span>}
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
          available={weekAvail.filter((a) => a.slot_date === slot.date && a.period === slot.period).map((a) => a.teacher_id)}
          assignments={weekAssign.filter((a) => a.slot_date === slot.date && a.period === slot.period)}
          notes={notes}
          start={slot.start}
          recruiting={recruitingOf(slot.date, slot.period)}
          focus={slot.focus}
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
