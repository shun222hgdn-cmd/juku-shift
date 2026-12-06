import { useEffect, useRef, useState } from 'react'
import { api, type Assignment, type Student, type Teacher } from '../api'
import { Modal, errorMessage, useToast } from '../components/ui'
import { isNeglected, rankCandidates, type TeacherStat } from '../lib/fairness'
import { formatMD, periodLabel, todayJST, type ISODate } from '../lib/dates'
import { SUBJECT_MAX, compareStudents, gradeLabel, subjectsFor } from '../lib/grades'
import { StudentPicker } from './StudentPicker'

const SEATS = Array.from({ length: 12 }, (_, i) => i + 1)

/** 1つの授業（ブース）。講師・座席・生徒のどれから決めてもよく、講師は未定のままでもよい */
interface Lesson {
  key: string
  teacher_id: string | null
  seat: number | null
  student_ids: string[]
  subjects: Record<string, string>
  note: string
}

let seq = 0
const newLesson = (patch: Partial<Lesson> = {}): Lesson => ({ key: `l${++seq}`, teacher_id: null, seat: null, student_ids: [], subjects: {}, note: '', ...patch })

export function SlotModal(props: {
  date: ISODate
  period: number
  teachers: Teacher[]
  students: Student[]
  stats: Map<string, TeacherStat>
  available: string[]
  assignments: Assignment[]
  notes: Map<string, string>
  /** 開いたときに新しい授業を1つ足しておく（1日画面で空いた席や〇を押したとき） */
  start?: { seat?: number; teacher_id?: string }
  /** 開いたときに目立たせる授業（1日画面で入っている授業を押したとき） */
  focus?: { seat?: number; teacher_id?: string }
  onClose: () => void
  onSaved: () => void
}) {
  const { date, period, teachers, students, stats, available, assignments, notes, start, focus, onClose, onSaved } = props
  const toast = useToast()
  const today = todayJST()
  const [showAll, setShowAll] = useState(false)
  const [busy, setBusy] = useState(false)
  const [init] = useState(() => {
    // 削除済みの生徒は外しておく（そのまま保存すると「登録されていない生徒」になるため）
    const known = new Set(students.map((s) => s.id))
    const list = [...assignments]
      .sort((a, b) => (a.seat ?? 99) - (b.seat ?? 99))
      .map((a) =>
        newLesson({ teacher_id: a.teacher_id, seat: a.seat ?? null, student_ids: (a.student_ids ?? []).filter((id) => known.has(id)), subjects: a.subjects ?? {}, note: a.note }),
      )
    let fresh: { key: string; focus: 'students' | 'seat' | 'teacher' } | null = null
    if (start) {
      const l = newLesson({ seat: start.seat ?? null, teacher_id: start.teacher_id ?? null })
      list.push(l)
      fresh = { key: l.key, focus: 'students' }
    }
    const target = focus
      ? list.find((l) => (focus.seat != null && l.seat === focus.seat) || (focus.teacher_id != null && l.teacher_id === focus.teacher_id))?.key ?? null
      : fresh?.key ?? null
    return { list, fresh, target }
  })
  const [lessons, setLessons] = useState<Lesson[]>(init.list)
  /** 追加したばかりの授業（その部分を開いておく） */
  const [fresh, setFresh] = useState(init.fresh)

  const availSet = new Set(available)
  const assignedIds = assignments.map((a) => a.teacher_id).filter((x): x is string => !!x)
  // 〇を出した人（＋すでに割当済みの人）を公平性の順に並べる
  const primary = rankCandidates([...new Set([...available, ...assignedIds])], stats)
  const others = rankCandidates(
    teachers.filter((t) => t.active && !primary.includes(t.id)).map((t) => t.id),
    stats,
  )
  const byId = new Map(teachers.map((t) => [t.id, t]))
  const studentById = new Map(students.map((x) => [x.id, x]))
  const usedTeachers = new Set(lessons.map((l) => l.teacher_id).filter((x): x is string => !!x))

  const update = (key: string, patch: Partial<Lesson>) => setLessons((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)))
  const remove = (key: string) => setLessons((ls) => ls.filter((l) => l.key !== key))
  const add = (patch: Partial<Lesson>, focus: 'students' | 'seat' | 'teacher') => {
    const l = newLesson(patch)
    setLessons((ls) => [...ls, l])
    setFresh({ key: l.key, focus })
  }

  const label = (l: Lesson) => (l.teacher_id ? (byId.get(l.teacher_id)?.name ?? '講師') : l.seat != null ? `座席${l.seat}` : '別の授業')

  async function save() {
    setBusy(true)
    try {
      const items = lessons
        .filter((l) => l.teacher_id || l.student_ids.length > 0)
        .map((l) => ({
          teacher_id: l.teacher_id,
          seat: l.seat,
          student_ids: l.student_ids,
          subjects: Object.fromEntries(l.student_ids.map((sid) => [sid, (l.subjects[sid] ?? '').trim()]).filter(([, v]) => v)),
          note: l.note.trim(),
        }))
      await api.saveSlot(date, period, items)
      toast('保存しました')
      onSaved()
    } catch (e) {
      toast(errorMessage(e), true)
      setBusy(false)
    }
  }

  const valid = lessons.filter((l) => l.teacher_id || l.student_ids.length > 0)
  const teacherCount = valid.filter((l) => l.teacher_id).length
  const studentCount = valid.reduce((n, l) => n + l.student_ids.length, 0)
  const pending = lessons.length - valid.length

  /** ほかの授業に入っている生徒（id → どの授業か） */
  const takenFor = (key: string) => {
    const m = new Map<string, string>()
    for (const l of lessons) if (l.key !== key) for (const sid of l.student_ids) m.set(sid, label(l))
    return m
  }
  /** ほかの授業が使っている座席 */
  const seatsTakenFor = (key: string) => {
    const m = new Map<number, string>()
    for (const l of lessons) if (l.key !== key && l.seat != null) m.set(l.seat, label(l))
    return m
  }
  const freeSeats = SEATS.filter((n) => !lessons.some((l) => l.seat === n))

  const statLine = (id: string) => {
    const s = stats.get(id)
    return `最近4週 ${s ? `${s.assigned}コマ` : '—'}`
  }

  return (
    <Modal
      title={`${formatMD(date)} ${periodLabel(period)}`}
      onClose={onClose}
      footer={
        <>
          <span className="muted grow">
            授業 {valid.length}組（講師 {teacherCount}人／生徒 {studentCount}人）{pending > 0 && <span className="small">・空の授業{pending}組は保存されません</span>}
          </span>
          <button className="btn" onClick={onClose}>キャンセル</button>
          <button className="btn primary" onClick={save} disabled={busy}>{busy ? '保存中…' : '保存'}</button>
        </>
      }
    >
      <div className="add-row">
        <span className="lbl">追加：</span>
        <button type="button" className="btn small" onClick={() => add({}, 'students')}>＋ 生徒から</button>
        <button type="button" className="btn small" disabled={freeSeats.length === 0} onClick={() => add({}, 'seat')}>＋ 座席から</button>
        <button type="button" className="btn small" onClick={() => add({}, 'teacher')}>＋ 講師から</button>
        <span className="hint">講師・座席・生徒はどの順番で決めてもOK。講師は「未定」のままでも保存できます。</span>
      </div>

      {lessons.length === 0 && <p className="empty">まだ授業がありません。上のボタンか、下の講師候補から追加してください。</p>}
      <div className="lessons">
        {lessons.map((l, i) => (
          <LessonCard
            key={l.key}
            index={i + 1}
            lesson={l}
            target={init.target === l.key}
            open={fresh?.key === l.key ? fresh.focus : null}
            teachers={teachers}
            primary={primary}
            others={others}
            usedTeachers={usedTeachers}
            availSet={availSet}
            statLine={statLine}
            students={students}
            studentById={studentById}
            seatsTaken={seatsTakenFor(l.key)}
            studentsTaken={takenFor(l.key)}
            teacherNote={l.teacher_id ? notes.get(l.teacher_id) : undefined}
            onChange={(p) => update(l.key, p)}
            onRemove={() => remove(l.key)}
          />
        ))}
      </div>

      <div className="cand-head">
        <h3>講師候補</h3>
        <span className="hint">上にいるほど、最近の担当が少ない講師です。押すと授業に追加します。</span>
      </div>
      {primary.length === 0 && <p className="muted small">この時限に〇を出した講師はいません。</p>}
      <div className="cand-list">
        {(showAll ? [...primary, ...others] : primary).map((id) => {
          const t = byId.get(id)
          const s = stats.get(id)
          if (!t) return null
          const used = usedTeachers.has(id)
          return (
            <div key={id} className={`cand-row${used ? ' on' : ''}`}>
              <div className="top">
                <span className="name">{t.name}</span>
                <span className="meta">
                  最近4週 {s ? `${s.assigned}コマ担当 / 〇${s.available}` : '—'}・最終 {s?.lastAssigned ? formatMD(s.lastAssigned) : 'なし'}
                </span>
                {!availSet.has(id) && <span className="flag">この時限は〇なし</span>}
                {s && isNeglected(s, today) && <span className="flag">しばらく担当なし</span>}
                {s && s.assigned === 0 && !isNeglected(s, today) && <span className="flag">最近4週 担当0</span>}
                <span className="grow" />
                {used ? (
                  <span className="badge ok">授業に入っています</span>
                ) : (
                  <button type="button" className="btn small" onClick={() => add({ teacher_id: id }, 'students')}>
                    ＋ 追加
                  </button>
                )}
              </div>
              {notes.get(id) && <span className="tnote">講師より：{notes.get(id)}</span>}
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

/** 授業1組ぶん。座席・講師・生徒・科目・メモ */
function LessonCard(props: {
  index: number
  lesson: Lesson
  target?: boolean
  open: 'students' | 'seat' | 'teacher' | null
  teachers: Teacher[]
  primary: string[]
  others: string[]
  usedTeachers: Set<string>
  availSet: Set<string>
  statLine: (id: string) => string
  students: Student[]
  studentById: Map<string, Student>
  seatsTaken: Map<number, string>
  studentsTaken: Map<string, string>
  teacherNote?: string
  onChange: (p: Partial<Lesson>) => void
  onRemove: () => void
}) {
  const { index, lesson: l, target, open, teachers, primary, others, usedTeachers, availSet, statLine, students, studentById, seatsTaken, studentsTaken, teacherNote, onChange, onRemove } = props
  const byId = new Map(teachers.map((t) => [t.id, t]))
  const option = (id: string) => {
    const t = byId.get(id)
    if (!t) return null
    const taken = usedTeachers.has(id) && id !== l.teacher_id
    return (
      <option key={id} value={id} disabled={taken}>
        {t.name}（{statLine(id)}{availSet.has(id) ? '' : '・〇なし'}）{taken ? '…別の授業' : ''}
      </option>
    )
  }
  const empty = !l.teacher_id && l.student_ids.length === 0
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (target) ref.current?.scrollIntoView({ block: 'center' })
  }, [target])

  return (
    <div ref={ref} className={`lesson${empty ? ' empty' : ''}${target ? ' target' : ''}`}>
      <div className="lesson-head">
        <b>授業{index}</b>
        <label className="teacher-pick">
          <span className="lbl">講師</span>
          <select
            value={l.teacher_id ?? ''}
            autoFocus={open === 'teacher'}
            onChange={(e) => onChange({ teacher_id: e.target.value || null })}
            className={l.teacher_id ? '' : 'tbd'}
          >
            <option value="">講師未定</option>
            {primary.length > 0 && <optgroup label="〇を出した講師（最近の担当が少ない順）">{primary.map(option)}</optgroup>}
            {others.length > 0 && <optgroup label="〇を出していない講師">{others.map(option)}</optgroup>}
          </select>
        </label>
        <span className="grow" />
        <button type="button" className="link small" onClick={onRemove}>この授業を消す</button>
      </div>
      {teacherNote && <span className="tnote">講師より：{teacherNote}</span>}
      <div className="fields">
        <SeatPicker value={l.seat} taken={seatsTaken} onChange={(seat) => onChange({ seat })} highlight={open === 'seat'} />
        <StudentPicker students={students} selected={l.student_ids} taken={studentsTaken} onChange={(ids) => onChange({ student_ids: ids })} startOpen={open === 'students' || (open === null && l.student_ids.length === 0 && !!l.teacher_id)} />
        {l.student_ids.length > 0 && (
          <div className="subj-list">
            {l.student_ids
              .map((sid) => studentById.get(sid))
              .filter((x): x is Student => !!x)
              .sort(compareStudents)
              .map((st) => (
                <SubjectRow key={st.id} student={st} value={l.subjects[st.id] ?? ''} onChange={(v) => onChange({ subjects: { ...l.subjects, [st.id]: v } })} />
              ))}
          </div>
        )}
        <input type="text" placeholder="メモ（任意）" value={l.note} maxLength={200} onChange={(e) => onChange({ note: e.target.value })} />
      </div>
    </div>
  )
}

/** 座席 1〜12。ほかの授業が使っている席は選べない。もう一度押すと外す */
function SeatPicker({ value, taken, onChange, highlight }: { value: number | null; taken: Map<number, string>; onChange: (v: number | null) => void; highlight?: boolean }) {
  return (
    <div className={`seat-pick${highlight && value == null ? ' hl' : ''}`}>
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
              title={by ? `${by} が使用中` : undefined}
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
