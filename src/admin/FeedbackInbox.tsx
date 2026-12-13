import { useState } from 'react'
import { api, type Feedback } from '../api'
import { ErrorBox, Loading, errorMessage, useDialog, useLoad, useToast } from '../components/ui'

const STATUS: Record<Feedback['status'], string> = { new: '未読', read: '確認済み', done: '対応済み' }

export function FeedbackInbox({ onChanged }: { onChanged: () => void }) {
  const list = useLoad(() => api.listFeedback(), [])
  if (list.error) return <ErrorBox message={list.error} onRetry={list.reload} />
  if (!list.data) return <Loading />
  const refresh = () => {
    list.reload()
    onChanged()
  }
  return (
    <section className="card">
      <div className="sec-head">
        <h2>意見箱</h2>
        <span className="sub">送った人は記録されていません</span>
      </div>
      <p className="hint">
        回答を書いて「講師に公開する」を押すと、講師の意見箱の画面に、意見と回答がいっしょに載ります。「対応済み」にしたものは、2週間たつと自動で消えます。
      </p>
      {list.data.length === 0 && <p className="empty">まだ意見はありません。</p>}
      <div>
        {list.data.map((f) => (
          <FeedbackItem key={f.id} f={f} onChanged={refresh} />
        ))}
      </div>
    </section>
  )
}

function FeedbackItem({ f, onChanged }: { f: Feedback; onChanged: () => void }) {
  const toast = useToast()
  const dialog = useDialog()
  const [reply, setReply] = useState(f.reply)
  const [busy, setBusy] = useState(false)

  async function patch(p: Partial<Pick<Feedback, 'status' | 'reply' | 'is_public'>>, msg: string) {
    setBusy(true)
    try {
      await api.updateFeedback(f.id, p)
      toast(msg)
      onChanged()
    } catch (e) {
      toast(errorMessage(e), true)
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!(await dialog.confirm('この意見を削除しますか？（元に戻せません）', { ok: '削除する', danger: true }))) return
    setBusy(true)
    try {
      await api.deleteFeedback(f.id)
      onChanged()
    } catch (e) {
      toast(errorMessage(e), true)
      setBusy(false)
    }
  }

  const edited = reply.trim() !== f.reply.trim()
  const removeOn = f.status === 'done' && f.done_at ? new Date(Date.parse(f.done_at) + 14 * 86400000) : null

  return (
    <article className={`fb${f.status === 'new' ? ' unread' : ''}${f.is_public ? ' public' : ''}`}>
      <div className="row between">
        <div className="meta">
          <span className="cat">{f.category}</span>
          <span>{f.created_on.replace(/-/g, '/')}</span>
          {f.status === 'new' && <span className="badge warn">未読</span>}
          {removeOn && (
            <span>
              {removeOn.getMonth() + 1}/{removeOn.getDate()} に自動で消えます
            </span>
          )}
        </div>
        <select
          value={f.status}
          disabled={busy}
          onChange={(e) => patch({ status: e.target.value as Feedback['status'] }, '状態を変更しました')}
          style={{ width: 'auto' }}
        >
          {Object.entries(STATUS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </div>
      <p className="body">{f.body}</p>
      <textarea
        value={reply}
        onChange={(e) => setReply(e.target.value)}
        placeholder="回答（講師に公開するときに、いっしょに載ります）"
        maxLength={2000}
        rows={2}
      />
      <div className="fb-actions">
        <button className="btn small danger" onClick={remove} disabled={busy}>
          削除
        </button>
        {f.is_public ? (
          <div className="pub-state">
            <span className="pub-on">講師に公開中</span>
            {edited && (
              <button className="btn primary" disabled={busy} onClick={() => patch({ reply }, '回答を直して公開しました')}>
                この回答で公開し直す
              </button>
            )}
            <button className="btn" disabled={busy} onClick={() => patch({ is_public: false, reply }, '講師から見えないようにしました')}>
              公開をやめる
            </button>
          </div>
        ) : (
          <button className="btn primary pub-btn" disabled={busy} onClick={() => patch({ is_public: true, reply }, '講師に公開しました')}>
            {reply.trim() ? '回答をつけて講師に公開する' : '講師に公開する'}
          </button>
        )}
      </div>
    </article>
  )
}
