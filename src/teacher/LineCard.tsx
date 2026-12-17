import { useEffect, useState } from 'react'
import { api, type LineStatus, type TeacherAuth } from '../api'
import { errorMessage, useDialog, useToast } from '../components/ui'

const OA = '@686jwqfp'

/** 講師：LINE通知（勤務の前日にシフトが届く）をつなぐ */
export function LineCard({ auth }: { auth: TeacherAuth }) {
  const toast = useToast()
  const dialog = useDialog()
  const [st, setSt] = useState<LineStatus | null>(null)
  const [busy, setBusy] = useState(false)

  const load = () =>
    api
      .lineStatus(auth)
      .then(setSt)
      .catch(() => {})
  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth.token])

  // 番号を出している間は、つながったかを見に行く
  const waiting = !!st && !st.linked && !!st.code
  useEffect(() => {
    if (!waiting) return
    const id = setInterval(async () => {
      const s = await api.lineStatus(auth).catch(() => null)
      if (s?.linked) toast('LINEとつながりました')
      if (s) setSt(s)
    }, 4000)
    return () => clearInterval(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting, auth.token])

  if (!st || !auth.token) return null

  async function issue() {
    setBusy(true)
    try {
      const code = await api.lineCode(auth)
      setSt({ linked: false, code })
    } catch (e) {
      toast(errorMessage(e), true)
    } finally {
      setBusy(false)
    }
  }

  async function unlink() {
    if (!(await dialog.confirm('LINE通知を止めますか？', { ok: '止める', danger: true }))) return
    try {
      await api.lineUnlink(auth)
      setSt({ linked: false, code: null })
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
          前日のシフト通知
        </h2>
        {st.linked ? (
          <span className="line-on">オン</span>
        ) : (
          !st.code && (
            <button className="btn small line-btn" disabled={busy} onClick={issue}>
              つなぐ
            </button>
          )
        )}
      </div>

      {st.linked ? (
        <div className="line-foot">
          <span className="muted small">勤務の前日18時ごろに届きます</span>
          <button className="link small" onClick={unlink}>
            止める
          </button>
        </div>
      ) : (
        st.code && <LineSteps code={st.code} busy={busy} onReissue={issue} />
      )}
    </section>
  )
}

/** LINE をつなぐ手順（友だち追加 → 番号を送る）。講師・運営で共通 */
export function LineSteps({ code, busy, onReissue }: { code: string; busy: boolean; onReissue: () => void }) {
  return (
    <div className="line-steps">
      <div className="line-step">
        <b>1</b>
        <a className="btn line-btn" href={`https://line.me/R/ti/p/${OA}`} target="_blank" rel="noreferrer">
          友だち追加
        </a>
      </div>
      <div className="line-step">
        <b>2</b>
        <a className="btn line-btn" href={`https://line.me/R/oaMessage/${OA}/?${code}`} target="_blank" rel="noreferrer">
          番号を送る
        </a>
        <span className="line-code" aria-label="番号">
          {code}
        </span>
      </div>
      <button className="link small" disabled={busy} onClick={onReissue}>
        番号を出し直す
      </button>
    </div>
  )
}
