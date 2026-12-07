import { useEffect, useState } from 'react'
import { api, type AdminLineStatus } from '../api'
import { errorMessage, useDialog, useToast } from '../components/ui'

const OA = '@686jwqfp'
const day = (iso: string) => new Date(iso).toLocaleDateString('ja-JP', { month: 'numeric', day: 'numeric' })

/** 運営：前日19時から当日までに急募が出たら、LINEにすぐ届く（毎日19時に、明日のまだ埋まっていない急募もまとめて届く） */
export function AdminLineCard() {
  const toast = useToast()
  const dialog = useDialog()
  const [st, setSt] = useState<AdminLineStatus | null>(null)
  const [busy, setBusy] = useState(false)

  const load = () =>
    api
      .adminLineStatus()
      .then(setSt)
      .catch(() => {})
  useEffect(() => {
    load()
  }, [])

  // 番号を出している間は、つながったかを見に行く
  const waiting = !!st?.code
  const count = st?.links.length ?? 0
  useEffect(() => {
    if (!waiting) return
    const id = setInterval(async () => {
      const s = await api.adminLineStatus().catch(() => null)
      if (!s) return
      if (s.links.length > count) toast('LINEとつながりました')
      setSt(s)
    }, 4000)
    return () => clearInterval(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting, count])

  if (!st) return null

  async function issue() {
    setBusy(true)
    try {
      const code = await api.adminLineCode()
      setSt((s) => (s ? { ...s, code } : s))
    } catch (e) {
      toast(errorMessage(e), true)
    } finally {
      setBusy(false)
    }
  }

  async function unlink(id: string, name: string) {
    if (!(await dialog.confirm(`${name || 'このLINE'}への通知を止めますか？`, { ok: '止める', danger: true }))) return
    try {
      await api.adminLineUnlink(id)
      load()
    } catch (e) {
      toast(errorMessage(e), true)
    }
  }

  return (
    <section className="card line-card">
      <div className="sec-head">
        <h2>
          <span className="line-badge" aria-hidden>
            LINE
          </span>
          直前の急募をすぐ通知
        </h2>
        {!st.code && (
          <button className="btn small line-btn" disabled={busy} onClick={issue}>
            {st.links.length ? 'もう1人つなぐ' : 'つなぐ'}
          </button>
        )}
      </div>

      {st.links.length > 0 && (
        <ul className="line-admins">
          {st.links.map((l) => (
            <li key={l.id}>
              <b>{l.name || 'LINE'}</b>
              <span className="muted small">{day(l.linked_at)}から</span>
              <button className="link small" onClick={() => unlink(l.id, l.name)}>
                止める
              </button>
            </li>
          ))}
        </ul>
      )}

      {st.code && (
        <div className="line-steps">
          <div className="line-step">
            <b>1</b>
            <a className="btn line-btn" href={`https://line.me/R/ti/p/${OA}`} target="_blank" rel="noreferrer">
              友だち追加
            </a>
          </div>
          <div className="line-step">
            <b>2</b>
            <a className="btn line-btn" href={`https://line.me/R/oaMessage/${OA}/?${st.code}`} target="_blank" rel="noreferrer">
              番号を送る
            </a>
            <span className="line-code" aria-label="番号">
              {st.code}
            </span>
          </div>
          <button className="link small" disabled={busy} onClick={issue}>
            番号を出し直す
          </button>
        </div>
      )}

      <details className="line-sample">
        <summary>届くメッセージ</summary>
        <p className="muted small">前日19時から当日までに急募が出たとき／毎日19時に、明日のまだ埋まっていない急募</p>
        <pre>{`【緊急】今日の急募が出ました
12/8(火) 6限 17:00〜18:25
出した人：山下先生
生徒：田中(中2/数)
理由：体調不良のため

代わりに入れる講師を探してください。
https://shun222hgdn-cmd.github.io/juku-shift/`}</pre>
      </details>
    </section>
  )
}
