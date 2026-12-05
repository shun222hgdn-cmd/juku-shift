import { useMemo, useRef, useState } from 'react'
import { api, type Student, type Teacher } from '../api'
import { ScheduleTable } from '../components/ScheduleTable'
import { ErrorBox, Loading, errorMessage, useDialog, useLoad, useToast } from '../components/ui'
import { PdfButton } from '../components/PdfButton'
import { computeStats, isNeglected, rankCandidates } from '../lib/fairness'
import { DAY_LABELS, PERIODS, addDays, deadlineLabel, formatMD, isWeekOpen, todayJST, weekDates, weekLabel, type ISODate, type Settings } from '../lib/dates'
import { SlotModal } from './SlotModal'

/** 公平性を見る期間：対象週を含む直近4週 */
const LOOKBACK_DAYS = 21
/** 1マスに表示する候補の最大人数（おすすめ順の上位だけ見せる） */
const CELL_MAX = 6

export function ShiftBoard({ weekStart, teachers, students, settings }: { weekStart: ISODate; teachers: Teacher[]; students: Student[]; settings: Settings }) {
  const toast = useToast()
  const dialog = useDialog()
  const [slot, setSlot] = useState<{ date: ISODate; period: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const printRef = useRef<HTMLDivElement>(null)
  const from = addDays(weekStart, -LOOKBACK_DAYS)
  const to = addDays(weekStart, 5)

  const { data, error, loading, reload } = useLoad(async () => {
    const [avail, assignments, subs, pubs] = await Promise.all([
      api.getAvailability(from, to),
      api.getAssignments(from, to),
      api.getSubmissions(weekStart, weekStart),
      api.listPublished(),
    ])
    return { avail, assignments, subs, published: pubs.find((p) => p.week_start === weekStart) ?? null }
  }, [weekStart])

  const stats = useMemo(
    () => (data ? computeStats(teachers, data.avail, data.assignments) : new Map()),
    [data, teachers],
  )

  if (error) return <ErrorBox message={error} onRetry={reload} />
  if (loading && !data) return <Loading />
  if (!data) return null

  const today = todayJST()
  const days = weekDates(weekStart)
  const names = new Map(teachers.map((t) => [t.id, t.name]))
  const weekAvail = data.avail.filter((a) => a.slot_date >= weekStart)
  const weekAssign = data.assignments.filter((a) => a.slot_date >= weekStart)
  const activeCount = teachers.filter((t) => t.active).length
  const open = isWeekOpen(weekStart, settings)

  // その週に〇を出したのに、まだ1コマも割り当てていない講師
  const weekAssignedIds = new Set(weekAssign.map((a) => a.teacher_id))
  const unassignedThisWeek = [...new Set(weekAvail.map((a) => a.teacher_id))]
    .filter((id) => !weekAssignedIds.has(id))
    .map((id) => stats.get(id))
    .filter(Boolean)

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
      <section className="card">
        <div className="row between">
          <div className="row">
            {data.published ? <span className="badge ok">公開中</span> : <span className="badge warn">未公開</span>}
            <span className="badge">提出 {data.subs.length}/{activeCount}人</span>
            <span className="badge">割当 {weekAssign.length}コマ</span>
            {open && <span className="badge danger">講師の提出受付中（締切 {deadlineLabel(weekStart, settings)}）</span>}
          </div>
          <div className="row">
            <PdfButton target={printRef} filename={`シフト表_${weekStart}.pdf`} label="PDF出力" />
            <button className={`btn ${data.published ? 'danger' : 'primary'}`} onClick={togglePublish} disabled={busy}>
              {data.published ? '公開を取り消す' : '講師に公開する'}
            </button>
          </div>
        </div>
        <p className="muted small">
          マスをクリックして講師を割り当てます。灰色の名前＝その時限に〇を出した講師、
          <span className="chip cand fresh">黄色</span>＝直近4週で割当が少ない講師（優先候補）。
        </p>
        {unassignedThisWeek.length > 0 && (
          <div className="notice small">
            <b>〇を出しているのに今週まだ0コマの講師：</b>
            {unassignedThisWeek.map((s) => `${s!.teacher.name}（直近${s!.assigned}コマ）`).join('、')}
          </div>
        )}
      </section>

      <section className="card table-wrap">
        <table className="board">
          <thead>
            <tr>
              <th className="ph" />
              {days.map((d, i) => (
                <th key={d}>
                  {DAY_LABELS[i]} {formatMD(d).replace(/\(.\)/, '')}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {PERIODS.map((p) => (
              <tr key={p.no}>
                <th className="ph">
                  {p.no}限<span className="t">{p.start}〜{p.end}</span>
                </th>
                {days.map((d) => {
                  const assigned = weekAssign.filter((a) => a.slot_date === d && a.period === p.no)
                  const assignedIds = new Set(assigned.map((a) => a.teacher_id))
                  const cands = rankCandidates(
                    weekAvail.filter((a) => a.slot_date === d && a.period === p.no && !assignedIds.has(a.teacher_id)).map((a) => a.teacher_id),
                    stats,
                  )
                  const total = assigned.length + cands.length
                  return (
                    <td key={d}>
                      <button className={`slot${total === 0 ? ' none' : ''}`} onClick={() => setSlot({ date: d, period: p.no })}>
                        <span className="cnt">
                          <span>〇{weekAvail.filter((a) => a.slot_date === d && a.period === p.no).length}</span>
                          {assigned.length > 0 && <span>割当{assigned.length}</span>}
                        </span>
                        {assigned.map((a) => (
                          <span key={a.id} className="chip assigned">
                            {names.get(a.teacher_id)}
                            {a.students && <span className="st">：{a.students}</span>}
                          </span>
                        ))}
                        <span>
                          {cands.slice(0, CELL_MAX).map((id) => {
                            const s = stats.get(id)
                            const fresh = s && (s.assigned <= 1 || isNeglected(s, today))
                            return (
                              <span key={id} className={`chip cand${fresh ? ' fresh' : ''}`}>
                                {names.get(id)}
                              </span>
                            )
                          })}
                          {cands.length > CELL_MAX && <span className="chip cand">+{cands.length - CELL_MAX}人</span>}
                        </span>
                      </button>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {/* PDF 用（画面外に置いて画像化する） */}
      <div style={{ position: 'fixed', left: -10000, top: 0, width: 1120 }} aria-hidden>
        <ScheduleTable ref={printRef} weekStart={weekStart} assignments={weekAssign} teachers={teachers} subtitle={`作成 ${new Date().toLocaleDateString('ja-JP')}`} />
      </div>

      {slot && (
        <SlotModal
          date={slot.date}
          period={slot.period}
          teachers={teachers}
          students={students}
          stats={stats}
          available={weekAvail.filter((a) => a.slot_date === slot.date && a.period === slot.period).map((a) => a.teacher_id)}
          assignments={weekAssign.filter((a) => a.slot_date === slot.date && a.period === slot.period)}
          notes={new Map(data.subs.filter((s) => s.note).map((s) => [s.teacher_id, s.note]))}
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
