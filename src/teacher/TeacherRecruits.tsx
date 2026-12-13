import { useState } from 'react'
import { api, type Recruit, type TeacherAuth } from '../api'
import { usePolling } from '../components/Chat'
import { ErrorBox, Loading, errorMessage, useDialog, useToast } from '../components/ui'
import { recruitWhen } from '../admin/RecruitAdmin'

/** 講師：急募の一覧。「入れます」を押すと運営に伝わる */
export function TeacherRecruits({ auth, onChange }: { auth: TeacherAuth; onChange: () => void }) {
  const toast = useToast()
  const dialog = useDialog()
  const [list, setList] = useState<Recruit[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  async function load() {
    try {
      setList(await api.recruitList(auth))
      setError(null)
    } catch (e) {
      setError(errorMessage(e))
    }
  }
  usePolling(load, 20000, [auth.token])

  async function answer(r: Recruit, ok: boolean) {
    setBusy(r.id)
    try {
      await api.recruitApply(auth, r.id, ok)
      toast(ok ? '運営に「入れます」と伝えました' : '取り消しました')
      await load()
      onChange()
    } catch (e) {
      toast(errorMessage(e), true)
      load()
    } finally {
      setBusy(null)
    }
  }

  async function withdraw(r: Recruit) {
    if (
      !(await dialog.confirm(
        `${recruitWhen(r)} の急募を取り下げますか？
授業はあなたの担当に戻ります。`,
        { ok: '取り下げる' },
      ))
    )
      return
    setBusy(r.id)
    try {
      await api.recruitWithdraw(auth, r.id)
      toast('取り下げました')
      await load()
      onChange()
    } catch (e) {
      toast(errorMessage(e), true)
      load()
    } finally {
      setBusy(null)
    }
  }

  if (error && !list) return <ErrorBox message={error} onRetry={load} />
  if (!list) return <Loading />

  return (
    <section className="card">
      <div className="sec-head">
        <h2>急募</h2>
      </div>
      {list.length === 0 && <p className="empty">いま募集はありません</p>}
      <div className="rc-list">
        {list.map((r) => (
          <div key={r.id} className={`rc${r.status !== 'open' ? ' done' : ''}${r.applied && r.status === 'open' ? ' applied' : ''}`}>
            <div className="rc-head">
              <b>{recruitWhen(r)}</b>
              {r.seat != null && <span className="seatno">{r.seat}</span>}
              {r.mine && <span className="rc-tag">あなたの授業</span>}
            </div>
            <div className="rc-st">{r.students}</div>
            {r.note && <p className="rc-note">{r.note}</p>}
            {r.mine ? (
              r.status === 'open' ? (
                <div className="rc-foot">
                  <span className="muted small">運営が代わりを決めるまでお待ちください</span>
                  <span className="grow" />
                  <button className="link small" disabled={busy === r.id} onClick={() => withdraw(r)}>
                    取り下げる
                  </button>
                </div>
              ) : (
                <p className="muted small">{r.status === 'filled' ? '代わりの講師が決まりました' : '取り下げました'}</p>
              )
            ) : r.status === 'open' ? (
              r.applied ? (
                <div className="rc-foot">
                  <span className="rc-ok">「入れます」と伝えました。運営が決めるまでお待ちください</span>
                  <span className="grow" />
                  <button className="link small" disabled={busy === r.id} onClick={() => answer(r, false)}>
                    取り消す
                  </button>
                </div>
              ) : (
                <button className="btn primary block" disabled={busy === r.id} onClick={() => answer(r, true)}>
                  入れます
                </button>
              )
            ) : r.chosen_me ? (
              <p className="rc-won">あなたに決まりました。よろしくお願いします</p>
            ) : (
              <p className="muted small">{r.status === 'filled' ? 'ほかの講師に決まりました' : '募集は終わりました'}</p>
            )}
          </div>
        ))}
      </div>
    </section>
  )
}
