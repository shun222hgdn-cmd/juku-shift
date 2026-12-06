import { useState } from 'react'
import { api, type Student } from '../api'
import { errorMessage, useDialog, useLoad, useToast } from '../components/ui'
import { FixedEditor, fixedLabel, sortFixed } from './FixedEditor'
import { GradeSelect, LevelPills } from '../components/grade'
import { LEVELS, MAX_GRADE, gradeLabel, levelOf, type LevelId } from '../lib/grades'

type Filter = LevelId | 'all'

export function StudentsAdmin({ students, onChanged }: { students: Student[]; onChanged: () => void }) {
  const toast = useToast()
  const dialog = useDialog()
  const [names, setNames] = useState('')
  const [grade, setGrade] = useState(7)
  const [busy, setBusy] = useState(false)
  const [filter, setFilter] = useState<Filter>('all')
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null)
  const [showInactive, setShowInactive] = useState(false)
  const [fixing, setFixing] = useState<Student | null>(null)
  const fixedQ = useLoad(() => api.listFixed(), [])
  const fixedOf = (id: string) => sortFixed((fixedQ.data ?? []).filter((f) => f.student_id === id))

  async function run(fn: () => Promise<unknown>, msg: string | (() => string)) {
    setBusy(true)
    try {
      await fn()
      toast(typeof msg === 'string' ? msg : msg())
      onChanged()
    } catch (e) {
      toast(errorMessage(e), true)
    } finally {
      setBusy(false)
    }
  }

  const active = students.filter((s) => s.active)
  const inactive = students.filter((s) => !s.active)
  const lines = names.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)

  const counts: Partial<Record<Filter, number>> = { all: active.length }
  for (const l of LEVELS) counts[l.id] = active.filter((s) => levelOf(s.grade).id === l.id).length

  const query = q.trim()
  const shown = active.filter((s) => (filter === 'all' || levelOf(s.grade).id === filter) && (!query || s.name.includes(query)))
  // 学年ごとにまとめる
  const groups = new Map<number, Student[]>()
  for (const s of shown) groups.set(s.grade, [...(groups.get(s.grade) ?? []), s])

  const seniors = active.filter((s) => s.grade >= MAX_GRADE).length

  async function promote() {
    const ok = await dialog.confirm(
      <>
        <p>在籍中の生徒 {active.length}人の学年を1つ上げます。</p>
        <ul className="small" style={{ margin: '8px 0 0', paddingLeft: '1.2em' }}>
          <li>小6 → 中1、中3 → 高1 のように進級します（{active.length - seniors}人）</li>
          <li>高3 の {seniors}人は「卒業」として在籍一覧から外れます</li>
        </ul>
        <p className="small" style={{ marginTop: 8 }}>新年度（4月）に1回だけ押してください。間違えた場合は、各生徒の学年を選び直せば戻せます。</p>
      </>,
      { ok: '学年を上げる' },
    )
    if (!ok) return
    let res = { promoted: 0, graduated: 0 }
    run(async () => {
      res = await api.promoteStudents()
    }, () => `${res.promoted}人が進級、${res.graduated}人が卒業しました`)
  }

  return (
    <>
      <section className="card">
        <div className="sec-head">
          <h2>生徒を登録</h2>
        </div>
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault()
            if (lines.length === 0) return
            const n = lines.length
            run(async () => {
              await api.addStudents(lines, grade)
              setNames('')
            }, `${gradeLabel(grade)} の生徒を ${n}人 登録しました`)
          }}
        >
          <label className="field">
            学年
            <GradeSelect value={grade} onChange={setGrade} />
          </label>
          <label className="field">
            名前
            <span className="hint">1行に1人ずつ書くと、同じ学年の生徒をまとめて登録できます。</span>
            <textarea value={names} onChange={(e) => setNames(e.target.value)} placeholder={'山田 太郎\n佐藤 花子'} rows={3} />
          </label>
          <div className="row">
            <button className="btn primary" disabled={busy || lines.length === 0}>
              {lines.length > 1 ? `${gradeLabel(grade)} として ${lines.length}人 登録` : '登録'}
            </button>
          </div>
        </form>
      </section>

      <section className="card">
        <div className="sec-head">
          <h2>
            在籍中の生徒 <span className="sub">{active.length}人</span>
          </h2>
          <button className="btn" disabled={busy || active.length === 0} onClick={promote}>
            学年を1つ上げる（新年度）
          </button>
        </div>
        <LevelPills<Filter> value={filter} onChange={setFilter} counts={counts} withAll />
        <input type="text" value={q} onChange={(e) => setQ(e.target.value)} placeholder="名前で検索" />
        {shown.length === 0 && <p className="empty">{active.length === 0 ? 'まだ生徒が登録されていません。' : '該当する生徒はいません。'}</p>}
        {[...groups.entries()].map(([g, list]) => (
          <div key={g}>
            <h3 className="grade-head">
              {gradeLabel(g)} <span className="muted">{list.length}人</span>
            </h3>
            <table className="list">
              <tbody>
                {list.map((s) => (
                  <tr key={s.id}>
                    <td className="st-name">
                      {editing?.id === s.id ? (
                        <form
                          className="row"
                          onSubmit={(e) => {
                            e.preventDefault()
                            run(async () => {
                              await api.updateStudent(s.id, { name: editing.name })
                              setEditing(null)
                            }, '名前を変更しました')
                          }}
                        >
                          <input type="text" className="grow" style={{ width: 'auto' }} value={editing.name} onChange={(e) => setEditing({ id: s.id, name: e.target.value })} maxLength={40} autoFocus />
                          <button className="btn small primary" disabled={busy || !editing.name.trim()}>保存</button>
                          <button type="button" className="btn small" onClick={() => setEditing(null)}>やめる</button>
                        </form>
                      ) : (
                        <b>{s.name}</b>
                      )}
                    </td>
                    <td className="fixed-cell">
                      <button type="button" className={`fixed-btn${fixedOf(s.id).length ? '' : ' none'}`} onClick={() => setFixing(s)} disabled={!fixedQ.data}>
                        {fixedOf(s.id).length ? fixedOf(s.id).map((f) => <span key={`${f.dow}${f.period}`}>{fixedLabel(f)}</span>) : '＋ 固定授業'}
                      </button>
                    </td>
                    <td className="student-actions">
                      <GradeSelect value={s.grade} disabled={busy} onChange={(v) => run(() => api.updateStudent(s.id, { grade: v }), `${s.name} さんを ${gradeLabel(v)} にしました`)} />{' '}
                      <button className="btn small" disabled={busy} onClick={() => setEditing({ id: s.id, name: s.name })}>名前変更</button>{' '}
                      <button
                        className="btn small danger"
                        disabled={busy}
                        onClick={async () =>
                          (await dialog.confirm(`${s.name} さん（${gradeLabel(s.grade)}）を退塾扱いにしますか？\n（過去のシフト記録は残り、あとから在籍に戻せます）`, { ok: '退塾にする', danger: true })) &&
                          run(() => api.updateStudent(s.id, { active: false }), '退塾扱いにしました')
                        }
                      >
                        退塾
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </section>

      {fixing && (
        <FixedEditor
          student={fixing}
          fixed={fixedOf(fixing.id)}
          onClose={() => setFixing(null)}
          onSaved={() => {
            setFixing(null)
            fixedQ.reload()
          }}
        />
      )}

      {inactive.length > 0 && (
        <section className="card">
          <div className="sec-head">
            <h2>
              卒業・退塾 <span className="sub">{inactive.length}人</span>
            </h2>
            <button className="link" onClick={() => setShowInactive((v) => !v)}>{showInactive ? '閉じる' : '表示する'}</button>
          </div>
          {showInactive && (
            <table className="list">
              <tbody>
                {inactive.map((s) => (
                  <tr key={s.id} className="dim">
                    <td>
                      {s.name}（{gradeLabel(s.grade)}）
                    </td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <button className="btn small" disabled={busy} onClick={() => run(() => api.updateStudent(s.id, { active: true }), '在籍に戻しました')}>
                        在籍に戻す
                      </button>{' '}
                      <button
                        className="btn small danger"
                        disabled={busy}
                        onClick={async () =>
                          (await dialog.confirm(`${s.name} さん（${gradeLabel(s.grade)}）を削除しますか？
生徒の一覧から完全に消えて、元に戻せません。
（これまでのシフト表・座席表に書かれた名前はそのまま残ります）`, { ok: '削除する', danger: true })) &&
                          run(() => api.deleteStudent(s.id), `${s.name} さんを削除しました`)
                        }
                      >
                        削除
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}
    </>
  )
}
