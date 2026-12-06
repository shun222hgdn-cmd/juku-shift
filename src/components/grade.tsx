import { LEVELS, gradeLabel, subjectsFor, type LevelId } from '../lib/grades'

/** 学年のセレクト（小学生／中学生／高校生でグループ分け） */
export function GradeSelect({ value, onChange, disabled, id }: { value: number; onChange: (g: number) => void; disabled?: boolean; id?: string }) {
  return (
    <select id={id} value={value} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))} style={{ width: 'auto' }}>
      {LEVELS.map((l) => (
        <optgroup key={l.id} label={l.label}>
          {l.grades.map((g) => (
            <option key={g} value={g}>
              {gradeLabel(g)}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  )
}

/** 小学生／中学生／高校生の切り替え（'all' で全部） */
export function LevelPills<T extends LevelId | 'all'>({
  value,
  onChange,
  counts,
  withAll,
}: {
  value: T
  onChange: (v: T) => void
  counts?: Partial<Record<LevelId | 'all', number>>
  withAll?: boolean
}) {
  const items: { id: LevelId | 'all'; label: string }[] = [...(withAll ? [{ id: 'all' as const, label: 'すべて' }] : []), ...LEVELS.map((l) => ({ id: l.id, label: l.label }))]
  return (
    <div className="pills" role="tablist">
      {items.map((it) => (
        <button key={it.id} type="button" role="tab" aria-selected={value === it.id} className={value === it.id ? 'on' : ''} onClick={() => onChange(it.id as T)}>
          {it.label}
          {counts?.[it.id] !== undefined && <span className="n">{counts[it.id]}</span>}
        </button>
      ))}
    </div>
  )
}

/** 科目のプルダウン。学年（小／中／高）に合わせた候補を出す。候補にない保存済みの値もそのまま残す */
export function SubjectSelect({ grade, value, onChange, label }: { grade: number; value: string; onChange: (v: string) => void; label?: string }) {
  const list = subjectsFor(grade)
  return (
    <select className={`subj-sel${value ? '' : ' empty'}`} value={value} onChange={(e) => onChange(e.target.value)} aria-label={label ?? '科目'}>
      <option value="">科目</option>
      {value && !list.includes(value) && <option value={value}>{value}</option>}
      {list.map((s) => (
        <option key={s} value={s}>
          {s}
        </option>
      ))}
    </select>
  )
}
