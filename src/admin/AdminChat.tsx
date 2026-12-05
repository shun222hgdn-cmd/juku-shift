import { useState } from 'react'
import { api, type ChatMessage, type ChatThread, type Teacher } from '../api'
import { ChatView, shortWhen, usePolling } from '../components/Chat'
import { ErrorBox, Loading, errorMessage, useDialog, useToast } from '../components/ui'
import { chatLink } from '../lib/appUrl'

/** 運営⇔講師のチャット（運営側）。左に講師の一覧、右にトーク */
export function AdminChat({ teachers, onRead }: { teachers: Teacher[]; onRead: () => void }) {
  const [threads, setThreads] = useState<ChatThread[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [sel, setSel] = useState<string | null>(null)
  const [q, setQ] = useState('')

  async function loadThreads() {
    try {
      setThreads(await api.chatThreads())
      setError(null)
    } catch (e) {
      setError(errorMessage(e))
    }
  }
  usePolling(loadThreads, 10000, [])

  if (error && !threads) return <ErrorBox message={error} onRetry={loadThreads} />
  if (!threads) return <Loading />

  const byId = new Map(threads.map((t) => [t.teacher_id, t]))
  const active = teachers.filter((t) => t.active)
  const query = q.trim().replace(/\s/g, '')
  // やりとりがある人を新しい順に上へ、ない人は講師の並び順
  const rows = active
    .filter((t) => !query || t.name.replace(/\s/g, '').includes(query))
    .map((t) => ({ t, th: byId.get(t.id) }))
    .sort((a, b) => (b.th?.last_at ?? '').localeCompare(a.th?.last_at ?? '') || a.t.sort_order - b.t.sort_order)
  const current = active.find((t) => t.id === sel)

  return (
    <section className={`card flush chat-admin${current ? ' has-sel' : ''}`}>
      <div className="chat-list">
        <div className="chat-list-head">
          <h2>チャット</h2>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="講師を探す" />
        </div>
        <ul>
          {rows.map(({ t, th }) => (
            <li key={t.id}>
              <button className={sel === t.id ? 'on' : ''} onClick={() => setSel(t.id)}>
                <span className="nm">
                  <b>{t.name}</b>
                  {th?.last_at && <span className="when">{shortWhen(th.last_at)}</span>}
                </span>
                <span className="last">
                  <span className="txt">
                    {th?.last_at ? (th.last_unsent ? '送信が取り消されました' : `${th.last_from_admin ? 'あなた：' : ''}${th.last_body}`) : ''}
                  </span>
                  {!!th?.unread && <span className="count">{th.unread}</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      <div className="chat-main">
        {current ? (
          <Conversation key={current.id} teacher={current} onRead={() => { loadThreads(); onRead() }} onBack={() => setSel(null)} />
        ) : (
          <p className="chat-empty">左の一覧から講師を選んでください。</p>
        )}
      </div>
    </section>
  )
}

function Conversation({ teacher, onRead, onBack }: { teacher: Teacher; onRead: () => void; onBack: () => void }) {
  const toast = useToast()
  const dialog = useDialog()
  const [list, setList] = useState<ChatMessage[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function load() {
    try {
      const visible = document.visibilityState === 'visible'
      const data = await api.chatAdminList(teacher.id, visible)
      const hadUnread = list === null || data.some((m) => !m.from_admin && !m.read_at)
      setList(data)
      setError(null)
      if (visible && hadUnread) onRead()
    } catch (e) {
      setError(errorMessage(e))
    }
  }
  usePolling(load, 4000, [teacher.id])

  async function copyLink(reset: boolean) {
    if (reset && !(await dialog.confirm(`${teacher.name}さんの専用リンクを作り直しますか？\n今までのリンクは使えなくなります（スマホを替えた・リンクを他人に送ってしまった、などのとき用）。`, { ok: '作り直す', danger: true }))) return
    let url = ''
    try {
      url = chatLink(await api.chatKey(teacher.id, reset))
      await navigator.clipboard.writeText(url)
      toast(`${teacher.name}さんの専用リンクをコピーしました。本人にだけ送ってください`)
    } catch (e) {
      if (!url) return toast(errorMessage(e), true)
      dialog.show(`${teacher.name}さんの専用リンク`, <textarea readOnly value={url} rows={3} onFocus={(e) => e.currentTarget.select()} />)
    }
  }

  if (error && !list) return <ErrorBox message={error} onRetry={load} />
  if (!list) return <Loading />

  return (
    <ChatView
      messages={list}
      mine={(m) => m.from_admin}
      otherName={`${teacher.name}さん`}
      header={
        <div className="chat-head">
          <button className="link chat-back" onClick={onBack}>◀ 一覧</button>
          <b>{teacher.name}</b>
          {api.chatNeedsKey && (
            <span className="row" style={{ marginLeft: 'auto', gap: 10 }}>
              <button className="btn small" onClick={() => copyLink(false)} title="講師はこのリンクを開くとチャットを使えるようになります">
                専用リンクをコピー
              </button>
              <button className="link small" onClick={() => copyLink(true)}>作り直す</button>
            </span>
          )}
        </div>
      }
      emptyText={
        api.chatNeedsKey
          ? `まだやりとりはありません。${teacher.name}さんが初めて使うときは、右上の「専用リンクをコピー」で取ったリンクを、本人にLINEなどで送ってください。`
          : 'まだやりとりはありません。'
      }
      onSend={async (body) => {
        await api.chatAdminSend(teacher.id, body)
        await load()
      }}
      onUnsend={async (id) => {
        await api.chatAdminUnsend(id)
        await load()
      }}
    />
  )
}
