import { useEffect, useRef, useState } from 'react'
import { api, type Assignment, type Guest, type NewMakeup, type Student, type Teacher } from '../api'
import { Modal, errorMessage, useDialog, useToast } from '../components/ui'
import { isNeglected, rankCandidates, type TeacherStat } from '../lib/fairness'
import { DAY_LABELS, dayOfWeek, diffDays, formatMD, periodLabel, todayJST, type ISODate } from '../lib/dates'
import { compareStudents, gradeLabel } from '../lib/grades'
import { SubjectSelect } from '../components/grade'
import { StudentPicker } from './StudentPicker'

/** この日数以内の授業で講師を変えるときは、直前の変更として確認する */
const SHORT_NOTICE_DAYS = 5
/** 終わった授業は、この日数以内なら振替へ移せる */
const MAKEUP_DAYS = 7
const SEATS = Array.from({ length: 12 }, (_, i) => i + 1)
const GRADES = Array.from({ length: 12 }, (_, i) => i + 1)

/** 1つの授業。講師・席・生徒はどれからでも、どれか1つだけでも入れられる */
interface Lesson {
  key: string
  teacher_id: string | null
  /** 登録していない講師（手入力） */
  teacher_name: string
  seat: number | null
  student_ids: string[]
  subjects: Record<string, string>
  /** 講習で来ている生徒の id */
  koshu: string[]
  /** 登録していない生徒（手入力） */
  guests: Guest[]
  note: string
  /** 毎週固定の授業なら、その固定の id */
  fixed_id: string | null
}

let seq = 0
const newLesson = (patch: Partial<Lesson> = {}): Lesson => ({
  key: `l${++seq}`,
  teacher_id: null,
  teacher_name: '',
  seat: null,
  student_ids: [],
  subjects: {},
  koshu: [],
  guests: [],
  note: '',
  fixed_id: null,
  ...patch,
})
const isBlank = (l: Lesson) =>
  !l.teacher_id && !l.teacher_name.trim() && l.seat == null && l.student_ids.length === 0 && l.guests.length === 0 && !l.note.trim()
/** 生徒（登録・手入力）が1人以上いる */
const hasStudents = (l: Lesson) => l.student_ids.length > 0 || l.guests.some((g) => g.name.trim())

