import { useCallback, useEffect, useState } from 'react'
import { api, SCHOOL_NAME, type Teacher } from '../api'
import { local } from '../lib/storage'
import { takeChatTokenFromUrl } from '../lib/appUrl'
import { ErrorBox, Loading, Tabs, useLoad, useToast } from '../components/ui'
import { usePolling } from '../components/Chat'
import { TeacherChat } from './TeacherChat'
import { AvailabilityForm } from './AvailabilityForm'
import { PublishedSchedule } from './PublishedSchedule'
import { FeedbackBox } from './FeedbackBox'

const ME_KEY = 'juku-shift-me'
const CHAT_KEY = 'juku-shift-chat-key'
type Tab = 'submit' | 'schedule' | 'chat' | 'feedback'

// 専用リンク（#k=…）で開かれたら、token をこの端末に覚える
const urlToken = takeChatTokenFromUrl()
if (urlToken) local.setItem(CHAT_KEY, urlToken)

const icon = (d: string) => (
  <svg className="tnav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
)

export function TeacherApp({ onAdmin }: { onAdmin: () => void }) {
  const { data, error, loading, reload } = useLoad(async () => {
    const [settings, teachers] = await Promise.all([api.getSettings(), api.listTeachers()])
    return { settings, teachers }
  }, [])
  const [meId, setMeId] = useState<string | null>(() => local.getItem(ME_KEY))
  const [tab, setTab] = useState<Tab>(urlToken ? 'chat' : 'submit')
  const [q, setQ] = useState('')
  const toast = useToast()
  const token = local.getItem(CHAT_KEY)
  /** 専用リンクの持ち主（確認できるまで undefined、使えないリンクなら null） */
  const [linkOwner, setLinkOwner] = useState<string | null | undefined>(token ? undefined : null)
  const [unread, setUnread] = useState(0)

  useEffect(() => {
    if (!token || !api.chatNeedsKey) return
    api
      .chatWhoami(token)
      .then((id) => {
        setLinkOwner(id)
        if (id && urlToken) {
          // リンクを開いた人＝その講師。名前も自動で選ぶ
          local.setItem(ME_KEY, id)
          setMeId(id)
        }
        if (!id && urlToken) toast('このリンクは使えません。運営に新しいリンクをもらってください', true)
      })
      .catch(() => setLinkOwner(null))
  }, [token, toast])

  const choose = (id: string | null) => {
    if (id) local.setItem(ME_KEY, id)
    else local.removeItem(ME_KEY)
    setMeId(id)
    setQ('')
  }

  const chatLinked = !!meId && linkOwner === meId
  const chatAuth = { teacherId: meId ?? '', token: chatLinked ? token : null }
  const refreshUnread = useCallback(() => {
    if (!meId || (api.chatNeedsKey && !chatLinked)) return setUnread(0)
    api.chatUnread({ teacherId: meId, token: chatLinked ? token : null }).then(setUnread).catch(() => {})
  }, [meId, chatLinked, token])
  usePolling(refreshUnread, 30000, [refreshUnread])

  const header = (me?: Teacher) => (
    <header className="app-header">
      <div className="brand">
        <b>{SCHOOL_NAME}</b>
        <span>シフト</span>
      </div>
      <div className="spacer" />
      {me && (
        <button className="hbtn me" onClick={() => choose(null)} title="名前を選び直す">
          {me.name}
        </button>
      )}
      <button className="hbtn" onClick={onAdmin}>運営</button>
    </header>
  )

  if (loading && !data) return <>{header()}<Loading /></>
  if (error || !data) return <>{header()}<main className="narrow"><ErrorBox message={error ?? '読み込めませんでした'} onRetry={reload} /></main></>

  const active = data.teachers.filter((t) => t.active)
  const me = active.find((t) => t.id === meId)

  if (!me) {
    const query = q.trim()
    const list = query ? active.filter((t) => t.name.replace(/\s/g, '').includes(query.replace(/\s/g, ''))) : active
    return (
      <>
        {header()}
        <main className="narrow">
          <section className="card">
            <div className="sec-head">
              <h1>名前を選んでください</h1>
              <span className="sub">この端末に記憶されます</span>
            </div>
            {active.length > 10 && <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="名前で探す" />}
            {active.length === 0 ? (
              <p className="empty">講師がまだ登録されていません。運営に登録を依頼してください。</p>
            ) : (
              <ul className="name-list">
                {list.map((t) => (
                  <li key={t.id}>
                    <button onClick={() => choose(t.id)}>{t.name}</button>
                  </li>
                ))}
              </ul>
            )}
            <p className="hint">名前がない場合は、運営に追加を依頼してください。</p>
          </section>
        </main>
      </>
    )
  }

  return (
    <div className="has-tnav">
      {header(me)}
      <Tabs<Tab>
        className="tnav"
        value={tab}
        onChange={(t) => {
          setTab(t)
          window.scrollTo(0, 0)
        }}
        items={[
          { id: 'submit', label: '希望を出す', icon: icon('M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4') },
          { id: 'schedule', label: 'シフト表', icon: icon('M4 5h16v15H4zM4 10h16M9 5v15M8 3v4M16 3v4') },
          { id: 'chat', label: 'チャット', count: tab === 'chat' ? 0 : unread, icon: icon('M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H10l-4 3v-3H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM8 9.5h8M8 12.5h5') },
          { id: 'feedback', label: '意見箱', icon: icon('M4 20h16M6 20V9h12v11M9 9V5h6v4M11 13h2') },
        ]}
      />
      <main className="narrow">
        {tab === 'submit' && <AvailabilityForm me={me} settings={data.settings} />}
        {tab === 'schedule' && <PublishedSchedule me={me} teachers={data.teachers} />}
        {tab === 'chat' && <TeacherChat me={me} auth={chatAuth} linked={chatLinked} onRead={() => setUnread(0)} />}
        {tab === 'feedback' && <FeedbackBox />}
      </main>
    </div>
  )
}
