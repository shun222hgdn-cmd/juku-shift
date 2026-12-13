import { useState } from 'react'
import { api, type Teacher, type TeacherFixedRow } from '../api'
import { ErrorBox, Loading, Modal, errorMessage, useLoad, useToast } from '../components/ui'
import { DAY_LABELS, PERIODS, periodLabel } from '../lib/dates'

/** 1マスに名前を出す人数（それより多いと「ほか◯人」にまとめる） */
const MAX_SHOW = 4

/** 運営：講師の「固定で入れる曜日・時限」を1枚の週カレンダーで。マスを押すと採用できる（講師の追加は講師本人だけ） */
export function FixedAdopt({ teachers, onChanged }: { teachers: Teacher[]; onChanged: () => void }) {
  const toast = useToast()
  const { data, error, reload } = useLoad(() => api.listTeacherFixed(), [])
  const [open, setOpen] = useState<{ dow: number; period: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const [view, setView] = useState<'all' | 'teacher'>('all')

  async function run(fn: () => Promise<number>, msg: (n: number) => string) {
    setBusy(true)
    try {
      const n = await fn()
      toast(msg(n))
      reload()
      onChanged()
    } catch (e) {
      toast(errorMessage(e), true)
    } finally {
      setBusy(false)
    }
  }

  if (error) return <ErrorBox message={error} onRetry={reload} />
  if (!data) return <Loading />

  const byId = new Map(teachers.map((t) => [t.id, t]))
  const order = new Map(teachers.map((t, i) => [t.id, i]))
  const rows = data.filter((f) => byId.get(f.teacher_id)?.active)
  const at = (dow: number, period: number) =>
    rows
      .filter((f) => f.dow === dow && f.period === period)
      .sort((a, b) => Number(b.adopted) - Number(a.adopted) || (order.get(a.teacher_id) ?? 0) - (order.get(b.teacher_id) ?? 0))
  const waiting = rows.filter((f) => !f.adopted).length
  const cell = open ? at(open.dow, open.period) : []

  return (
    <section className="card">
      <div className="sec-head">
        <h2>固定で入れる曜日・時限</h2>
        {waiting > 0 && <span className="badge warn">未採用 {waiting}</span>}
      </div>
      <div className="mode-switch fa-view" role="tablist" aria-label="表示">
        <button role="tab" aria-selected={view === 'all'} className={view === 'all' ? 'on' : ''} onClick={() => setView('all')}>
          全体
        </button>
        <button role="tab" aria-selected={view === 'teacher'} className={view === 'teacher' ? 'on' : ''} onClick={() => setView('teacher')}>
          講師ごと
        </button>
      </div>
      <div className="tc-legend">
        <span>
          <i className="tc-k fa-on">採用中</i>
        </span>
        <span>
          <i className="tc-k fa-wait">{view === 'teacher' ? '採用する' : '未採用'}</i>
        </span>
      </div>
      {view === 'teacher' ? (
        <ByTeacher
          teachers={teachers.filter((t) => t.active)}
          rows={rows}
          busy={busy}
          onAdopt={(f) =>
            run(
              () => api.adoptTeacherFixed(f.teacher_id, f.dow, f.period, true),
              (n) => `採用しました${n ? `（シフト表に${n}コマ追加）` : ''}`,
            )
          }
        />
      ) : (
        <div className="fa-wrap">
          <table className="tc-grid fa-big">
            <thead>
              <tr>
                <th />
                {DAY_LABELS.map((d) => (
                  <th key={d}>{d}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {PERIODS.map((p) => (
                <tr key={p.no}>
                  <th>
                    {p.no}限<small>{p.start}</small>
                  </th>
                  {DAY_LABELS.map((d, i) => {
                    const list = at(i + 1, p.no)
                    return (
                      <td key={d} className="fa-slot">
                        {list.length === 0 ? (
                          <div className="fa-empty" />
                        ) : (
                          <button onClick={() => setOpen({ dow: i + 1, period: p.no })} aria-label={`${d}曜${p.no}限 ${list.length}人`}>
                            {list.slice(0, list.length > MAX_SHOW ? MAX_SHOW - 1 : MAX_SHOW).map((f) => (
                              <span key={f.teacher_id} className={f.adopted ? 'fa-on' : 'fa-wait'}>
                                {byId.get(f.teacher_id)?.name.replace(/先生$/, '')}
                              </span>
                            ))}
                            {list.length > MAX_SHOW && (
                              <span className={`fa-more${list.slice(MAX_SHOW - 1).some((f) => !f.adopted) ? ' wait' : ''}`}>
                                ほか{list.length - MAX_SHOW + 1}人
                              </span>
                            )}
                          </button>
                        )}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {open && (
        <Modal
          title={`毎週 ${DAY_LABELS[open.dow - 1]}曜 ${periodLabel(open.period)}${cell.length ? `（${cell.length}人）` : ''}`}
          onClose={() => setOpen(null)}
        >
          {cell.length > 0 && (
            <ul className="fa-list">
              {cell.map((f: TeacherFixedRow) => (
                <li key={f.teacher_id}>
                  <b>{byId.get(f.teacher_id)?.name}</b>
                  <span className={`badge${f.adopted ? '' : ' warn'}`}>{f.adopted ? '採用中' : '未採用'}</span>
                  <span className="grow" />
                  <button
                    className={f.adopted ? 'btn small' : 'btn small primary'}
                    disabled={busy}
                    onClick={() => {
                      const was = f.adopted
                      run(
                        () => api.adoptTeacherFixed(f.teacher_id, f.dow, f.period, !was),
                        (n) => (was ? '採用をやめました' : `採用しました${n ? `（シフト表に${n}コマ追加）` : ''}`),
                      )
                    }}
                  >
                    {f.adopted ? '採用をやめる' : '採用する'}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Modal>
      )}
    </section>
  )
}

/** 講師ごとの週カレンダー。未採用のマスをタップすると採用する（やめるのは「全体」から） */
function ByTeacher({ teachers, rows, busy, onAdopt }: { teachers: Teacher[]; rows: TeacherFixedRow[]; busy: boolean; onAdopt: (f: TeacherFixedRow) => void }) {
  const list = teachers.map((t) => ({ t, slots: rows.filter((f) => f.teacher_id === t.id) })).filter((x) => x.slots.length > 0)
  if (list.length === 0) return <p className="muted">まだ誰も登録していません</p>
  return (
    <div className="tc-weeks">
      {list.map(({ t, slots }) => {
        const at = new Map(slots.map((f) => [`${f.dow}_${f.period}`, f]))
        const wait = slots.filter((f) => !f.adopted).length
        return (
          <section key={t.id} className="tc-week">
            <header>
              <b>{t.name}</b>
              {wait > 0 ? <span className="badge warn">未採用 {wait}</span> : <span className="muted">採用中 {slots.length}</span>}
            </header>
            <table className="tc-grid">
              <thead>
                <tr>
                  <th />
                  {DAY_LABELS.map((d) => (
                    <th key={d}>{d}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {PERIODS.map((p) => (
                  <tr key={p.no}>
                    <th>{p.start}</th>
                    {DAY_LABELS.map((d, i) => {
                      const f = at.get(`${i + 1}_${p.no}`)
                      if (!f) return <td key={d} className="no" />
                      if (f.adopted)
                        return (
                          <td key={d} className="fa-cell">
                            <span className="fa-on">採用中</span>
                          </td>
                        )
                      return (
                        <td key={d} className="fa-cell">
                          <button className="fa-wait" disabled={busy} aria-label={`${t.name} ${d}曜${p.no}限を採用する`} onClick={() => onAdopt(f)}>
                            採用する
                          </button>
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )
      })}
    </div>
  )
}
