import { useState } from 'react'
import { api, FEEDBACK_CATEGORIES, type FeedbackCategory } from '../api'
import { ErrorBox, Loading, errorMessage, useLoad, useToast } from '../components/ui'

export function FeedbackBox() {
  const toast = useToast()
  const [category, setCategory] = useState<FeedbackCategory>('シフト')
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const list = useLoad(() => api.listFeedback(), [])

  async function send() {
    setBusy(true)
    try {
      await api.sendFeedback(category, body)
      setBody('')
      toast('匿名で送信しました。ありがとうございます。')
    } catch (e) {
      toast(errorMessage(e), true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <section className="card">
        <h2>意見箱（匿名）</h2>
        <p className="muted">
          名前は送信されません。講師は全員共通のアカウントでログインしているため、運営側からも誰が書いたかは分かりません。
          日付も「日」単位でしか記録されません。
        </p>
        <label className="field">
          種類
          <select value={category} onChange={(e) => setCategory(e.target.value as FeedbackCategory)}>
            {FEEDBACK_CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label className="field">
          内容
          <textarea value={body} onChange={(e) => setBody(e.target.value)} maxLength={2000} rows={5} />
          <span className="hint">{body.length}/2000</span>
        </label>
        <button className="btn primary" onClick={send} disabled={busy || !body.trim()}>
          {busy ? '送信中…' : '匿名で送る'}
        </button>
      </section>

      <section className="card">
        <h2>運営からの回答</h2>
        {list.error && <ErrorBox message={list.error} onRetry={list.reload} />}
        {!list.data && !list.error && <Loading />}
        {list.data?.length === 0 && <p className="muted">まだ公開された回答はありません。</p>}
        <div className="stack">
          {list.data?.map((f) => (
            <article key={f.id} className="fb">
              <div className="row">
                <span className="badge">{f.category}</span>
                <span className="muted small">{f.created_on}</span>
              </div>
              <p className="body">{f.body}</p>
              {f.reply && <p className="reply"><b>運営：</b>{f.reply}</p>}
            </article>
          ))}
        </div>
      </section>
    </>
  )
}
