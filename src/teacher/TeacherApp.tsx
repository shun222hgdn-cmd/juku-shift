import { useCallback, useState } from 'react'
import { api, type Teacher } from '../api'
import { local } from '../lib/storage'
import { ErrorBox, Loading, Tabs, useDialog, useLoad, useToast } from '../components/ui'
import { usePolling } from '../components/Chat'
import { TeacherChat } from './TeacherChat'
import { PasswordGate } from './PasswordGate'
import { Avatar, Gate } from '../components/Gate'
import { AvailabilityForm } from './AvailabilityForm'
import { PublishedSchedule } from './PublishedSchedule'
import { TeacherRecruits } from './TeacherRecruits'
import { FeedbackBox } from './FeedbackBox'
import { TeacherAttendance } from './TeacherAttendance'
import { LineCard } from './LineCard'
import { TeacherSkills } from './TeacherSkills'
import { HowTo } from './Guide'

const ME_KEY = 'juku-shift-me'
const SESSION_KEY = 'juku-shift-session'
/** 最後に使った名前（名前えらびの一番上に出す） */
const LAST_KEY = 'juku-shift-last'
const HELP_KEY = 'juku-shift-howto-seen'
/** #kintai 付きで開いたら「勤怠」から始める（コマ記録ページの案内から来たとき） */
export const OPEN_ATTENDANCE = location.hash === '#kintai'
const FIRST_TAB = OPEN_ATTENDANCE ? 'attendance' : 'submit'
type Tab = 'submit' | 'schedule' | 'attendance' | 'recruit' | 'chat' | 'more'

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

