import { useState } from 'react'
import type { Student } from '../api'
import { LevelPills } from '../components/grade'
import { LEVELS, compareStudents, gradeLabel, levelOf, type LevelId } from '../lib/grades'

/**
 * 登録済みの生徒の一覧（小／中／高で切り替え、学年ごと）。押すと選ぶ／外す。
 * taken: 同じ時限で別の授業に入っている生徒（id → どの授業か）。押すとこちらへ移る。
 */
export function StudentPicker({
  students,
  selected,
  taken,
  onToggle,
}: {
  students: Student[]
  selected: string[]
  taken: Map<string, string>
  onToggle: (id: string) => void
}) {
  const pool = students.filter((s) => s.active || selected.includes(s.id))
  const counts: Partial<Record<LevelId, number>> = {}
  for (const l of LEVELS) counts[l.id] = pool.filter((s) => levelOf(s.grade).id === l.id).length
  const firstSel = pool.find((s) => selected.includes(s.id))
  const [level, setLevel] = useState<LevelId>(firstSel ? levelOf(firstSel.grade).id : (LEVELS.find((l) => (counts[l.id] ?? 0) > 0)?.id ?? 'jh'))
  const [q, setQ] = useState('')

  if (students.length === 0) return <p className="muted small">生徒が登録されていません</p>

  const query = q.trim()
  const shown = pool.filter((s) => (query ? s.name.includes(query) : levelOf(s.grade).id === level)).sort(compareStudents)
  const groups = new Map<number, Student[]>()
  for (const s of shown) groups.set(s.grade, [...(groups.get(s.grade) ?? []), s])

  return (
    <div className="picker-body">
      <div className="row">
        <LevelPills<LevelId>
          value={level}
          onChange={(v) => {
            setLevel(v)
            setQ('')
          }}
          counts={counts}
        />
        <input type="text" className="grow picker-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="名前で探す" autoFocus />
      </div>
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
                  className={`st-chip${on ? ' on' : ''}${other && !on ? ' other' : ''}`}
                  title={other && !on ? `${other} から移す` : undefined}
                  onClick={() => onToggle(s.id)}
                >
                  {s.name}
                  {other && !on && <small>{other}</small>}
                </button>
              )
            })}
          </div>
        </div>
      ))}
    </div>
  )
}
