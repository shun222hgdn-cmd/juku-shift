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
      <p className="hint">回答を書いて「講師に公開」すると、講師の意見箱画面に質問と回答が載ります。よくある質問への答えに使えます。</p>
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

  return (
    <article className={`fb${f.status === 'new' ? ' unread' : ''}`}>
      <div className="row between">
        <div className="meta">
          <span className="cat">{f.category}</span>
          <span>{f.created_on.replace(/-/g, '/')}</span>
          {f.status === 'new' && <span className="badge warn">未読</span>}
          {f.is_public && <span className="badge ok">講師に公開中</span>}
        </div>
        <select
          value={f.status}
          disabled={busy}
          onChange={(e) => patch({ status: e.target.value as Feedback['status'] }, '状態を変更しました')}
          style={{ width: 'auto' }}
        >
          {Object.entries(STATUS).map(([k, v]) => (
            <option key={k} value={k}>{v}</option>
          ))}
        </select>
      </div>
      <p className="body">{f.body}</p>
      <textarea value={reply} onChange={(e) => setReply(e.target.value)} placeholder="回答（講師に公開する場合に表示されます）" maxLength={2000} rows={2} />
      <div className="row between">
        <button className="btn small danger" onClick={remove} disabled={busy}>削除</button>
        <div className="row">
          <button className="btn small" disabled={busy || reply === f.reply} onClick={() => patch({ reply }, '回答を保存しました')}>
            回答を保存
          </button>
          <button className="btn small" disabled={busy} onClick={() => patch({ is_public: !f.is_public, reply }, f.is_public ? '非公開にしました' : '講師に公開しました')}>
            {f.is_public ? '非公開にする' : '講師に公開'}
          </button>
        </div>
      </div>
    </article>
  )
}
