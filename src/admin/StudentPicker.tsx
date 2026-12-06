import { useState } from 'react'
import type { Student } from '../api'
import { LevelPills } from '../components/grade'
import { LEVELS, compareStudents, gradeLabel, levelOf, type LevelId } from '../lib/grades'

/**
 * 登録済みの生徒から選ぶ。小学生／中学生／高校生で切り替え、学年ごとに並べる。
 * taken: 同じ時限で別の授業に入っている生徒（id → どの授業か）。選べないようにする。
 */
export function StudentPicker({
  students,
  selected,
  taken,
  onChange,
  startOpen,
}: {
  students: Student[]
  selected: string[]
  taken: Map<string, string>
  onChange: (ids: string[]) => void
  startOpen?: boolean
}) {
  const byId = new Map(students.map((s) => [s.id, s]))
  const picked = selected.map((id) => byId.get(id)).filter((s): s is Student => !!s).sort(compareStudents)
  const pool = students.filter((s) => s.active || selected.includes(s.id))

  const counts: Partial<Record<LevelId, number>> = {}
  for (const l of LEVELS) counts[l.id] = pool.filter((s) => levelOf(s.grade).id === l.id).length
  const firstLevel = picked[0] ? levelOf(picked[0].grade).id : (LEVELS.find((l) => (counts[l.id] ?? 0) > 0)?.id ?? 'jh')

  const [open, setOpen] = useState(startOpen ?? false)
  const [level, setLevel] = useState<LevelId>(firstLevel)
  const [q, setQ] = useState('')

  const toggle = (id: string) => onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id])

  const query = q.trim()
  const shown = pool.filter((s) => (query ? s.name.includes(query) : levelOf(s.grade).id === level)).sort(compareStudents)
  const groups = new Map<number, Student[]>()
  for (const s of shown) groups.set(s.grade, [...(groups.get(s.grade) ?? []), s])

  return (
    <div className="picker">
      <div className="picked">
        <span className="lbl">生徒</span>
        {picked.length === 0 && <span className="lbl">まだ選んでいません</span>}
        {picked.map((s) => (
          <button key={s.id} type="button" className="st-chip on" onClick={() => toggle(s.id)} title="外す">
            {s.name}
            <small>{gradeLabel(s.grade)}</small>
            <span aria-hidden>×</span>
          </button>
        ))}
        <button type="button" className="link" onClick={() => setOpen((v) => !v)}>
          {open ? '選び終わる' : picked.length ? '生徒を変更' : '生徒を選ぶ'}
        </button>
      </div>
      {open && (
        <div className="picker-body">
          {students.length === 0 ? (
            <p className="muted small">生徒が登録されていません。「生徒」タブで登録してください。</p>
          ) : (
            <>
              <div className="row">
                <LevelPills<LevelId> value={level} onChange={(v) => { setLevel(v); setQ('') }} counts={counts} />
                <input type="text" className="grow picker-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="名前で探す" />
              </div>
              {shown.length === 0 && <p className="muted small">{query ? '該当する生徒はいません。' : 'この区分の生徒はいません。'}</p>}
              {[...groups.entries()].map(([g, list]) => (
                <div key={g} className="grade-row">
                  <span className="g">{gradeLabel(g)}</span>
                  <div>
                    {list.map((s) => {
                      const other = taken.get(s.id)
                      const on = selected.includes(s.id)
                      return (
                        <button
                          key={s.id}
                          type="button"
                          className={`st-chip${on ? ' on' : ''}`}
                          disabled={!!other && !on}
                          title={other ? `${other} に入っています` : undefined}
                          onClick={() => toggle(s.id)}
                        >
                          {s.name}
                          {other && !on && <small>{other}</small>}
                        </button>
                      )
                    })}
                  </div>
                </div>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  )
}
