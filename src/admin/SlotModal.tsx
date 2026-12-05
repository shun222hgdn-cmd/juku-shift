import { useState } from 'react'
import { api, type Assignment, type Student, type Teacher } from '../api'
import { Modal, errorMessage, useToast } from '../components/ui'
import { isNeglected, rankCandidates, type TeacherStat } from '../lib/fairness'
import { formatMD, periodLabel, todayJST, type ISODate } from '../lib/dates'
import { StudentPicker } from './StudentPicker'

interface Row {
  on: boolean
  student_ids: string[]
  note: string
}

export function SlotModal(props: {
  date: ISODate
  period: number
  teachers: Teacher[]
  students: Student[]
  stats: Map<string, TeacherStat>
  available: string[]
  assignments: Assignment[]
  notes: Map<string, string>
  onClose: () => void
  onSaved: () => void
}) {
  const { date, period, teachers, students, stats, available, assignments, notes, onClose, onSaved } = props
  const toast = useToast()
  const today = todayJST()
  const [showAll, setShowAll] = useState(false)
  const [busy, setBusy] = useState(false)
  const [rows, setRows] = useState<Record<string, Row>>(() => {
    const init: Record<string, Row> = {}
    for (const a of assignments) init[a.teacher_id] = { on: true, student_ids: a.student_ids ?? [], note: a.note }
    return init
  })

  const availSet = new Set(available)
  const assignedIds = assignments.map((a) => a.teacher_id)
  // 〇を出した人（＋すでに割当済みの人）を公平性の順に並べる
  const primary = rankCandidates([...new Set([...available, ...assignedIds])], stats)
  const others = rankCandidates(
    teachers.filter((t) => t.active && !primary.includes(t.id)).map((t) => t.id),
    stats,
  )
  const list = showAll ? [...primary, ...others] : primary
  const byId = new Map(teachers.map((t) => [t.id, t]))

  const set = (id: string, patch: Partial<Row>) =>
    setRows((r) => ({ ...r, [id]: { ...(r[id] ?? { on: false, student_ids: [], note: '' }), ...patch } }))

  async function save() {
    setBusy(true)
    try {
      const items = Object.entries(rows)
        .filter(([, r]) => r.on)
        .map(([teacher_id, r]) => ({ teacher_id, student_ids: r.student_ids, note: r.note.trim() }))
      await api.saveSlot(date, period, items)
      toast('保存しました')
      onSaved()
    } catch (e) {
      toast(errorMessage(e), true)
      setBusy(false)
    }
  }

  const count = Object.values(rows).filter((r) => r.on).length
  const studentCount = Object.values(rows).filter((r) => r.on).reduce((n, r) => n + r.student_ids.length, 0)
  /** その講師以外が担当している生徒（id → 講師名） */
  const takenFor = (teacherId: string) => {
    const m = new Map<string, string>()
    for (const [tid, r] of Object.entries(rows)) {
      if (tid === teacherId || !r.on) continue
      for (const sid of r.student_ids) m.set(sid, byId.get(tid)?.name ?? '他の講師')
    }
    return m
  }

  return (
    <Modal
      title={`${formatMD(date)} ${periodLabel(period)}`}
      onClose={onClose}
      footer={
        <>
          <span className="muted grow">講師 {count}人・生徒 {studentCount}人</span>
          <button className="btn" onClick={onClose}>キャンセル</button>
          <button className="btn primary" onClick={save} disabled={busy}>{busy ? '保存中…' : '保存'}</button>
        </>
      }
    >
      <p className="muted small" style={{ marginBottom: 10 }}>
        上から「直近4週の割当が少ない → 〇に対する充足率が低い → 最後に入った日が古い」順に並んでいます。
      </p>
      {primary.length === 0 && <p className="empty">この時限に〇を出した講師はいません。</p>}
      <div className="cand-list">
        {list.map((id) => {
          const t = byId.get(id)
          const s = stats.get(id)
          const r = rows[id]
          if (!t) return null
          return (
            <div key={id} className={`cand-row${r?.on ? ' on' : ''}`}>
              <label className="top">
                <input type="checkbox" checked={!!r?.on} onChange={(e) => set(id, { on: e.target.checked })} />
                <span className="name">{t.name}</span>
                {!availSet.has(id) && <span className="badge danger">〇なし</span>}
                {s && (
                  <span className="badge">
                    直近4週 {s.assigned}/{s.available}コマ
                  </span>
                )}
                {s && isNeglected(s, today) && <span className="badge warn">しばらく入っていない</span>}
                {s && s.assigned === 0 && !isNeglected(s, today) && <span className="badge warn">割当0</span>}
                <span className="muted small">最終 {s?.lastAssigned ? formatMD(s.lastAssigned) : 'なし'}</span>
              </label>
              {notes.get(id) && <span className="muted small">講師メモ：{notes.get(id)}</span>}
              {r?.on && (
                <div className="fields">
                  <StudentPicker students={students} selected={r.student_ids} taken={takenFor(id)} onChange={(ids) => set(id, { student_ids: ids })} />
                  <input type="text" placeholder="メモ（科目など）" value={r.note} maxLength={200} onChange={(e) => set(id, { note: e.target.value })} />
                </div>
              )}
            </div>
          )
        })}
      </div>
      {others.length > 0 && (
        <button className="link" style={{ marginTop: 12 }} onClick={() => setShowAll((v) => !v)}>
          {showAll ? '〇を出した講師だけ表示' : `〇を出していない講師も表示（${others.length}人）`}
        </button>
      )}
    </Modal>
  )
}
