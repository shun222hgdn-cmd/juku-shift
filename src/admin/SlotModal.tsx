import { useState } from 'react'
import { api, type Assignment, type Student, type Teacher } from '../api'
import { Modal, errorMessage, useToast } from '../components/ui'
import { isNeglected, rankCandidates, type TeacherStat } from '../lib/fairness'
import { formatMD, periodLabel, todayJST, type ISODate } from '../lib/dates'
import { SUBJECT_MAX, compareStudents, gradeLabel, subjectsFor } from '../lib/grades'
import { StudentPicker } from './StudentPicker'

const SEATS = Array.from({ length: 12 }, (_, i) => i + 1)

interface Row {
  on: boolean
  seat: number | null
  student_ids: string[]
  subjects: Record<string, string>
  note: string
}

const EMPTY: Row = { on: false, seat: null, student_ids: [], subjects: {}, note: '' }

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
    // 削除済みの生徒は外しておく（そのまま保存すると「登録されていない生徒」になるため）
    const known = new Set(students.map((s) => s.id))
    for (const a of assignments) init[a.teacher_id] = { on: true, seat: a.seat ?? null, student_ids: (a.student_ids ?? []).filter((id) => known.has(id)), subjects: a.subjects ?? {}, note: a.note }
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
    setRows((r) => ({ ...r, [id]: { ...(r[id] ?? EMPTY), ...patch } }))

  async function save() {
    setBusy(true)
    try {
      const items = Object.entries(rows)
        .filter(([, r]) => r.on)
        .map(([teacher_id, r]) => ({
          teacher_id,
          seat: r.seat,
          student_ids: r.student_ids,
          subjects: Object.fromEntries(r.student_ids.map((sid) => [sid, (r.subjects[sid] ?? '').trim()]).filter(([, v]) => v)),
          note: r.note.trim(),
        }))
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

  /** その講師以外が使っている座席（座席 → 講師名） */
  const seatsTakenFor = (teacherId: string) => {
    const m = new Map<number, string>()
    for (const [tid, r] of Object.entries(rows)) if (tid !== teacherId && r.on && r.seat != null) m.set(r.seat, byId.get(tid)?.name ?? '他の講師')
    return m
  }
  const studentById = new Map(students.map((x) => [x.id, x]))

  return (
    <Modal
      title={`${formatMD(date)} ${periodLabel(period)}`}
      onClose={onClose}
      footer={
        <>
          <span className="muted grow">講師 {count}人／生徒 {studentCount}人</span>
          <button className="btn" onClick={onClose}>キャンセル</button>
          <button className="btn primary" onClick={save} disabled={busy}>{busy ? '保存中…' : '保存'}</button>
        </>
      }
    >
      <p className="hint" style={{ marginBottom: 8 }}>上にいるほど、最近の担当が少ない講師です。</p>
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
                <span className="meta">
                  最近4週 {s ? `${s.assigned}コマ担当 / 〇${s.available}` : '—'}・最終 {s?.lastAssigned ? formatMD(s.lastAssigned) : 'なし'}
                </span>
                {!availSet.has(id) && <span className="flag">この時限は〇なし</span>}
                {s && isNeglected(s, today) && <span className="flag">しばらく担当なし</span>}
                {s && s.assigned === 0 && !isNeglected(s, today) && <span className="flag">最近4週 担当0</span>}
              </label>
              {notes.get(id) && <span className="tnote">講師より：{notes.get(id)}</span>}
              {r?.on && (
                <div className="fields">
                  <SeatPicker value={r.seat} taken={seatsTakenFor(id)} onChange={(seat) => set(id, { seat })} />
                  <StudentPicker students={students} selected={r.student_ids} taken={takenFor(id)} onChange={(ids) => set(id, { student_ids: ids })} />
                  {r.student_ids.length > 0 && (
                    <div className="subj-list">
                      {r.student_ids
                        .map((sid) => studentById.get(sid))
                        .filter((x): x is Student => !!x)
                        .sort(compareStudents)
                        .map((st) => (
                          <SubjectRow
                            key={st.id}
                            student={st}
                            value={r.subjects[st.id] ?? ''}
                            onChange={(v) => set(id, { subjects: { ...r.subjects, [st.id]: v } })}
                          />
                        ))}
                    </div>
                  )}
                  <input type="text" placeholder="メモ（任意）" value={r.note} maxLength={200} onChange={(e) => set(id, { note: e.target.value })} />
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

/** 座席 1〜12。ほかの講師が使っている席は選べない。もう一度押すと外す */
function SeatPicker({ value, taken, onChange }: { value: number | null; taken: Map<number, string>; onChange: (v: number | null) => void }) {
  return (
    <div className="seat-pick">
      <span className="lbl">座席</span>
      <div className="seats">
        {SEATS.map((n) => {
          const by = taken.get(n)
          return (
            <button
              key={n}
              type="button"
              className={`seat${value === n ? ' on' : ''}`}
              disabled={!!by}
              title={by ? `${by} さんが使用中` : undefined}
              onClick={() => onChange(value === n ? null : n)}
            >
              {n}
            </button>
          )
        })}
      </div>
      {value == null && <span className="lbl">未定</span>}
    </div>
  )
}

/** 生徒1人ぶんの科目。よく使う科目は押すだけ、それ以外は書き込む（どちらも任意） */
function SubjectRow({ student, value, onChange }: { student: Student; value: string; onChange: (v: string) => void }) {
  const presets = subjectsFor(student.grade)
  return (
    <div className="subj-row">
      <span className="who">
        {student.name}
        <small>{gradeLabel(student.grade)}</small>
      </span>
      <span className="subj-btns">
        {presets.map((sub) => (
          <button key={sub} type="button" className={`subj${value === sub ? ' on' : ''}`} onClick={() => onChange(value === sub ? '' : sub)}>
            {sub}
          </button>
        ))}
        <input
          type="text"
          className="subj-free"
          value={presets.includes(value) ? '' : value}
          maxLength={SUBJECT_MAX}
          placeholder="科目を書く"
          onChange={(e) => onChange(e.target.value)}
          aria-label={`${student.name} の科目`}
        />
      </span>
    </div>
  )
}