export function SlotModal(props: {
  date: ISODate
  period: number
  teachers: Teacher[]
  students: Student[]
  stats: Map<string, TeacherStat>
  available: string[]
  assignments: Assignment[]
  /** 開いたときに新しい授業を1つ足しておく（1日画面で空いた席や〇を押したとき） */
  start?: { seat?: number; teacher_id?: string }
  /** この時限で募集中（急募）の授業の生徒 */
  recruiting?: string[][]
  /** 開いたときに目立たせる授業（1日画面で入っている授業を押したとき） */
  focus?: { seat?: number; teacher_id?: string }
  onClose: () => void
  onSaved: () => void
  /** 振替リストに入れたとき */
  onMakeup?: () => void
}) {
  const { onMakeup, date, period, teachers, students, stats, available, assignments, start, focus, recruiting = [], onClose, onSaved } = props
  const toast = useToast()
  const dialog = useDialog()
  const today = todayJST()
  const [busy, setBusy] = useState(false)
  const [init] = useState(() => {
    // 削除済みの生徒は外しておく（そのまま保存すると「登録されていない生徒」になるため）
    const known = new Set(students.map((s) => s.id))
    const list = [...assignments]
      .sort((a, b) => (a.seat ?? 99) - (b.seat ?? 99))
      .map((a) =>
        newLesson({
          teacher_id: a.teacher_id,
          teacher_name: a.teacher_id ? '' : (a.teacher_name ?? ''),
          seat: a.seat ?? null,
          student_ids: (a.student_ids ?? []).filter((id) => known.has(id)),
          subjects: a.subjects ?? {},
          koshu: a.koshu ?? [],
          guests: a.guests ?? [],
          note: a.note,
          fixed_id: a.fixed_id ?? null,
        }),
      )
    let target: string | null = null
    if (start || list.length === 0) {
      const l = newLesson({ seat: start?.seat ?? null, teacher_id: start?.teacher_id ?? null })
      list.push(l)
      if (start) target = l.key
    } else if (focus) {
      target = list.find((l) => (focus.seat != null && l.seat === focus.seat) || (focus.teacher_id != null && l.teacher_id === focus.teacher_id))?.key ?? null
    }
    return { list, target }
  })
  const [lessons, setLessons] = useState<Lesson[]>(init.list)

  const availSet = new Set(available)
  const assignedIds = assignments.map((a) => a.teacher_id).filter((x): x is string => !!x)
  const primary = rankCandidates([...new Set([...available, ...assignedIds])], stats)
  const byId = new Map(teachers.map((t) => [t.id, t]))
  const studentById = new Map(students.map((x) => [x.id, x]))
  const usedTeachers = new Set(lessons.map((l) => l.teacher_id).filter((x): x is string => !!x))

  const update = (key: string, patch: Partial<Lesson>) => setLessons((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)))
  const remove = (key: string) => setLessons((ls) => ls.filter((l) => l.key !== key))
  /** 生徒を選ぶ／外す。ほかの授業に入っている生徒なら、科目ごとこちらへ移す（移したあと空になった授業は消す） */
  const toggleStudent = (key: string, sid: string) =>
    setLessons((ls) => {
      const here = ls.find((l) => l.key === key)
      if (!here) return ls
      if (here.student_ids.includes(sid)) return ls.map((l) => (l.key === key ? { ...l, student_ids: l.student_ids.filter((x) => x !== sid) } : l))
      const from = ls.find((l) => l.student_ids.includes(sid))
      const subject = from?.subjects[sid]
      return ls
        .map((l) => {
          if (l.key === key)
            return {
              ...l,
              student_ids: [...l.student_ids, sid],
              subjects: subject ? { ...l.subjects, [sid]: subject } : l.subjects,
              koshu: from?.koshu.includes(sid) ? [...l.koshu, sid] : l.koshu,
            }
          if (l === from) return { ...l, student_ids: l.student_ids.filter((x) => x !== sid) }
          return l
        })
        .filter((l) => l.key !== from?.key || !isBlank(l))
    })
  /** 〇の講師を押したとき：講師がまだ決まっていない授業があればそこへ、なければ新しい授業に */
  const putTeacher = (id: string) =>
    setLessons((ls) => {
      const i = ls.findIndex((l) => !l.teacher_id && !l.teacher_name.trim())
      return i >= 0 ? ls.map((l, j) => (j === i ? { ...l, teacher_id: id } : l)) : [...ls, newLesson({ teacher_id: id })]
    })

  const label = (l: Lesson) =>
    l.teacher_id ? (byId.get(l.teacher_id)?.name ?? '講師') : l.teacher_name.trim() ? l.teacher_name.trim() : l.seat != null ? `席${l.seat}` : '別の授業'

  function buildItems(list: Lesson[]) {
    // 手入力の名前が登録講師と同じなら、その講師として保存する
    const byName = new Map(teachers.map((t) => [t.name.replace(/\s/g, ''), t.id]))
    return list
      .map((l) => {
        const typed = l.teacher_id ? '' : l.teacher_name.trim()
        const hit = typed ? byName.get(typed.replace(/\s/g, '')) : undefined
        return hit && !usedTeachers.has(hit) ? { ...l, teacher_id: hit, teacher_name: '' } : { ...l, teacher_name: typed }
      })
      .map((l) => ({
        ...l,
        guests: l.guests.map((g) => ({ name: g.name.trim(), grade: g.grade ?? null, subject: g.subject.trim(), koshu: !!g.koshu })).filter((g) => g.name),
      }))
      .filter((l) => l.teacher_id || l.teacher_name || l.student_ids.length > 0 || l.guests.length > 0)
      .map((l) => ({
        teacher_id: l.teacher_id,
        teacher_name: l.teacher_name,
        guests: l.guests,
        seat: l.seat,
        student_ids: l.student_ids,
        subjects: Object.fromEntries(l.student_ids.map((sid) => [sid, (l.subjects[sid] ?? '').trim()]).filter(([, v]) => v)),
        koshu: l.koshu.filter((sid) => l.student_ids.includes(sid)),
        note: l.note.trim(),
        fixed_id: l.fixed_id,
      }))
  }

  /** 講師の顔ぶれの変化（追加・外す）。生徒や席だけの変更は含めない */
  function teacherChanges(items: ReturnType<typeof buildItems>) {
    const nameOf = (id: string | null, typed?: string) => (id ? (byId.get(id)?.name ?? '講師') : (typed ?? '').trim())
    const before = assignments.map((a) => nameOf(a.teacher_id, a.teacher_name)).filter(Boolean)
    const after = items.map((i) => nameOf(i.teacher_id, i.teacher_name)).filter(Boolean)
    const minus = (xs: string[], ys: string[]) => {
      const rest = [...ys]
      return xs.filter((x) => {
        const i = rest.indexOf(x)
        if (i < 0) return true
        rest.splice(i, 1)
        return false
      })
    }
    return { added: minus(after, before), removed: minus(before, after) }
  }

  async function save() {
    const items = buildItems(lessons)
    const daysLeft = diffDays(date, today)
    if (daysLeft >= 0 && daysLeft <= SHORT_NOTICE_DAYS) {
      const { added, removed } = teacherChanges(items)
      if (added.length || removed.length) {
        const ok = await dialog.confirm(
          <div className="late-warn">
            <p className="late-head">⚠ 直前の変更です</p>
            <p>
              {formatMD(date)} {period}限は{daysLeft === 0 ? '今日' : daysLeft === 1 ? '明日' : `${daysLeft}日後`}の授業です。
            </p>
            <ul>
              {added.map((n, i) => (
                <li key={`a${i}`} className="add">
                  ＋ {n} 先生を入れる
                </li>
              ))}
              {removed.map((n, i) => (
                <li key={`r${i}`} className="rm">
                  − {n} 先生を外す
                </li>
              ))}
            </ul>
            <p className="late-q">直前の変更ですが、先生側には許可をとりましたか？</p>
          </div>,
          { ok: '許可をとった・保存する', danger: true },
        )
        if (!ok) return
      }
    }
    setBusy(true)
    try {
      await api.saveSlot(date, period, items)
      toast('保存しました')
      onSaved()
    } catch (e) {
      toast(errorMessage(e), true)
      setBusy(false)
    }
  }

  /** この授業を毎週固定する（この時限の変更もいっしょに保存） */
  async function fix(l: Lesson) {
    if (!l.teacher_id && !l.teacher_name.trim() && !hasStudents(l)) {
      toast('講師か生徒を入れてから固定してください', true)
      return
    }
    const ok = await dialog.confirm(
      `この授業を毎週固定しますか？
毎週${DAY_LABELS[dayOfWeek(date) - 1]}曜${period}限に、同じ講師・生徒・科目・席で自動で入ります。
（この時限の変更もいっしょに保存します）`,
      { ok: '毎週固定する' },
    )
    if (!ok) return
    setBusy(true)
    try {
      const id = crypto.randomUUID()
      const n = await api.fixLesson(date, period, buildItems(lessons.map((x) => (x.key === l.key ? { ...x, fixed_id: id } : x))), id)
      toast(`毎週固定しました${n ? `（先の週に${n}コマ入れました）` : ''}`)
      onSaved()
    } catch (e) {
      toast(errorMessage(e), true)
      setBusy(false)
    }
  }

  async function unfix(l: Lesson) {
    if (!l.fixed_id) return
    const ok = await dialog.confirm(
      `毎週の固定をやめますか？
${formatMD(date)}より後の週に入っている、この固定の授業も消えます。`,
      { ok: '固定をやめる', danger: true },
    )
    if (!ok) return
    setBusy(true)
    try {
      const n = await api.unfixLesson(l.fixed_id, date)
      toast(`固定をやめました${n ? `（先の週の${n}コマを消しました）` : ''}`)
      onSaved()
    } catch (e) {
      toast(errorMessage(e), true)
      setBusy(false)
    }
  }

  /** この授業の生徒を振替リストに入れる（同じ日・時限・生徒がすでにあれば入れない） */
  async function toMakeup(l: Lesson) {
    const teacher = l.teacher_id ? (byId.get(l.teacher_id)?.name ?? '') : l.teacher_name.trim()
    const items: NewMakeup[] = [
      ...l.student_ids
        .map((sid) => studentById.get(sid))
        .filter((s): s is Student => !!s)
        .map((s) => ({
          slot_date: date,
          period,
          teacher_name: teacher,
          student_id: s.id,
          student_name: s.name,
          grade: s.grade,
          subject: (l.subjects[s.id] ?? '').trim(),
        })),
      ...l.guests
        .filter((g) => g.name.trim())
        .map((g) => ({
          slot_date: date,
          period,
          teacher_name: teacher,
          student_id: null,
          student_name: g.name.trim(),
          grade: g.grade ?? null,
          subject: g.subject.trim(),
        })),
    ]
    if (items.length === 0) return
    const who = items.map((m) => `${m.student_name}（${[m.grade ? gradeLabel(m.grade) : '', m.subject].filter(Boolean).join('・') || '科目なし'}）`).join('\n')
    if (
      !(await dialog.confirm(`${formatMD(date)} ${period}限・${teacher ? `${teacher} 先生` : '講師未定'}の授業\n\n${who}\n\nを振替リストに入れます。`, {
        ok: '振替に入れる',
      }))
    )
      return
    setBusy(true)
    try {
      const have = await api.listMakeups()
      const fresh = items.filter(
        (m) =>
          !have.some(
            (h) => h.slot_date === m.slot_date && h.period === m.period && h.student_name === m.student_name && (h.student_id ?? null) === m.student_id,
          ),
      )
      await api.addMakeups(fresh)
      onMakeup?.()
      toast(fresh.length ? `振替リストに${fresh.length}人入れました` : 'すでに振替リストに入っています')
    } catch (e) {
      toast(errorMessage(e), true)
    } finally {
      setBusy(false)
    }
  }

  const takenFor = (key: string) => {
    const m = new Map<string, string>()
    for (const l of lessons) if (l.key !== key) for (const sid of l.student_ids) m.set(sid, label(l))
    return m
  }
  const seatsTakenFor = (key: string) => {
    const m = new Map<number, string>()
    for (const l of lessons) if (l.key !== key && l.seat != null) m.set(l.seat, label(l))
    return m
  }
  const freeCands = primary.filter((id) => availSet.has(id) && !usedTeachers.has(id))

  return (
    <Modal
      title={`${formatMD(date)} ${periodLabel(period)}`}
      wide
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            キャンセル
          </button>
          <button className="btn primary" onClick={save} disabled={busy}>
            {busy ? '保存中…' : '保存'}
          </button>
        </>
      }
    >
      <div className="lessons">
        {lessons.map((l) => (
          <LessonRow
            key={l.key}
            lesson={l}
            target={init.target === l.key}
            primary={primary}
            avail={availSet}
            byId={byId}
            usedTeachers={usedTeachers}
            students={students}
            studentById={studentById}
            seatsTaken={seatsTakenFor(l.key)}
            studentsTaken={takenFor(l.key)}
            onChange={(p) => update(l.key, p)}
            onToggleStudent={(sid) => toggleStudent(l.key, sid)}
            onRemove={() => remove(l.key)}
            busy={busy}
            onFix={() => (l.fixed_id ? unfix(l) : fix(l))}
            onMakeup={diffDays(date, today) >= -MAKEUP_DAYS && hasStudents(l) ? () => toMakeup(l) : undefined}
            recruitOpen={l.student_ids.length > 0 && recruiting.some((ids) => ids.some((id) => l.student_ids.includes(id)))}
            canRecruit={l.student_ids.length > 0 && assignments.some((a) => l.student_ids.every((id) => (a.student_ids ?? []).includes(id)))}
            onRecruit={async (note) => {
              try {
                await api.recruitCreate(date, period, l.student_ids, note)
                toast('募集を出しました。「急募」から連絡文をコピーできます')
                onSaved()
              } catch (e) {
                toast(errorMessage(e), true)
              }
            }}
          />
        ))}
        <button type="button" className="add-lesson" onClick={() => setLessons((ls) => (ls.some(isBlank) ? ls : [...ls, newLesson()]))}>
          ＋ 授業を追加
        </button>
      </div>

      {freeCands.length > 0 && (
        <div className="quick">
          <span className="lbl">〇の講師</span>
          {freeCands.map((id) => {
            const s = stats.get(id)
            const fresh = s && (s.assigned <= 1 || isNeglected(s, today))
            return (
              <button
                key={id}
                type="button"
                className={`q-chip${fresh ? ' fresh' : ''}`}
                onClick={() => putTeacher(id)}
                title={`最近4週 ${s?.assigned ?? 0}コマ`}
              >
                {byId.get(id)?.name}
                <small>{s?.assigned ?? 0}</small>
              </button>
            )
          })}
        </div>
      )}
    </Modal>
  )
}

