import { useMemo, useRef, useState, type ReactNode } from 'react'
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
const CELL_MAX = 4

export function ShiftBoard({ weekStart, weekNav, teachers, students, settings }: { weekStart: ISODate; weekNav: ReactNode; teachers: Teacher[]; students: Student[]; settings: Settings }) {
  const toast = useToast()
  const dialog = useDialog()
  const [slot, setSlot] = useState<{ date: ISODate; period: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const [showAllIdle, setShowAllIdle] = useState(false)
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

  const IDLE_MAX = 8
  const idle = unassignedThisWeek.map((x) => x!)

  return (
    <>
      <div className="toolbar">
        {weekNav}
        <div className="row">
          <PdfButton target={printRef} filename={`シフト表_${weekStart}.pdf`} label="PDF" />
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

      {idle.length > 0 && (
        <div className="notice red">
          <b>〇を出しているのに、この週まだ担当がない講師（{idle.length}人）</b>
          {(showAllIdle ? idle : idle.slice(0, IDLE_MAX)).map((s) => `${s.teacher.name}（最近4週 ${s.assigned}コマ）`).join('、')}
          {idle.length > IDLE_MAX && (
            <>
              {' '}
              <button className="link" onClick={() => setShowAllIdle((v) => !v)}>
                {showAllIdle ? '閉じる' : `ほか${idle.length - IDLE_MAX}人`}
              </button>
            </>
          )}
        </div>
      )}

      <div className="board-wrap">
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
                  {p.no}限<span className="t">{p.start}〜</span>
                </th>
                {days.map((d) => {
                  const assigned = weekAssign.filter((a) => a.slot_date === d && a.period === p.no)
                  const assignedIds = new Set(assigned.map((a) => a.teacher_id))
                  const availCount = weekAvail.filter((a) => a.slot_date === d && a.period === p.no).length
                  const cands = rankCandidates(
                    weekAvail.filter((a) => a.slot_date === d && a.period === p.no && !assignedIds.has(a.teacher_id)).map((a) => a.teacher_id),
                    stats,
                  )
                  const total = assigned.length + cands.length
                  return (
                    <td key={d}>
                      <button className={`slot${total === 0 ? ' none' : ''}`} onClick={() => setSlot({ date: d, period: p.no })} aria-label={`${formatMD(d)} ${p.no}限`}>
                        <span className="cnt">
                          <span>〇{availCount}</span>
                          {assigned.length > 0 && <span className="a">{assigned.length}人</span>}
                        </span>
                        {assigned.map((a) => (
                          <span key={a.id} className="as">
                            <b>{names.get(a.teacher_id)}</b>
                            {a.students && <span className="st">{a.students}</span>}
                          </span>
                        ))}
                        {cands.length > 0 && (
                          <span className="cands">
                            {cands.slice(0, CELL_MAX).map((id) => {
                              const s = stats.get(id)
                              const fresh = s && (s.assigned <= 1 || isNeglected(s, today))
                              return (
                                <span key={id} className={fresh ? 'fresh' : ''}>
                                  {names.get(id)}
                                </span>
                              )
                            })}
                            {cands.length > CELL_MAX && <span className="more">ほか{cands.length - CELL_MAX}人</span>}
                          </span>
                        )}
                      </button>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="legend">
        <span className="k-as">黒線＝割当済み</span>
        <span>灰色＝〇を出した講師（上から優先順）</span>
        <span className="k-fresh">最近担当が少ない講師</span>
      </div>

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
