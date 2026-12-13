import { useEffect, useRef, useState } from 'react'
import { api, type Makeup, type Student, type Teacher } from '../api'
import { ErrorBox, Loading, errorMessage, useDialog, useLoad, useToast } from '../components/ui'
import { GradeSelect, SubjectSelect } from '../components/grade'
import { DAY_LABELS, PERIODS, addDays, dayOfWeek, formatMD, todayJST, type ISODate } from '../lib/dates'
import { compareStudents, gradeLabel } from '../lib/grades'

/** 運営：振替リスト。いつ・だれ先生の授業・何の科目が振替になったかを生徒ごとに。振替をしたら「済」 */
export function MakeupAdmin({ teachers, students, onChanged }: { teachers: Teacher[]; students: Student[]; onChanged: () => void }) {
  const toast = useToast()
  const dialog = useDialog()
  const list = useLoad(() => api.listMakeups(), [])
  const [view, setView] = useState<'todo' | 'done'>('todo')
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)

  async function run(id: string, fn: () => Promise<void>, msg: string) {
    setBusy(id)
    try {
      await fn()
      toast(msg)
      list.reload()
      onChanged()
    } catch (e) {
      toast(errorMessage(e), true)
    } finally {
      setBusy(null)
    }
  }

  if (list.error) return <ErrorBox message={list.error} onRetry={list.reload} />
  if (!list.data) return <Loading />
  const todo = list.data.filter((m) => !m.done)
  const done = list.data.filter((m) => m.done).sort((a, b) => (b.done_at ?? '').localeCompare(a.done_at ?? ''))
  const shown = view === 'todo' ? todo : done

  // 日付・時限・先生ごとにまとめる（同じ授業の生徒を1つに）
  const groups: { key: string; m: Makeup; items: Makeup[] }[] = []
  for (const m of shown) {
    const key = `${m.slot_date}#${m.period}#${m.teacher_name}`
    const g = groups.find((x) => x.key === key)
    if (g) g.items.push(m)
    else groups.push({ key, m, items: [m] })
  }

  return (
    <>
      <section className="card mk">
        <div className="sec-head">
          <h2>振替</h2>
          <span className="sub">残り {todo.length}人</span>
          <span className="grow" />
          {!adding && (
            <button className="btn small" onClick={() => setAdding(true)}>
              ＋ 追加
            </button>
          )}
        </div>
        {adding && (
          <MakeupForm
            teachers={teachers}
            students={students}
            onCancel={() => setAdding(false)}
            onAdd={(m) =>
              run(
                'new',
                async () => {
                  await api.addMakeups([m])
                  setAdding(false)
                  setView('todo')
                },
                `${m.student_name}を振替に入れました`,
              )
            }
            busy={busy === 'new'}
          />
        )}
        <div className="pills mk-pills" role="tablist">
          <button role="tab" aria-selected={view === 'todo'} className={view === 'todo' ? 'on' : ''} onClick={() => setView('todo')}>
            まだ<span className="n">{todo.length}</span>
          </button>
          <button role="tab" aria-selected={view === 'done'} className={view === 'done' ? 'on' : ''} onClick={() => setView('done')}>
            済<span className="n">{done.length}</span>
          </button>
        </div>

        {groups.length === 0 ? (
          <p className="muted mk-empty">{view === 'todo' ? '振替が必要な生徒はいません' : '済の振替はありません'}</p>
        ) : (
          <ul className="mk-list">
            {groups.map(({ key, m, items }) => (
              <li key={key} className="mk-group">
                <div className="mk-when">
                  <b>{formatMD(m.slot_date)}</b>
                  <span>
                    {m.period}限{PERIODS[m.period - 1] ? ` ${PERIODS[m.period - 1].start}〜` : ''}
                  </span>
                  <span className="mk-teacher">{m.teacher_name ? `${m.teacher_name} 先生` : '講師未定'}</span>
                </div>
                {items.map((x) => (
                  <div key={x.id} className={`mk-row${x.done ? ' is-done' : ''}`}>
                    <button
                      type="button"
                      className={`mk-check${x.done ? ' on' : ''}`}
                      disabled={busy === x.id}
                      aria-pressed={x.done}
                      aria-label={`${x.student_name} を${x.done ? '未済に戻す' : '済にする'}`}
                      onClick={() =>
                        run(
                          x.id,
                          () => api.setMakeupDone(x.id, !x.done),
                          x.done ? `${x.student_name}を「まだ」に戻しました` : `${x.student_name}の振替を済にしました`,
                        )
                      }
                    >
                      {x.done ? '済' : ''}
                    </button>
                    <span className="mk-name">
                      {x.student_name}
                      {x.grade != null && <small>{gradeLabel(x.grade)}</small>}
                    </span>
                    <span className={`mk-subj${x.subject ? '' : ' none'}`}>{x.subject || '科目なし'}</span>
                    {x.done && x.done_at && (
                      <span className="mk-at">
                        {formatMD(x.done_at.slice(0, 10))} 済・{formatMD(addDays(x.done_at.slice(0, 10), 7))}に消えます
                      </span>
                    )}
                    <span className="grow" />
                    <button
                      type="button"
                      className="link mk-del"
                      disabled={busy === x.id}
                      onClick={async () => {
                        if (
                          !(await dialog.confirm(`${x.student_name}（${formatMD(x.slot_date)} ${x.period}限）を振替リストから消します。元に戻せません。`, {
                            ok: '消す',
                            danger: true,
                          }))
                        )
                          return
                        run(x.id, () => api.deleteMakeup(x.id), '消しました')
                      }}
                    >
                      消す
                    </button>
                  </div>
                ))}
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  )
}

function MakeupForm({
  teachers,
  students,
  busy,
  onAdd,
  onCancel,
}: {
  teachers: Teacher[]
  students: Student[]
  busy: boolean
  onAdd: (m: {
    slot_date: string
    period: number
    teacher_name: string
    student_id: string | null
    student_name: string
    grade: number | null
    subject: string
  }) => void
  onCancel: () => void
}) {
  const today = todayJST()
  const [date, setDate] = useState<ISODate>(dayOfWeek(today) === 0 ? addDays(today, -1) : today)
  const [period, setPeriod] = useState(6)
  const [otherDay, setOtherDay] = useState(false)
  // 1週間前〜2週間後（日曜なし）
  const days = Array.from({ length: 21 }, (_, i) => addDays(today, i - 7)).filter((d) => dayOfWeek(d) !== 0)
  const slot = useLoad(
    async () => (await api.getAssignments(date, date)).filter((a) => a.period === period && (a.student_ids.length > 0 || (a.guests ?? []).length > 0)),
    [date, period],
  )
  const tName = new Map(teachers.map((t) => [t.id, t.name]))
  const strip = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = strip.current
    const t = el?.querySelector<HTMLElement>('.mk-day.on')
    if (el && t) el.scrollLeft = t.offsetLeft - el.clientWidth / 2 + t.clientWidth / 2
  }, [])
  const [tid, setTid] = useState('')
  const [teacherFree, setTeacherFree] = useState('')
  const teacher = tid === '__free' ? teacherFree.trim() : (teachers.find((t) => t.id === tid)?.name ?? '')
  const [sid, setSid] = useState('')
  const [guest, setGuest] = useState('')
  const [guestGrade, setGuestGrade] = useState(7)
  const [subject, setSubject] = useState('')
  const pool = students.filter((s) => s.active).sort(compareStudents)
  const st = students.find((s) => s.id === sid)
  const typing = sid === '__free'
  const grade = st ? st.grade : guestGrade
  const name = st ? st.name : typing ? guest.trim() : ''

  return (
    <form
      className="mk-form"
      onSubmit={(e) => {
        e.preventDefault()
        if (!date || !name || !teacher) return
        onAdd({ slot_date: date, period, teacher_name: teacher, student_id: st?.id ?? null, student_name: name, grade, subject: subject.trim() })
      }}
    >
      <div className="mk-pick-when">
        <div ref={strip} className="mk-days" role="radiogroup" aria-label="日付">
          {days.map((d) => (
            <button
              key={d}
              type="button"
              role="radio"
              aria-checked={d === date}
              className={`mk-day${d === date ? ' on' : ''}${d === today ? ' today' : ''}${d < today ? ' past' : ''}${dayOfWeek(d) === 6 ? ' sat' : ''}`}
              onClick={() => {
                setDate(d)
                setOtherDay(false)
              }}
            >
              <small>{d === today ? '今日' : DAY_LABELS[dayOfWeek(d) - 1]}</small>
              <b>
                {Number(d.slice(5, 7))}/{Number(d.slice(8))}
              </b>
            </button>
          ))}
          <button type="button" className={`mk-day other${otherDay || !days.includes(date) ? ' on' : ''}`} onClick={() => setOtherDay(true)}>
            <small>ほかの日</small>
            <b>…</b>
          </button>
        </div>
        {(otherDay || !days.includes(date)) && (
          <input type="date" className="mk-other" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} aria-label="日付" />
        )}
        <div className="mk-periods" role="radiogroup" aria-label="時限">
          {PERIODS.map((p) => (
            <button
              key={p.no}
              type="button"
              role="radio"
              aria-checked={p.no === period}
              className={`mk-period${p.no === period ? ' on' : ''}`}
              onClick={() => setPeriod(p.no)}
            >
              <b>{p.no}限</b>
              <small>{p.start}</small>
            </button>
          ))}
        </div>
        {slot.data && slot.data.length > 0 && (
          <div className="mk-lessons">
            {slot.data.map((a) => {
              const tn = a.teacher_id ? (tName.get(a.teacher_id) ?? '') : (a.teacher_name ?? '')
              const pickTeacher = () => {
                if (a.teacher_id) setTid(a.teacher_id)
                else if (a.teacher_name) {
                  setTid('__free')
                  setTeacherFree(a.teacher_name)
                }
              }
              return (
                <div key={a.id} className="mk-lesson">
                  <b>{tn || '講師未定'}</b>
                  <div className="mk-lesson-stus">
                    {a.student_ids.map((id) => {
                      const x = students.find((y) => y.id === id)
                      if (!x) return null
                      const subj = a.subjects?.[id] ?? ''
                      return (
                        <button
                          key={id}
                          type="button"
                          className={`mk-pick${sid === id && teacher === tn ? ' on' : ''}`}
                          onClick={() => {
                            pickTeacher()
                            setSid(id)
                            setSubject(subj)
                          }}
                        >
                          {x.name}
                          <small>
                            {gradeLabel(x.grade)}
                            {subj ? `・${subj}` : ''}
                          </small>
                        </button>
                      )
                    })}
                    {(a.guests ?? [])
                      .filter((g) => g.name.trim())
                      .map((g, i) => (
                        <button
                          key={`g${i}`}
                          type="button"
                          className={`mk-pick${typing && guest === g.name && teacher === tn ? ' on' : ''}`}
                          onClick={() => {
                            pickTeacher()
                            setSid('__free')
                            setGuest(g.name)
                            if (g.grade) setGuestGrade(g.grade)
                            setSubject(g.subject ?? '')
                          }}
                        >
                          {g.name}
                          <small>
                            {g.grade ? gradeLabel(g.grade) : ''}
                            {g.subject ? `・${g.subject}` : ''}
                          </small>
                        </button>
                      ))}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
      <label className="field">
        先生
        <select value={tid} onChange={(e) => setTid(e.target.value)}>
          <option value="">選ぶ</option>
          {teachers
            .filter((t) => t.active)
            .map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          <option value="__free">手入力…</option>
        </select>
      </label>
      <label className="field">
        生徒
        <select
          value={sid}
          onChange={(e) => {
            setSid(e.target.value)
            setSubject('')
          }}
        >
          <option value="">選ぶ</option>
          {pool.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}（{gradeLabel(s.grade)}）
            </option>
          ))}
          <option value="__free">手入力…</option>
        </select>
      </label>
      {tid === '__free' && (
        <div className="row">
          <input
            type="text"
            className="grow"
            value={teacherFree}
            maxLength={40}
            onChange={(e) => setTeacherFree(e.target.value)}
            placeholder="先生の名前"
            autoFocus
          />
        </div>
      )}
      {typing && (
        <div className="row">
          <input type="text" className="grow" value={guest} maxLength={40} onChange={(e) => setGuest(e.target.value)} placeholder="生徒の名前" autoFocus />
          <GradeSelect value={guestGrade} onChange={setGuestGrade} />
        </div>
      )}
      <label className="field">
        科目
        <SubjectSelect key={`${sid}#${grade}`} grade={grade} value={subject} onChange={setSubject} label="科目" />
      </label>
      <div className="row mk-form-foot">
        <button type="button" className="btn" onClick={onCancel} disabled={busy}>
          やめる
        </button>
        <button className="btn primary" disabled={busy || !name || !date || !teacher}>
          {busy ? '追加中…' : '振替に入れる'}
        </button>
      </div>
    </form>
  )
}