export function TeacherApp({ onExit }: { onExit: () => void }) {
  const { data, error, loading, reload } = useLoad(async () => {
    const [settings, teachers] = await Promise.all([api.getSettings(), api.listTeachers()])
    return { settings, teachers }
  }, [])
  const [meId, setMeId] = useState<string | null>(() => local.getItem(ME_KEY))
  const [session, setSession] = useState<Session | null>(loadSession)
  const [tab, setTab] = useState<Tab>(FIRST_TAB)
  const [more, setMore] = useState<'skills' | 'feedback'>('skills')
  const [help, setHelp] = useState(false)
  const [q, setQ] = useState('')
  const toast = useToast()
  const dialog = useDialog()
  const [unread, setUnread] = useState(0)
  const [groupUnread, setGroupUnread] = useState(0)
  /** まだ答えていない急募の数 */
  const [openRecruits, setOpenRecruits] = useState(0)

  const saveSession = (s: Session | null) => {
    if (s) local.setItem(SESSION_KEY, JSON.stringify(s))
    else local.removeItem(SESSION_KEY)
    setSession(s)
  }

  const choose = (id: string | null) => {
    if (id) {
      local.setItem(ME_KEY, id)
      local.setItem(LAST_KEY, id)
    } else {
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
      setGroupUnread(0)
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
        api
          .recruitList(a)
          .then((rs) => setOpenRecruits(rs.filter((r) => r.status === 'open' && !r.applied && !r.mine).length))
          .catch(() => {})
        api
          .groupUnread(a)
          .then(setGroupUnread)
          .catch(() => {})
        return api.chatUnread(a).then(setUnread)
      })
      .catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loggedIn, session?.token])
  usePolling(check, 30000, [check])

  const header = (me?: Teacher) => (
    <header className="app-header">
      <div className="brand">
        <b>シフト</b>
      </div>
      <div className="spacer" />
      {me && loggedIn && (
        <button className="hbtn help" onClick={() => setHelp(true)}>
          <i aria-hidden>?</i>使い方
        </button>
      )}
      {me && (
        <button
          className="hbtn me"
          onClick={async () =>
            (await dialog.confirm(`${me.name}、この端末からログアウトしますか？\n次に開くときはパスワードが必要です。`, { ok: 'ログアウト' })) && choose(null)
          }
          title="名前を選び直す（この端末からログアウト）"
        >
          <Avatar name={me.name} />
          <span>{me.name}</span>
        </button>
      )}
    </header>
  )

  if (loading && !data)
    return (
      <Gate back={onExit} step="講師">
        <Loading />
      </Gate>
    )
  if (error || !data)
    return (
      <Gate back={onExit} step="講師">
        <ErrorBox message={error ?? '読み込めませんでした'} onRetry={reload} />
      </Gate>
    )

  const active = data.teachers.filter((t) => t.active)
  const me = active.find((t) => t.id === meId)

  if (!me) {
    const query = q.trim().replace(/\s/g, '')
    const list = query ? active.filter((t) => t.name.replace(/\s/g, '').includes(query)) : active
    const last = !query ? active.find((t) => t.id === local.getItem(LAST_KEY)) : undefined
    return (
      <Gate back={onExit} step="講師">
        <div className="gate-head">
          <h1>名前をえらぶ</h1>
        </div>
        {active.length > 8 && (
          <label className="gate-search">
            <svg viewBox="0 0 24 24" aria-hidden>
              <path d="M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM15.5 15.5L20 20" />
            </svg>
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="名前で探す" aria-label="名前で探す" />
          </label>
        )}
        {active.length === 0 ? (
          <p className="gate-empty">講師がまだ登録されていません</p>
        ) : (
          <>
            {last && (
              <>
                <p className="gate-label">前回</p>
                <button className="name-card last" onClick={() => choose(last.id)}>
                  <Avatar name={last.name} />
                  <span>{last.name}</span>
                </button>
                <p className="gate-label">全員</p>
              </>
            )}
            <div className="name-grid">
              {list.map((t, i) => (
                <button key={t.id} className="name-card" style={{ animationDelay: `${Math.min(i, 20) * 18}ms` }} onClick={() => choose(t.id)}>
                  <Avatar name={t.name} />
                  <span>{t.name}</span>
                </button>
              ))}
            </div>
            {list.length === 0 && <p className="gate-empty">「{q.trim()}」は見つかりません</p>}
          </>
        )}
        <p className="gate-foot">名前がないときは運営へ</p>
      </Gate>
    )
  }

  if (!loggedIn) {
    return (
      <Gate back={() => choose(null)} step="講師">
        <PasswordGate
          me={me}
          onDone={(token) => {
            saveSession({ teacherId: me.id, token })
            setTab(FIRST_TAB)
            // 初めてログインした端末では、使い方を一度だけ開く
            if (!local.getItem(HELP_KEY)) {
              local.setItem(HELP_KEY, '1')
              setHelp(true)
            }
          }}
        />
      </Gate>
    )
  }

  return (
    <div className={`has-tnav${tab === 'chat' ? ' chat-mode' : ''}`}>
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
          { id: 'attendance', label: '勤怠', icon: icon('M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2') },
          { id: 'recruit', label: '急募', count: openRecruits, icon: icon('M12 4v9M12 17v.5M4.5 20h15L12 4z') },
          {
            id: 'chat',
            label: 'チャット',
            count: tab === 'chat' ? 0 : unread + groupUnread,
            icon: icon('M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H10l-4 3v-3H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM8 9.5h8M8 12.5h5'),
          },
          { id: 'more', label: '科目・意見', icon: icon('M4 6h16M4 12h16M4 18h16') },
        ]}
      />
      {help && <HowTo settings={data.settings} onClose={() => setHelp(false)} />}
      <main className="narrow">
        {tab === 'submit' && <AvailabilityForm me={me} auth={auth} settings={data.settings} />}
        {tab === 'schedule' && (
          <>
            <PublishedSchedule me={me} teachers={data.teachers} auth={auth} settings={data.settings} onChange={check} />
            <LineCard auth={auth} />
          </>
        )}
        {tab === 'attendance' && <TeacherAttendance auth={auth} />}
        {tab === 'recruit' && <TeacherRecruits auth={auth} onChange={check} />}
        {tab === 'chat' && (
          <TeacherChat
            auth={auth}
            onCounts={(a, g) => {
              setUnread(a)
              setGroupUnread(g)
            }}
          />
        )}
        {tab === 'more' && (
          <>
            <div className="more-seg" role="tablist">
              {(
                [
                  ['skills', '教えられる科目'],
                  ['feedback', '意見箱'],
                ] as const
              ).map(([id, label]) => (
                <button key={id} type="button" role="tab" aria-selected={more === id} className={more === id ? 'on' : ''} onClick={() => setMore(id)}>
                  {label}
                </button>
              ))}
            </div>
            {more === 'skills' ? <TeacherSkills auth={auth} /> : <FeedbackBox />}
          </>
        )}
      </main>
    </div>
  )
}
