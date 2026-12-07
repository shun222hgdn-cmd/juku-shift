import { useState } from 'react'
import { api, type Teacher } from '../api'
import { ErrorBox, Loading, useLoad, useToast } from '../components/ui'
import { LEVEL_MARK, SKILL_GROUPS, type SkillLevel } from '../lib/skills'

const RANK: Record<string, number> = { o: 0, t: 1, x: 3 }
const day = (iso: string) => new Date(iso).toLocaleDateString('ja-JP', { month: 'numeric', day: 'numeric' })

/** 運営：講師ごとの教えられる科目の一覧。科目の見出しを押すと、教えられる人が上に来る */
export function SkillsAdmin({ teachers }: { teachers: Teacher[] }) {
  const toast = useToast()
  const { data, error, reload } = useLoad(() => api.allSkills(), [])
  const [group, setGroup] = useState<string>('all')
  const [sortKey, setSortKey] = useState<string | null>(null)

  if (error) return <ErrorBox message={error} onRetry={reload} />
  if (!data) return <Loading />

  const byId = new Map(data.map((r) => [r.teacher_id, r]))
  const groups = group === 'all' ? SKILL_GROUPS : SKILL_GROUPS.filter((g) => g.id === group)
  const rows = teachers
    .filter((t) => t.active)
    .map((t, i) => {
      const r = byId.get(t.id)
      return { t, i, skills: (r?.skills ?? {}) as Record<string, SkillLevel>, at: r?.updated_at ?? null }
    })
  if (sortKey) rows.sort((a, b) => (RANK[a.skills[sortKey]] ?? 2) - (RANK[b.skills[sortKey]] ?? 2) || a.i - b.i)
  const done = rows.filter((r) => r.at).length

  function copy() {
    const items = SKILL_GROUPS.flatMap((g) => g.items.map((it) => ({ ...it, g: g.label })))
    const lines = [['講師', '更新日', ...items.map((it) => `${it.g} ${it.label}`)].join(',')]
    for (const r of rows) lines.push([r.t.name, r.at ? day(r.at) : '', ...items.map((it) => (r.skills[it.key] ? LEVEL_MARK[r.skills[it.key]] : ''))].join(','))
    navigator.clipboard.writeText(lines.join('\n')).then(
      () => toast('CSVをコピーしました'),
      () => toast('コピーできませんでした', true),
    )
  }

  return (
    <section className="card">
      <div className="sec-head">
        <div className="row">
          <h2>教えられる科目</h2>
          <span className="muted small">
            入力済み {done}/{rows.length}人
          </span>
        </div>
        <button className="btn small" onClick={copy}>
          CSVをコピー
        </button>
      </div>
      <div className="sk-filter" role="tablist">
        {[{ id: 'all', label: 'すべて' }, ...SKILL_GROUPS].map((g) => (
          <button key={g.id} role="tab" aria-selected={group === g.id} className={group === g.id ? 'on' : ''} onClick={() => setGroup(g.id)}>
            {g.label}
          </button>
        ))}
      </div>
      <div className="sk-wrap">
        <table className="sk-table">
          <thead>
            <tr>
              <th rowSpan={2} className="sk-who">
                講師
              </th>
              <th rowSpan={2} className="sk-at">
                更新
              </th>
              {groups.map((g) => (
                <th key={g.id} colSpan={g.items.length} className={`sk-g ${g.id}`}>
                  {g.label}
                </th>
              ))}
            </tr>
            <tr>
              {groups.flatMap((g) =>
                g.items.map((it, j) => (
                  <th key={it.key} className={`sk-col${j === 0 ? ' first' : ''}${sortKey === it.key ? ' sorted' : ''}`}>
                    <button onClick={() => setSortKey(sortKey === it.key ? null : it.key)} title={`${g.label} ${it.label}`}>
                      {it.label}
                    </button>
                  </th>
                )),
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.t.id} className={r.at ? '' : 'none'}>
                <th className="sk-who">{r.t.name}</th>
                <td className="sk-at">{r.at ? day(r.at) : '未入力'}</td>
                {groups.flatMap((g) =>
                  g.items.map((it, j) => {
                    const v = r.skills[it.key]
                    return (
                      <td key={it.key} className={`sk-cell${v ? ` ${v}` : ''}${j === 0 ? ' first' : ''}${sortKey === it.key ? ' sorted' : ''}`}>
                        {v ? LEVEL_MARK[v] : ''}
                      </td>
                    )
                  }),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
