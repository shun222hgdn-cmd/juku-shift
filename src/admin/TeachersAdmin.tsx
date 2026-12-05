import { useState } from 'react'
import { api, type Teacher } from '../api'
import { errorMessage, useDialog, useToast } from '../components/ui'

export function TeachersAdmin({ teachers, onChanged }: { teachers: Teacher[]; onChanged: () => void }) {
  const toast = useToast()
  const dialog = useDialog()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null)

  async function run(fn: () => Promise<void>, msg: string) {
    setBusy(true)
    try {
      await fn()
      toast(msg)
      onChanged()
    } catch (e) {
      toast(errorMessage(e), true)
    } finally {
      setBusy(false)
    }
  }

  const active = teachers.filter((t) => t.active)
  const inactive = teachers.filter((t) => !t.active)

  function move(t: Teacher, dir: -1 | 1) {
    const i = active.indexOf(t)
    const other = active[i + dir]
    if (!other) return
    // 並び順を振り直してから入れ替える
    const order = active.map((x) => x.id)
    ;[order[i], order[i + dir]] = [order[i + dir], order[i]]
    run(async () => {
      await Promise.all(order.map((id, idx) => api.updateTeacher(id, { sort_order: idx })))
    }, '並び順を変更しました')
  }

  return (
    <>
      <section className="card">
        <div className="sec-head">
          <h2>講師を追加</h2>
        </div>
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault()
            if (!name.trim()) return
            run(async () => {
              await api.addTeacher(name)
              setName('')
            }, `${name.trim()} さんを追加しました`)
          }}
        >
          <input type="text" className="grow" style={{ width: 'auto' }} value={name} onChange={(e) => setName(e.target.value)} placeholder="氏名" maxLength={40} />
          <button className="btn primary" disabled={busy || !name.trim()}>追加</button>
        </form>
      </section>

      <section className="card">
        <div className="sec-head">
          <h2>在籍中の講師</h2>
          <span className="sub">{active.length}人</span>
        </div>
        <p className="hint">座番は座席表（PDF）に載ります。空欄でも使えます。この順番が、講師の名前選択とシフト表の並び順になります。退職した講師は「退職」で一覧から外れます（過去のシフトは残ります）。</p>
        <table className="list">
          <tbody>
            {active.map((t, i) => (
              <tr key={t.id}>
                <td>
                  {editing?.id === t.id ? (
                    <form
                      className="row"
                      onSubmit={(e) => {
                        e.preventDefault()
                        run(async () => {
                          await api.updateTeacher(t.id, { name: editing.name.trim() })
                          setEditing(null)
                        }, '名前を変更しました')
                      }}
                    >
                      <input type="text" className="grow" style={{ width: 'auto' }} value={editing.name} onChange={(e) => setEditing({ id: t.id, name: e.target.value })} maxLength={40} autoFocus />
                      <button className="btn small primary" disabled={busy || !editing.name.trim()}>保存</button>
                      <button type="button" className="btn small" onClick={() => setEditing(null)}>やめる</button>
                    </form>
                  ) : (
                    <b>{t.name}</b>
                  )}
                </td>
                <td style={{ width: 90 }}>
                  <SeatInput value={t.seat ?? ''} disabled={busy} onSave={(v) => run(() => api.updateTeacher(t.id, { seat: v }), v ? `${t.name} さんの座番を ${v} にしました` : '座番を消しました')} />
                </td>
                <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                  <button className="btn small" disabled={busy || i === 0} onClick={() => move(t, -1)} aria-label="上へ">↑</button>{' '}
                  <button className="btn small" disabled={busy || i === active.length - 1} onClick={() => move(t, 1)} aria-label="下へ">↓</button>{' '}
                  <button className="btn small" disabled={busy} onClick={() => setEditing({ id: t.id, name: t.name })}>名前変更</button>{' '}
                  <button
                    className="btn small danger"
                    disabled={busy}
                    onClick={async () => (await dialog.confirm(`${t.name} さんを退職扱いにしますか？
（過去のシフト記録は残り、あとから在籍に戻せます）`, { ok: '退職にする', danger: true })) && run(() => api.updateTeacher(t.id, { active: false }), '退職扱いにしました')}
                  >
                    退職
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {inactive.length > 0 && (
        <section className="card">
          <div className="sec-head">
            <h2>退職した講師</h2>
            <span className="sub">{inactive.length}人</span>
          </div>
          <table className="list">
            <tbody>
              {inactive.map((t) => (
                <tr key={t.id} className="dim">
                  <td>{t.name}</td>
                  <td style={{ textAlign: 'right' }}>
                    <button className="btn small" disabled={busy} onClick={() => run(() => api.updateTeacher(t.id, { active: true, sort_order: active.length }), '在籍に戻しました')}>
                      在籍に戻す
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  )
}

/** 座番の入力欄。入力欄から離れたとき（または Enter）に保存する */
function SeatInput({ value, disabled, onSave }: { value: string; disabled: boolean; onSave: (v: string) => void }) {
  const [v, setV] = useState(value)
  const commit = () => {
    const next = v.trim()
    if (next !== value) onSave(next)
  }
  return (
    <label className="seat-input">
      <span>座番</span>
      <input
        type="text"
        value={v}
        maxLength={6}
        disabled={disabled}
        onChange={(e) => setV(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
      />
    </label>
  )
}
