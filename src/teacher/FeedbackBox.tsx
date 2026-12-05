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
      toast('送信しました。ありがとうございます。')
    } catch (e) {
      toast(errorMessage(e), true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <section className="card">
        <div className="sec-head">
          <h2>意見箱</h2>
          <span className="sub">匿名で運営に届きます</span>
        </div>
        <p className="small" style={{ color: 'var(--ink-2)' }}>
          名前は送られません。運営からも誰が書いたかは分かりません。シフトのこと、仕事のこと、教室の環境のことなど、気になったことを書いてください。
        </p>
        <div className="pills" role="radiogroup" aria-label="種類">
          {FEEDBACK_CATEGORIES.map((c) => (
            <button key={c} type="button" role="radio" aria-checked={category === c} className={category === c ? 'on' : ''} onClick={() => setCategory(c)}>
              {c}
            </button>
          ))}
        </div>
        <label className="field">
          内容
          <textarea value={body} onChange={(e) => setBody(e.target.value)} maxLength={2000} rows={5} />
        </label>
        <div className="row between">
          <span className="hint">{body.length} / 2000</span>
          <button className="btn primary" onClick={send} disabled={busy || !body.trim()}>
            {busy ? '送信中…' : '送信する'}
          </button>
        </div>
      </section>

      <section className="card">
        <div className="sec-head">
          <h2>運営からの回答</h2>
        </div>
        {list.error && <ErrorBox message={list.error} onRetry={list.reload} />}
        {!list.data && !list.error && <Loading />}
        {list.data?.length === 0 && <p className="muted">まだ公開された回答はありません。</p>}
        <div>
          {list.data?.map((f) => (
            <article key={f.id} className="fb">
              <div className="meta">
                <span className="cat">{f.category}</span>
                <span>{f.created_on.replace(/-/g, '/')}</span>
              </div>
              <p className="body">{f.body}</p>
              {f.reply && (
                <p className="reply">
                  <b>運営より：</b>
                  {f.reply}
                </p>
              )}
            </article>
          ))}
        </div>
      </section>
    </>
  )
}
