import { useState } from 'react'
import { api, type ChatMessage, type TeacherAuth } from '../api'
import { ChatView, usePolling } from '../components/Chat'
import { ErrorBox, Loading, errorMessage } from '../components/ui'

/** 講師⇔運営のチャット（講師側） */
export function TeacherChat({ auth, onRead }: { auth: TeacherAuth; onRead: () => void }) {
  const [list, setList] = useState<ChatMessage[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function load() {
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
  usePolling(load, 4000, [auth.teacherId, auth.token])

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
