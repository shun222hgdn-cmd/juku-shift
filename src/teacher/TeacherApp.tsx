import { useCallback, useState } from 'react'
import { api, SCHOOL_NAME, type Teacher } from '../api'
import { local } from '../lib/storage'
import { ErrorBox, Loading, Tabs, useLoad, useToast } from '../components/ui'
import { usePolling } from '../components/Chat'
import { TeacherChat } from './TeacherChat'
import { PasswordGate } from './PasswordGate'
import { AvailabilityForm } from './AvailabilityForm'
import { PublishedSchedule } from './PublishedSchedule'
import { TeacherRecruits } from './TeacherRecruits'
import { FeedbackBox } from './FeedbackBox'

const ME_KEY = 'juku-shift-me'
const SESSION_KEY = 'juku-shift-session'
type Tab = 'submit' | 'schedule' | 'recruit' | 'chat' | 'feedback'

interface Session {
  teacherId: string
  token: string
}
function loadSession(): Session | null {
  try {
    const s = JSON.parse(local.getItem(SESSION_KEY) ?? 'null') as Session | null
    return s?.teacherId && s?.token ? s : null
  } catch {
    return null
  }
}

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
  const [session, setSession] = useState<Session | null>(loadSession)
  const [tab, setTab] = useState<Tab>('submit')
  const [q, setQ] = useState('')
  const toast = useToast()
  const [unread, setUnread] = useState(0)
  /** まだ答えていない急募の数 */
  const [openRecruits, setOpenRecruits] = useState(0)

  const saveSession = (s: Session | null) => {
    if (s) local.setItem(SESSION_KEY, JSON.stringify(s))
    else local.removeItem(SESSION_KEY)
    setSession(s)
  }

  const choose = (id: string | null) => {
    if (id) local.setItem(ME_KEY, id)
    else {
      local.removeItem(ME_KEY)
      // 名前を選び直す＝この端末からログアウト
      if (session) api.teacherLogout(session.token).catch(() => {})
      saveSession(null)
    }
    setMeId(id)
    setQ('')
  }

  const loggedIn = !!meId && session?.teacherId === meId
  const auth = { teacherId: meId ?? '', token: loggedIn ? session!.token : null }

  // ときどき「この端末の token がまだ使えるか（運営にリセットされていないか）」と未読数を確かめる
  const check = useCallback(() => {
    if (!loggedIn || !session) {
      setOpenRecruits(0)
      return setUnread(0)
    }
    api
      .teacherCheck(session.token)
      .then((id) => {
        if (id !== session.teacherId) {
          saveSession(null)
          toast('パスワードがリセットされました。新しいパスワードを決めてください')
          return
        }
        const a = { teacherId: session.teacherId, token: session.token }
        api.recruitList(a).then((rs) => setOpenRecruits(rs.filter((r) => r.status === 'open' && !r.applied).length)).catch(() => {})
        return api.chatUnread(a).then(setUnread)
      })
      .catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loggedIn, session?.token])
  usePolling(check, 30000, [check])

  const header = (me?: Teacher) => (
    <header className="app-header">
      <div className="brand">
        <b>{SCHOOL_NAME}</b>
        <span>シフト</span>
      </div>
      <div className="spacer" />
      {me && (
        <button className="hbtn me" onClick={() => choose(null)} title="名前を選び直す（この端末からログアウト）">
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

  if (!loggedIn) {
    return (
      <>
        {header()}
        <main className="narrow">
          <PasswordGate
            me={me}
            onBack={() => choose(null)}
            onDone={(token) => {
              saveSession({ teacherId: me.id, token })
              setTab('submit')
            }}
          />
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
          { id: 'recruit', label: '急募', count: openRecruits, icon: icon('M12 4v9M12 17v.5M4.5 20h15L12 4z') },
          { id: 'chat', label: 'チャット', count: tab === 'chat' ? 0 : unread, icon: icon('M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H10l-4 3v-3H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM8 9.5h8M8 12.5h5') },
          { id: 'feedback', label: '意見箱', icon: icon('M4 20h16M6 20V9h12v11M9 9V5h6v4M11 13h2') },
        ]}
      />
      <main className="narrow">
        {tab === 'submit' && <AvailabilityForm me={me} auth={auth} settings={data.settings} />}
        {tab === 'schedule' && <PublishedSchedule me={me} teachers={data.teachers} />}
        {tab === 'recruit' && <TeacherRecruits auth={auth} onChange={check} />}
        {tab === 'chat' && <TeacherChat auth={auth} onRead={() => setUnread(0)} />}
        {tab === 'feedback' && <FeedbackBox />}
      </main>
    </div>
  )
}