/** 授業1つ：講師・席・生徒（科目）・メモ。どれも空でよい */
function LessonRow(props: {
  lesson: Lesson
  target: boolean
  primary: string[]
  avail: Set<string>
  byId: Map<string, Teacher>
  usedTeachers: Set<string>
  students: Student[]
  studentById: Map<string, Student>
  seatsTaken: Map<number, string>
  studentsTaken: Map<string, string>
  onChange: (p: Partial<Lesson>) => void
  onToggleStudent: (sid: string) => void
  onRemove: () => void
  recruitOpen: boolean
  canRecruit: boolean
  onRecruit: (note: string) => Promise<void>
  busy: boolean
  onFix: () => void
  onMakeup?: () => void
}) {
  const {
    busy,
    onFix,
    onMakeup,
    recruitOpen,
    canRecruit,
    onRecruit,
    onToggleStudent,
    lesson: l,
    target,
    primary,
    avail,
    byId,
    usedTeachers,
    students,
    studentById,
    seatsTaken,
    studentsTaken,
    onChange,
    onRemove,
  } = props
  const [typing, setTyping] = useState(() => !l.teacher_id && !!l.teacher_name)
  const [picking, setPicking] = useState(target && l.student_ids.length === 0 && (l.seat != null || !!l.teacher_id))
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (target) ref.current?.scrollIntoView({ block: 'center' })
  }, [target])

  // 〇の講師と、〇を出していない講師（入れると無理をさせる）を分けて出す
  const okIds = primary.filter((id) => avail.has(id))
  const ngIds = [...byId.values()]
    .filter((t) => (t.active || t.id === l.teacher_id) && !avail.has(t.id))
    .sort((a, b) => a.sort_order - b.sort_order)
    .map((t) => t.id)
  const option = (id: string, ng = false) => {
    const t = byId.get(id)
    if (!t) return null
    const taken = usedTeachers.has(id) && id !== l.teacher_id
    return (
      <option key={id} value={id} disabled={taken} className={ng ? 'opt-ng' : 'opt-ok'}>
        {ng ? `⚠ ${t.name}（〇なし）` : t.name}
      </option>
    )
  }
  const ng = !!l.teacher_id && !avail.has(l.teacher_id)
  const picked = l.student_ids
    .map((sid) => studentById.get(sid))
    .filter((x): x is Student => !!x)
    .sort(compareStudents)
  const toggle = onToggleStudent
  const [recruiting, setRecruiting] = useState<string | null>(null)
  const [sending, setSending] = useState(false)

  return (
    <div ref={ref} className={`lesson${target ? ' target' : ''}`}>
      <div className="ls-head">
        <select
          value={typing ? '__free' : (l.teacher_id ?? '')}
          onChange={(e) => {
            if (e.target.value === '__free') {
              setTyping(true)
              onChange({ teacher_id: null })
            } else {
              setTyping(false)
              onChange({ teacher_id: e.target.value || null, teacher_name: '' })
            }
          }}
          className={`ls-teacher${l.teacher_id || typing ? '' : ' tbd'}${ng ? ' ng' : l.teacher_id ? ' ok' : ''}`}
          aria-label="講師"
        >
          <option value="">講師未定</option>
          {okIds.length > 0 && <optgroup label="〇の講師">{okIds.map((id) => option(id))}</optgroup>}
          <option value="__free">手入力…</option>
          {ngIds.length > 0 && <optgroup label="⚠ 〇を出していない講師">{ngIds.map((id) => option(id, true))}</optgroup>}
        </select>
        {typing && (
          <input
            type="text"
            className="ls-free"
            value={l.teacher_name}
            maxLength={20}
            placeholder="講師名"
            autoFocus={!l.teacher_name}
            onChange={(e) => onChange({ teacher_name: e.target.value })}
            aria-label="講師名"
          />
        )}
        <select
          value={l.seat ?? ''}
          onChange={(e) => onChange({ seat: e.target.value ? Number(e.target.value) : null })}
          className={`ls-seat${l.seat == null ? ' tbd' : ''}`}
          aria-label="席"
        >
          <option value="">席 —</option>
          {SEATS.map((n) => (
            <option key={n} value={n} disabled={seatsTaken.has(n)}>
              席{n}
              {seatsTaken.has(n) ? `（${seatsTaken.get(n)}）` : ''}
            </option>
          ))}
        </select>
      </div>
      {ng && <p className="ls-ng">⚠ この講師はこの時間に〇を出していません</p>}

      <div className="ls-stus">
        {picked.map((st) => (
          <div key={st.id} className="ls-stu">
            <span className="nm">
              <b>{st.name}</b>
              <small>{gradeLabel(st.grade)}</small>
            </span>
            <SubjectSelect
              grade={st.grade}
              value={l.subjects[st.id] ?? ''}
              onChange={(v) => onChange({ subjects: { ...l.subjects, [st.id]: v } })}
              label={`${st.name} の科目`}
            />
            <KoshuToggle
              on={l.koshu.includes(st.id)}
              onToggle={() => onChange({ koshu: l.koshu.includes(st.id) ? l.koshu.filter((x) => x !== st.id) : [...l.koshu, st.id] })}
              name={st.name}
            />
            <button type="button" className="rm" onClick={() => toggle(st.id)} aria-label={`${st.name} を外す`}>
              ×
            </button>
          </div>
        ))}
        {l.guests.map((g, i) => {
          const set = (p: Partial<Guest>) => onChange({ guests: l.guests.map((x, j) => (j === i ? { ...x, ...p } : x)) })
          return (
            <div key={i} className="ls-stu guest">
              <span className="nm">
                <input
                  type="text"
                  className="g-name"
                  value={g.name}
                  maxLength={20}
                  placeholder="名前"
                  autoFocus={!g.name}
                  onChange={(e) => set({ name: e.target.value })}
                  aria-label="生徒の名前"
                />
                <select
                  className={`g-grade${g.grade ? '' : ' empty'}`}
                  value={g.grade ?? ''}
                  onChange={(e) => set({ grade: e.target.value ? Number(e.target.value) : null })}
                  aria-label="学年"
                >
                  <option value="">学年</option>
                  {GRADES.map((n) => (
                    <option key={n} value={n}>
                      {gradeLabel(n)}
                    </option>
                  ))}
                </select>
              </span>
              {g.grade ? (
                <SubjectSelect key={g.grade} grade={g.grade} value={g.subject} onChange={(v) => set({ subject: v })} label="科目" />
              ) : (
                <input
                  type="text"
                  className="g-subj"
                  value={g.subject}
                  maxLength={4}
                  placeholder="科目"
                  onChange={(e) => set({ subject: e.target.value })}
                  aria-label="科目"
                />
              )}
              <KoshuToggle on={!!g.koshu} onToggle={() => set({ koshu: !g.koshu })} name={g.name || '手入力の生徒'} />
              <button type="button" className="rm" onClick={() => onChange({ guests: l.guests.filter((_, j) => j !== i) })} aria-label="外す">
                ×
              </button>
            </div>
          )
        })}
        <div className="ls-add">
          <button type="button" className={picking ? 'on' : ''} onClick={() => setPicking((v) => !v)}>
            {picking ? '閉じる' : '＋ 生徒を入れる'}
          </button>
          {l.guests.length < 8 && (
            <button type="button" onClick={() => onChange({ guests: [...l.guests, { name: '', grade: null, subject: '' }] })}>
              ＋ 名前を手入力
            </button>
          )}
        </div>
      </div>
      {picking && <StudentPicker students={students} selected={l.student_ids} taken={studentsTaken} onToggle={toggle} />}

      <input type="text" className="memo" placeholder="メモ" value={l.note} maxLength={200} onChange={(e) => onChange({ note: e.target.value })} />

      <div className="ls-acts">
        <button type="button" className={l.fixed_id ? 'on' : ''} disabled={busy} onClick={onFix} aria-pressed={!!l.fixed_id}>
          {l.fixed_id ? '✓ 毎週固定中' : '毎週固定'}
        </button>
        {recruitOpen ? (
          <span className="rc-tag">募集中</span>
        ) : (
          canRecruit &&
          recruiting === null && (
            <button type="button" onClick={() => setRecruiting('')}>
              代理を募集
            </button>
          )
        )}
        {onMakeup && (
          <button type="button" disabled={busy} onClick={onMakeup}>
            振替へ
          </button>
        )}
        <span className="grow" />
        <button type="button" className="del" onClick={onRemove}>
          授業を削除
        </button>
      </div>
      {recruiting !== null && (
        <div className="rc-new">
          <b>代理の講師を募集</b>
          <input type="text" value={recruiting} maxLength={200} placeholder="一言（任意）" onChange={(e) => setRecruiting(e.target.value)} autoFocus />
          <div className="row">
            <button
              type="button"
              className="btn small primary"
              disabled={sending}
              onClick={async () => {
                setSending(true)
                await onRecruit(recruiting)
                setSending(false)
              }}
            >
              {sending ? '送信中…' : '講師を外して募集する'}
            </button>
            <button type="button" className="btn small" onClick={() => setRecruiting(null)}>
              やめる
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

/** 講習（冬期講習など）で来ている生徒の印。座席表PDFで学年の欄が灰色になる */
function KoshuToggle({ on, onToggle, name }: { on: boolean; onToggle: () => void; name: string }) {
  return (
    <button
      type="button"
      className={`koshu${on ? ' on' : ''}`}
      onClick={onToggle}
      aria-pressed={on}
      aria-label={`${name} は講習`}
      title="講習（座席表PDFで学年の欄が灰色になります）"
    >
      講習
    </button>
  )
}
