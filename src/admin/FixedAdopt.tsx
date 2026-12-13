import { useState } from 'react'
import { api, type Teacher, type TeacherFixedRow } from '../api'
import { ErrorBox, Loading, Modal, errorMessage, useLoad, useToast } from '../components/ui'
import { DAY_LABELS, PERIODS, periodLabel } from '../lib/dates'

/** 1マスに名前を出す人数（それより多いと「ほか◯人」にまとめる） */
const MAX_SHOW = 4

/** 運営：講師の「固定で入れる曜日・時限」を1枚の週カレンダーで。マスを押すと採用・追加できる */
export function FixedAdopt({ teachers, onChanged }: { teachers: Teacher[]; onChanged: () => void }) {
  const toast = useToast()
  const { data, error, reload } = useLoad(() => api.listTeacherFixed(), [])
  const [open, setOpen] = useState<{ dow: number; period: number } | null>(null)
  const [busy, setBusy] = useState(false)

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

  const active = teachers.filter((t) => t.active)
  const byId = new Map(teachers.map((t) => [t.id, t]))
  const order = new Map(teachers.map((t, i) => [t.id, i]))
  const rows = data.filter((f) => byId.get(f.teacher_id)?.active)
  const at = (dow: number, period: number) =>
    rows
      .filter((f) => f.dow === dow && f.period === period)
      .sort((a, b) => Number(b.adopted) - Number(a.adopted) || (order.get(a.teacher_id) ?? 0) - (order.get(b.teacher_id) ?? 0))
  const waiting = rows.filter((f) => !f.adopted).length
  const cell = open ? at(open.dow, open.period) : []
  const addable = open ? active.filter((t) => !cell.some((f) => f.teacher_id === t.id)) : []

  return (
    <section className="card">
      <div className="sec-head">
        <h2>固定で入れる曜日・時限</h2>
        {waiting > 0 && <span className="badge warn">未採用 {waiting}</span>}
      </div>
      <div className="tc-legend">
        <span><i className="tc-k fa-on">採用中</i></span>
        <span><i className="tc-k fa-wait">未採用</i></span>
      </div>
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
                        <span className="fa-plus">＋</span>
                      </button>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {open && (
        <Modal title={`毎週 ${DAY_LABELS[open.dow - 1]}曜 ${periodLabel(open.period)}${cell.length ? `（${cell.length}人）` : ''}`} onClose={() => setOpen(null)}>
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
                        (n) => (was ? (f.by_admin ? '外しました' : '採用をやめました') : `採用しました${n ? `（シフト表に${n}コマ追加）` : ''}`),
                      )
                    }}
                  >
                    {f.adopted ? (f.by_admin ? '外す' : '採用をやめる') : '採用する'}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {addable.length > 0 && (
            <AddTeacher
              teachers={addable}
              busy={busy}
              onAdd={(id) =>
                run(
                  () => api.addTeacherFixed(id, open.dow, open.period),
                  (n) => `追加しました${n ? `（シフト表に${n}コマ追加）` : ''}`,
                )
              }
            />
          )}
        </Modal>
      )}
    </section>
  )
}

function AddTeacher({ teachers, busy, onAdd }: { teachers: Teacher[]; busy: boolean; onAdd: (id: string) => void }) {
  const [id, setId] = useState('')
  return (
    <div className="fa-add">
      <select value={id} onChange={(e) => setId(e.target.value)} aria-label="追加する講師">
        <option value="">講師を選ぶ</option>
        {teachers.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
          </option>
        ))}
      </select>
      <button
        className="btn primary"
        disabled={!id || busy}
        onClick={() => {
          onAdd(id)
          setId('')
        }}
      >
        ＋ 追加
      </button>
    </div>
  )
}
