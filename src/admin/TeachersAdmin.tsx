import { useState } from 'react'
import { api, type Teacher } from '../api'
import { FixedAdopt } from './FixedAdopt'
import { errorMessage, useDialog, useLoad, useToast } from '../components/ui'

export function TeachersAdmin({ teachers, onChanged }: { teachers: Teacher[]; onChanged: () => void }) {
  const toast = useToast()
  const dialog = useDialog()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null)
  const pw = useLoad(() => api.teachersWithPassword(), [])
  const hasPw = new Set(pw.data ?? [])

  async function remove(t: Teacher) {
    let n = 0
    try {
      n = await api.countTeacherAssignments(t.id)
    } catch (e) {
      return toast(errorMessage(e), true)
    }
    const ok = await dialog.confirm(
      `${t.name}を削除しますか？元に戻せません。

いっしょに消えるもの：
・これまでの希望の提出
・チャットのやりとり
・過去のシフトの担当（${n}コマ）…過去のシフト表・座席表からも消えます`,
      { ok: '削除する', danger: true },
    )
    if (ok) run(() => api.deleteTeacher(t.id), `${t.name}を削除しました`)
  }

  async function resetPassword(t: Teacher) {
    const ok = await dialog.confirm(
      `${t.name}のパスワードをリセットしますか？
今ログインしている端末もすべてログアウトされます。
次に ${t.name}がアプリを開くと、新しいパスワードを自分で決められます。
（リセットしたら、なるべく早く本人に開いてもらってください）`,
      { ok: 'リセットする', danger: true },
    )
    if (!ok) return
    await run(() => api.resetTeacherPassword(t.id), `${t.name}のパスワードをリセットしました`)
    pw.reload()
  }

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
      <FixedAdopt teachers={teachers} onChanged={onChanged} />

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
            }, `${name.trim()}を追加しました`)
          }}
        >
          <input
            type="text"
            className="grow"
            style={{ width: 'auto' }}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="氏名"
            maxLength={40}
          />
          <button className="btn primary" disabled={busy || !name.trim()}>
            追加
          </button>
        </form>
      </section>

      <section className="card">
        <div className="sec-head">
          <h2>在籍中の講師</h2>
          <span className="sub">{active.length}人</span>
        </div>
        <p className="hint">この順番が、講師の名前選択とシフト表の並び順になります。退職した講師は「退職」で一覧から外れます（過去のシフトは残ります）。</p>
        <p className="hint">パスワードは講師が初めて開いたときに自分で決めます。忘れたと言われたら「パスワードをリセット」を押してください。</p>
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
                      <input
                        type="text"
                        className="grow"
                        style={{ width: 'auto' }}
                        value={editing.name}
                        onChange={(e) => setEditing({ id: t.id, name: e.target.value })}
                        maxLength={40}
                        autoFocus
                      />
                      <button className="btn small primary" disabled={busy || !editing.name.trim()}>
                        保存
                      </button>
                      <button type="button" className="btn small" onClick={() => setEditing(null)}>
                        やめる
                      </button>
                    </form>
                  ) : (
                    <>
                      <b>{t.name}</b>
                      {pw.data && (
                        <span className={`pw-state${hasPw.has(t.id) ? '' : ' none'}`}>{hasPw.has(t.id) ? 'パスワード設定済み' : 'パスワード未設定'}</span>
                      )}
                    </>
                  )}
                </td>
                <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                  {hasPw.has(t.id) && (
                    <>
                      <button className="btn small" disabled={busy} onClick={() => resetPassword(t)}>
                        パスワードをリセット
                      </button>{' '}
                    </>
                  )}
                  <button className="btn small" disabled={busy || i === 0} onClick={() => move(t, -1)} aria-label="上へ">
                    ↑
                  </button>{' '}
                  <button className="btn small" disabled={busy || i === active.length - 1} onClick={() => move(t, 1)} aria-label="下へ">
                    ↓
                  </button>{' '}
                  <button className="btn small" disabled={busy} onClick={() => setEditing({ id: t.id, name: t.name })}>
                    名前変更
                  </button>{' '}
                  <button
                    className="btn small danger"
                    disabled={busy}
                    onClick={async () =>
                      (await dialog.confirm(
                        `${t.name}を退職扱いにしますか？
（過去のシフト記録は残り、あとから在籍に戻せます）`,
                        { ok: '退職にする', danger: true },
                      )) && run(() => api.updateTeacher(t.id, { active: false }), '退職扱いにしました')
                    }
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
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    <button
                      className="btn small"
                      disabled={busy}
                      onClick={() => run(() => api.updateTeacher(t.id, { active: true, sort_order: active.length }), '在籍に戻しました')}
                    >
                      在籍に戻す
                    </button>{' '}
                    <button className="btn small danger" disabled={busy} onClick={() => remove(t)}>
                      削除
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
