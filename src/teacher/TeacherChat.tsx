import { useState } from 'react'
import { api, type ChatMessage, type TeacherAuth } from '../api'
import { ChatView, usePolling } from '../components/Chat'
import { ErrorBox, Loading, errorMessage } from '../components/ui'
import { local } from '../lib/storage'

type Room = 'admin' | 'group'
const ROOM_KEY = 'juku-shift-chat-room'

/** 講師のチャット：運営との1対1と、講師だけのグループを切り替える */
export function TeacherChat({ auth, onCounts }: { auth: TeacherAuth; onCounts: (admin: number, group: number) => void }) {
  const [room, setRoom] = useState<Room>(() => (local.getItem(ROOM_KEY) === 'group' ? 'group' : 'admin'))
  const [list, setList] = useState<{ room: Room; messages: ChatMessage[] } | null>(null)
  const [unread, setUnread] = useState({ admin: 0, group: 0 })
  const [error, setError] = useState<string | null>(null)

  async function load() {
    try {
      const visible = document.visibilityState === 'visible'
      const [messages, other] = await Promise.all([
        room === 'admin' ? api.chatList(auth, visible) : api.groupList(auth, visible),
        room === 'admin' ? api.groupUnread(auth) : api.chatUnread(auth),
      ])
      // 開いている部屋は、見ていれば既読。見ていないときは未読のまま数える
      const mine = visible ? 0 : room === 'admin' ? messages.filter((m) => m.from_admin && !m.read_at && !m.unsent).length : unread.group
      const next = room === 'admin' ? { admin: mine, group: other } : { admin: other, group: mine }
      setList({ room, messages })
      setUnread(next)
      onCounts(next.admin, next.group)
      setError(null)
    } catch (e) {
      setError(errorMessage(e))
    }
  }
  usePolling(load, 4000, [auth.teacherId, auth.token, room])

  const pick = (r: Room) => {
    if (r === room) return
    local.setItem(ROOM_KEY, r)
    setList(null)
    setRoom(r)
  }

  const rooms = (
    <div className="chat-head chat-rooms" role="tablist" aria-label="チャット">
      {(
        [
          ['admin', '運営'],
          ['group', '講師だけ'],
        ] as const
      ).map(([id, label]) => (
        <button key={id} type="button" role="tab" aria-selected={room === id} className={room === id ? 'on' : ''} onClick={() => pick(id)}>
          {label}
          {room !== id && unread[id] > 0 && <span className="count">{unread[id]}</span>}
        </button>
      ))}
    </div>
  )

  if (error && !list) return <ErrorBox message={error} onRetry={load} />

  return (
    <section className="card chat-card">
      {!list || list.room !== room ? (
        <div className="chat">
          {rooms}
          <Loading />
        </div>
      ) : room === 'admin' ? (
        <ChatView
          key="admin"
          messages={list.messages}
          mine={(m) => !m.from_admin}
          otherName="運営"
          header={rooms}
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
      ) : (
        <ChatView
          key="group"
          messages={list.messages}
          mine={(m) => m.teacher_id === auth.teacherId}
          otherName="ほかの講師"
          header={
            <>
              {rooms}
              <p className="chat-note-bar">講師だけのグループです。運営の画面には表示されません。</p>
            </>
          }
          emptyText="講師どうしで、授業の準備や代わりの相談などに使えます。"
          onSend={async (body) => {
            await api.groupSend(auth, body)
            await load()
          }}
          onUnsend={async (id) => {
            await api.groupUnsend(auth, id)
            await load()
          }}
        />
      )}
    </section>
  )
}
