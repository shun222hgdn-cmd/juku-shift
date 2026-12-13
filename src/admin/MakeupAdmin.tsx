import { useState } from 'react'
import { api, type Makeup, type Student, type Teacher } from '../api'
import { ErrorBox, Loading, errorMessage, useDialog, useLoad, useToast } from '../components/ui'
import { GradeSelect, SubjectSelect } from '../components/grade'
import { PERIODS, addDays, formatMD, todayJST } from '../lib/dates'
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
              run('new', async () => {
                await api.addMakeups([m])
                setAdding(false)
                setView('todo')
              }, `${m.student_name}を振替に入れました`)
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
                      onClick={() => run(x.id, () => api.setMakeupDone(x.id, !x.done), x.done ? `${x.student_name}を「まだ」に戻しました` : `${x.student_name}の振替を済にしました`)}
                    >
                      {x.done ? '済' : ''}
                    </button>
                    <span className="mk-name">
                      {x.student_name}
                      {x.grade != null && <small>{gradeLabel(x.grade)}</small>}
                    </span>
                    <span className={`mk-subj${x.subject ? '' : ' none'}`}>{x.subject || '科目なし'}</span>
                    {x.done && x.done_at && <span className="mk-at">{formatMD(x.done_at.slice(0, 10))} 済・{formatMD(addDays(x.done_at.slice(0, 10), 7))}に消えます</span>}
                    <span className="grow" />
                    <button
                      type="button"
                      className="link mk-del"
                      disabled={busy === x.id}
                      onClick={async () => {
                        if (!(await dialog.confirm(`${x.student_name}（${formatMD(x.slot_date)} ${x.period}限）を振替リストから消します。元に戻せません。`, { ok: '消す', danger: true }))) return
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
  onAdd: (m: { slot_date: string; period: number; teacher_name: string; student_id: string | null; student_name: string; grade: number | null; subject: string }) => void
  onCancel: () => void
}) {
  const [date, setDate] = useState(todayJST())
  const [period, setPeriod] = useState(6)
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
      <label className="field">
        日付
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
      </label>
      <label className="field">
        時限
        <select value={period} onChange={(e) => setPeriod(Number(e.target.value))}>
          {PERIODS.map((p) => (
            <option key={p.no} value={p.no}>
              {p.no}限 {p.start}〜
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        先生
        <select value={tid} onChange={(e) => setTid(e.target.value)}>
          <option value="">選ぶ</option>
          {teachers.filter((t) => t.active).map((t) => (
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
          <input type="text" className="grow" value={teacherFree} maxLength={40} onChange={(e) => setTeacherFree(e.target.value)} placeholder="先生の名前" autoFocus />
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
