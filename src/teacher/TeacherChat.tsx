import { useState } from 'react'
import { api, type ChatAuth, type ChatMessage, type Teacher } from '../api'
import { ChatView, usePolling } from '../components/Chat'
import { ErrorBox, Loading, errorMessage } from '../components/ui'

/** 講師⇔運営のチャット（講師側） */
export function TeacherChat({ me, auth, linked, onRead }: { me: Teacher; auth: ChatAuth; linked: boolean; onRead: () => void }) {
  const [list, setList] = useState<ChatMessage[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  const ready = !api.chatNeedsKey || linked

  async function load() {
    if (!ready) return
    try {
      const visible = document.visibilityState === 'visible'
      const data = await api.chatList(auth, visible)
      setList(data)
      setError(null)
      if (visible) onRead()
    } catch (e) {
      setError(errorMessage(e))
    }
  }
  usePolling(load, 4000, [auth.teacherId, auth.token, ready])

  if (!ready) {
    return (
      <section className="card">
        <div className="sec-head">
          <h2>運営とのチャット</h2>
        </div>
        <p>
          チャットは、運営から届く<b>「{me.name}さん専用のリンク」</b>を開くと使えるようになります。
        </p>
        <p className="hint" style={{ marginTop: 8 }}>
          講師はログインしないので、名前を選ぶだけでは他の人のチャットが見えてしまいます。それを防ぐために、本人だけに送るリンクで開く仕組みにしています。リンクを一度開けば、この端末では次から自動で開けます。
        </p>
      </section>
    )
  }

  if (error && !list) return <ErrorBox message={error} onRetry={load} />
  if (!list) return <Loading />

  return (
    <section className="card chat-card">
      <ChatView
        messages={list}
        mine={(m) => !m.from_admin}
        otherName="運営"
        header={
          <div className="chat-head">
            <b>運営</b>
            <span className="sub">シフトのことを個別に相談できます</span>
          </div>
        }
        emptyText="シフトの相談や急な変更など、運営に個別に連絡したいことがあればここに書いてください。"
        onSend={async (body) => {
          await api.chatSend(auth, body)
          await load()
        }}
        onUnsend={async (id) => {
          await api.chatUnsend(auth, id)
          await load()
        }}
      />
    </section>
  )
}
