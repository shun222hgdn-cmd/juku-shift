import { useMemo, useState } from 'react'
import { api, type Teacher } from '../api'
import { ErrorBox, Loading, useLoad } from '../components/ui'
import { computeStats, isNeglected, topShare } from '../lib/fairness'
import { addDays, formatMD, todayJST, weekStartOf } from '../lib/dates'

const RANGES = [4, 8, 12] as const

export function FairnessView({ teachers }: { teachers: Teacher[] }) {
  const [weeks, setWeeks] = useState<(typeof RANGES)[number]>(4)
  const today = todayJST()
  const thisWeek = weekStartOf(today)
  const from = addDays(thisWeek, -7 * (weeks - 1))
  const to = addDays(thisWeek, 5)

  const { data, error, loading, reload } = useLoad(async () => {
    const [avail, assignments] = await Promise.all([api.getAvailability(from, to), api.getAssignments(from, to)])
    return { avail, assignments }
  }, [from, to])

  const stats = useMemo(() => {
    if (!data) return []
    return [...computeStats(teachers.filter((t) => t.active), data.avail, data.assignments).values()].sort(
      (a, b) => b.assigned - a.assigned || b.available - a.available,
    )
  }, [data, teachers])

  if (error) return <ErrorBox message={error} onRetry={reload} />
  if (loading && !data) return <Loading />

  const total = stats.reduce((n, s) => n + s.assigned, 0)
  const working = stats.filter((s) => s.assigned > 0).length
  const neglected = stats.filter((s) => isNeglected(s, today))
  const share = topShare(stats, 5)
  const max = Math.max(1, ...stats.map((s) => Math.max(s.assigned, s.available)))

  return (
    <>
      <section className="card">
        <div className="row between">
          <h2>シフトの偏りチェック</h2>
          <div className="row">
            {RANGES.map((w) => (
              <button key={w} className={`btn small${w === weeks ? ' primary' : ''}`} onClick={() => setWeeks(w)}>
                直近{w}週
              </button>
            ))}
          </div>
        </div>
        <p className="muted small">{formatMD(from)}〜{formatMD(to)}（今週まで）の集計</p>
        <div className="stat-grid">
          <div className="stat">
            <div className="v">{Math.round(share * 100)}%</div>
            <div className="k">割当の多い上位5人が全コマに占める割合</div>
          </div>
          <div className="stat">
            <div className="v">{working}<small style={{ fontSize: '1rem' }}> / {stats.length}人</small></div>
            <div className="k">1コマ以上入った講師</div>
          </div>
          <div className="stat">
            <div className="v" style={{ color: neglected.length ? 'var(--warn)' : undefined }}>{neglected.length}人</div>
            <div className="k">〇は出しているのに入れていない講師</div>
          </div>
          <div className="stat">
            <div className="v">{total}</div>
            <div className="k">総割当コマ数</div>
          </div>
        </div>
        {neglected.length > 0 && (
          <div className="notice small">
            <b>次のシフトで優先して検討：</b>
            {neglected.map((s) => s.teacher.name).join('、')}
          </div>
        )}
      </section>

      <section className="card table-wrap">
        <table className="list">
          <thead>
            <tr>
              <th>講師</th>
              <th className="num">〇</th>
              <th className="num">割当</th>
              <th style={{ width: '35%' }}>〇（薄）と割当（濃）</th>
              <th className="num">充足率</th>
              <th>最終出勤</th>
            </tr>
          </thead>
          <tbody>
            {stats.map((s) => (
              <tr key={s.teacher.id}>
                <td style={{ whiteSpace: 'nowrap' }}>
                  <b>{s.teacher.name}</b>
                  {isNeglected(s, today) && <span className="badge warn" style={{ marginLeft: 6 }}>要注意</span>}
                </td>
                <td className="num">{s.available}</td>
                <td className="num">{s.assigned}</td>
                <td>
                  <div className="bar" style={{ position: 'relative' }}>
                    <i style={{ width: `${(s.available / max) * 100}%`, background: '#cfe5db', position: 'absolute' }} />
                    <i style={{ width: `${(s.assigned / max) * 100}%`, position: 'absolute' }} />
                  </div>
                </td>
                <td className="num">{s.rate === null ? '—' : `${Math.round(s.rate * 100)}%`}</td>
                <td className="small">{s.lastAssigned ? formatMD(s.lastAssigned) : 'なし'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted small">充足率 = 割当 ÷ 〇。〇が多いのに充足率が低い講師ほど「入りたいのに入れていない」状態です。</p>
      </section>
    </>
  )
}
