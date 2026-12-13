import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { ChatMessage } from '../api/types'
import { errorMessage, useDialog, useToast } from './ui'

/** 自動で送られたチャットの先頭 */
const AUTO = '［自動メッセージ］'

const DOW = ['日', '月', '火', '水', '木', '金', '土']

function dayKey(iso: string) {
  const d = new Date(iso)
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`
}
function dayLabel(iso: string) {
  const d = new Date(iso)
  const today = new Date()
  const y = new Date(Date.now() - 86400000)
  if (dayKey(iso) === dayKey(today.toISOString())) return '今日'
  if (dayKey(iso) === dayKey(y.toISOString())) return '昨日'
  return `${d.getMonth() + 1}/${d.getDate()}(${DOW[d.getDay()]})`
}
function timeLabel(iso: string) {
  const d = new Date(iso)
  return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`
}
/** スレッド一覧用：今日なら時刻、それ以外は日付 */
export function shortWhen(iso: string) {
  return dayKey(iso) === dayKey(new Date().toISOString()) ? timeLabel(iso) : dayLabel(iso).replace(/\(.\)/, '')
}

/**
 * LINE 風のトーク画面。
 * mine(m) が true のメッセージを右（自分）に出す。自分のメッセージは押すと「送信取り消し」ができる。
 */
export function ChatView({
  messages,
  mine,
  otherName,
  onSend,
  onUnsend,
  header,
  emptyText,
}: {
  messages: ChatMessage[]
  mine: (m: ChatMessage) => boolean
  otherName: string
  onSend: (body: string) => Promise<void>
  onUnsend: (id: string) => Promise<void>
  header?: ReactNode
  emptyText?: string
}) {
  const toast = useToast()
  const dialog = useDialog()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [picked, setPicked] = useState<string | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const lastId = messages[messages.length - 1]?.id

  // 新しいメッセージが来たら一番下へ
  useLayoutEffect(() => {
    const el = scroller.current
    if (el) el.scrollTop = el.scrollHeight
  }, [lastId])

  useEffect(() => {
    if (picked && !messages.some((m) => m.id === picked && !m.unsent)) setPicked(null)
  }, [messages, picked])

  async function send() {
    const body = text.trim()
    if (!body || busy) return
    setBusy(true)
    try {
      await onSend(body)
      setText('')
    } catch (e) {
      toast(errorMessage(e), true)
    } finally {
      setBusy(false)
    }
  }

  async function unsend(id: string) {
    setPicked(null)
    if (!(await dialog.confirm(`送信を取り消しますか？\n${otherName}の画面からも消えます。`, { ok: '送信取り消し', danger: true }))) return
    try {
      await onUnsend(id)
    } catch (e) {
      toast(errorMessage(e), true)
    }
  }

  let prevDay = ''
  return (
    <div className="chat">
      {header}
      <div className="chat-log" ref={scroller}>
        {messages.length === 0 && <p className="chat-empty">{emptyText ?? 'まだメッセージはありません。'}</p>}
        {messages.map((m) => {
          const k = dayKey(m.created_at)
          const sep = k !== prevDay
          prevDay = k
          const me = mine(m)
          return (
            <Fragment key={m.id}>
              {sep && (
                <div className="chat-day">
                  <span>{dayLabel(m.created_at)}</span>
                </div>
              )}
              {m.unsent ? (
                <div className="chat-note">{me ? 'メッセージの送信を取り消しました' : `${m.sender ?? otherName}がメッセージの送信を取り消しました`}</div>
              ) : (
                <div className={`msg ${me ? 'me' : 'them'}`}>
                  {me && (
                    <span className="msg-meta">
                      {m.read_at && <span className="read">既読</span>}
                      <span>{timeLabel(m.created_at)}</span>
                    </span>
                  )}
                  <div className="msg-col">
                    {!me && m.sender && <span className="msg-from">{m.sender}</span>}
                    <button
                      type="button"
                      className="bubble"
                      disabled={!me}
                      aria-expanded={me ? picked === m.id : undefined}
                      onClick={() => me && setPicked(picked === m.id ? null : m.id)}
                    >
                      {m.body.startsWith(AUTO) ? (
                        <>
                          <span className="auto-tag">自動メッセージ</span>
                          {m.body.slice(AUTO.length).replace(/^\n/, '')}
                        </>
                      ) : (
                        m.body
                      )}
                    </button>
                    {me && picked === m.id && (
                      <button type="button" className="msg-act" onClick={() => unsend(m.id)}>
                        送信取り消し
                      </button>
                    )}
                  </div>
                  {!me && (
                    <span className="msg-meta">
                      <span>{timeLabel(m.created_at)}</span>
                    </span>
                  )}
                </div>
              )}
            </Fragment>
          )
        })}
      </div>
      <div className="chat-input">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            // Enter で送信、Shift+Enter で改行。日本語の変換を確定する Enter では送らない
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
              e.preventDefault()
              send()
            }
          }}
          rows={Math.min(5, Math.max(1, text.split('\n').length))}
          maxLength={1000}
          placeholder="メッセージを入力（Enterで送信）"
          aria-label="メッセージ"
        />
        <button className="btn primary" onClick={send} disabled={busy || !text.trim()}>
          送信
        </button>
      </div>
      <p className="chat-foot">メッセージは送ってから1か月で自動的に消えます</p>
    </div>
  )
}

/** 画面を見ている間だけ ms ごとに fn を呼ぶ（チャットの新着確認用） */
export function usePolling(fn: () => void, ms: number, deps: unknown[]) {
  const ref = useRef(fn)
  ref.current = fn
  useEffect(() => {
    ref.current()
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') ref.current()
    }, ms)
    const onVis = () => document.visibilityState === 'visible' && ref.current()
    document.addEventListener('visibilitychange', onVis)
    return () => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', onVis)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ms, ...deps])
}
