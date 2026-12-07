import { useState } from 'react'
import { api, type Recruit, type Teacher } from '../api'
import { usePolling } from '../components/Chat'
import { AdminLineCard } from './AdminLineCard'
import { ErrorBox, Loading, errorMessage, useDialog, useToast } from '../components/ui'
import { APP_URL } from '../lib/appUrl'
import { PERIODS, addDays, formatMD, todayJST } from '../lib/dates'

/** 「12/9(水) 6限 18:30〜19:55」 */
export function recruitWhen(r: Pick<Recruit, 'slot_date' | 'period'>) {
  const p = PERIODS[r.period - 1]
  return `${formatMD(r.slot_date)} ${r.period}限${p ? ` ${p.start}〜${p.end}` : ''}`
}

/** LINE に貼る連絡文。生徒の名前は出さず、学年と科目だけにする */
export function recruitMessage(r: Recruit) {
  const who = r.students
    .split('・')
    .map((s) => s.match(/\(([^)]*)\)/)?.[1] ?? '')
    .filter(Boolean)
    .join('・')
  return `【急募】${recruitWhen(r)}\n${who ? `${who} の` : ''}授業に入れる講師を探しています。${r.note ? `\n${r.note}` : ''}\n入れる方はアプリの「急募」から「入れます」を押してください。\n${APP_URL}`
}

/** 運営：急募（代理講師の募集）の一覧。手を挙げた人から選ぶ */
export function RecruitAdmin({ teachers, onChanged }: { teachers: Teacher[]; onChanged: () => void }) {
  const toast = useToast()
  const dialog = useDialog()
  const [list, setList] = useState<Recruit[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [recent, setRecent] = useState<Map<string, number>>(new Map())
  const [busy, setBusy] = useState(false)
  const names = new Map(teachers.map((t) => [t.id, t.name]))

  async function load() {
    try {
      const today = todayJST()
      const [rs, as] = await Promise.all([api.recruitAdminList(), api.getAssignments(addDays(today, -27), today)])
      const m = new Map<string, number>()
      for (const a of as) if (a.teacher_id) m.set(a.teacher_id, (m.get(a.teacher_id) ?? 0) + 1)
      setRecent(m)
      setList(rs)
      setError(null)
    } catch (e) {
      setError(errorMessage(e))
    }
  }
  usePolling(load, 15000, [])

  async function act(fn: () => Promise<unknown>, msg: string) {
    setBusy(true)
    try {
      await fn()
      toast(msg)
      await load()
      onChanged()
    } catch (e) {
      toast(errorMessage(e), true)
    } finally {
      setBusy(false)
    }
  }

  async function copy(r: Recruit) {
    const text = recruitMessage(r)
    try {
      await navigator.clipboard.writeText(text)
      toast('LINE用の連絡文をコピーしました')
    } catch {
      dialog.show('連絡文（選択してコピーしてください）', <textarea readOnly value={text} rows={7} onFocus={(e) => e.currentTarget.select()} />)
    }
  }

  if (error && !list) return <ErrorBox message={error} onRetry={load} />
  if (!list) return <Loading />

  const open = list.filter((r) => r.status === 'open')
  const closed = list.filter((r) => r.status !== 'open')

  return (
    <>
      <section className="card">
        <div className="sec-head">
          <h2>
            急募 <span className="sub">募集中 {open.length}件</span>
          </h2>
        </div>
        {open.length === 0 && <p className="empty">募集中のものはありません</p>}
        <div className="rc-list">
          {open.map((r) => (
            <div key={r.id} className="rc">
              <div className="rc-head">
                <b>{recruitWhen(r)}</b>
                {r.seat != null && <span className="seatno">{r.seat}</span>}
                <span className="rc-st">{r.students}</span>
              </div>
              {r.requested_by && <p className="rc-by">{names.get(r.requested_by) ?? '（削除済み）'}が出した募集</p>}
              {r.note && <p className="rc-note">{r.note}</p>}
              <div className="rc-apps">
                {(r.applicants ?? []).length === 0 ? (
                  <span className="muted small">まだ手を挙げた講師はいません</span>
                ) : (
                  (r.applicants ?? []).map((a) => (
                    <div key={a.teacher_id} className="rc-app">
                      <b>{names.get(a.teacher_id) ?? '（削除済み）'}</b>
                      <span className="muted small">最近4週 {recent.get(a.teacher_id) ?? 0}コマ</span>
                      <span className="grow" />
                      <button
                        className="btn small primary"
                        disabled={busy}
                        onClick={async () =>
                          (await dialog.confirm(`${names.get(a.teacher_id)}に決めますか？\n${recruitWhen(r)} の授業に入ります。`, { ok: '決める' })) &&
                          act(() => api.recruitChoose(r.id, a.teacher_id), `${names.get(a.teacher_id)}に決めました`)
                        }
                      >
                        この人に決める
                      </button>
                    </div>
                  ))
                )}
              </div>
              <div className="rc-foot">
                <button className="btn small" onClick={() => copy(r)}>LINE用の連絡文をコピー</button>
                <span className="grow" />
                <button
                  className="btn small danger"
                  disabled={busy}
                  onClick={async () =>
                    (await dialog.confirm('この募集をやめますか？（授業は講師未定のまま残ります）', { ok: 'やめる', danger: true })) && act(() => api.recruitCancel(r.id), '募集をやめました')
                  }
                >
                  募集をやめる
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      {closed.length > 0 && (
        <section className="card">
          <div className="sec-head">
            <h2>終わった募集</h2>
          </div>
          <table className="list">
            <tbody>
              {closed.map((r) => (
                <tr key={r.id} className="dim">
                  <td>{recruitWhen(r)}</td>
                  <td>{r.students}</td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    {r.status === 'filled' ? `${names.get(r.chosen_teacher ?? '') ?? '—'} に決定` : '取りやめ'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      <AdminLineCard />
    </>
  )
}
