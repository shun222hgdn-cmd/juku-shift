import { Fragment, useEffect, useState } from 'react'
import { usePolling } from '../components/Chat'
import { AdminChat } from './AdminChat'
import { api } from '../api'
import { ErrorBox, Loading, useLoad } from '../components/ui'
import { addDays, todayJST, weekLabel, weekStartOf, type ISODate } from '../lib/dates'
import { ShiftBoard } from './ShiftBoard'
import { TeacherCalendar } from './TeacherCalendar'
import { SubmissionStatus } from './SubmissionStatus'
import { FeedbackInbox } from './FeedbackInbox'
import { TeachersAdmin } from './TeachersAdmin'
import { StudentsAdmin } from './StudentsAdmin'
import { SettingsAdmin } from './SettingsAdmin'
import { RecruitAdmin } from './RecruitAdmin'
import { SkillsAdmin } from './SkillsAdmin'
import { AttendanceAdmin } from './AttendanceAdmin'
import { MakeupAdmin } from './MakeupAdmin'
import { AdminHowTo } from './AdminGuide'

type Tab = 'board' | 'recruit' | 'makeup' | 'status' | 'calendar' | 'chat' | 'feedback' | 'attendance' | 'skills' | 'teachers' | 'students' | 'settings'

export function AdminApp({ onLogout }: { onLogout: () => void }) {
  const [tab, setTab] = useState<Tab>('board')
  const [help, setHelp] = useState(false)
  // 既定は「来週」（＝これから公開する週）
  const nextWeek = addDays(weekStartOf(todayJST()), 7)
  const [week, setWeek] = useState<ISODate>(nextWeek)
  const base = useLoad(async () => {
    const [settings, teachers, students, feedback] = await Promise.all([api.getSettings(), api.listTeachers(), api.listStudents(), api.listFeedback()])
    return { settings, teachers, students, unread: feedback.filter((f) => f.status === 'new').length }
  }, [])
  // チャットの未読（講師から届いて、まだ開いていないもの）
  const [chatUnread, setChatUnread] = useState(0)
  const refreshChat = () => {
    api
      .chatThreads()
      .then((ts) => setChatUnread(ts.reduce((n, t) => n + t.unread, 0)))
      .catch(() => {})
  }
  usePolling(refreshChat, 20000, [])
  // 急募：手を挙げた人がいて、まだ決めていない募集の数
  const [recruitWaiting, setRecruitWaiting] = useState(0)
  const refreshRecruit = () => {
    api
      .recruitAdminList()
      .then((rs) => setRecruitWaiting(rs.filter((r) => r.status === 'open' && (r.applicants ?? []).length > 0).length))
      .catch(() => {})
  }
  usePolling(refreshRecruit, 20000, [])
  // いつもの授業のお休み（まだ確認していないもの）
  const [absWaiting, setAbsWaiting] = useState(0)
  const refreshAbs = () => {
    api
      .listAbsences()
      .then((bs) => setAbsWaiting(bs.filter((b) => !b.seen).length))
      .catch(() => {})
  }
  usePolling(refreshAbs, 20000, [])
  // 振替：まだ済んでいない生徒の数
  const [makeupLeft, setMakeupLeft] = useState(0)
  const refreshMakeup = () => {
    api
      .listMakeups()
      .then((ms) => setMakeupLeft(ms.filter((m) => !m.done).length))
      .catch(() => {})
  }
  usePolling(refreshMakeup, 60000, [])
  // 採用済みの「いつもの授業」を先の週まで入れておく（毎日の自動処理の取りこぼし対策）
  useEffect(() => {
    api.applyTeacherFixed().catch(() => {})
  }, [])

  const header = (
    <header className="app-header">
      <div className="brand">
        <b>シフト</b>
        <span>運営</span>
      </div>
      <div className="spacer" />
      {base.data && (
        <button className="hbtn help" onClick={() => setHelp(true)}>
          <i aria-hidden>?</i>使い方
        </button>
      )}
      {help && base.data && <AdminHowTo settings={base.data.settings} onClose={() => setHelp(false)} />}
      <button className="hbtn" onClick={onLogout}>
        ログアウト
      </button>
    </header>
  )

  if (base.error)
    return (
      <>
        {header}
        <main>
          <ErrorBox message={base.error} onRetry={base.reload} />
        </main>
      </>
    )
  if (!base.data)
    return (
      <>
        {header}
        <Loading />
      </>
    )
  const { settings, teachers, students, unread } = base.data

  const nav: ({ id: Tab; label: string; count?: number } | 'sep')[] = [
    { id: 'board', label: 'シフト作成', count: absWaiting },
    { id: 'recruit', label: '急募', count: recruitWaiting },
    { id: 'makeup', label: '振替', count: makeupLeft },
    { id: 'status', label: '提出状況' },
    { id: 'calendar', label: '講師の予定' },
    { id: 'chat', label: 'チャット', count: chatUnread },
    { id: 'feedback', label: '意見箱', count: unread },
    'sep',
    { id: 'attendance', label: '勤怠' },
    { id: 'skills', label: '教えられる科目' },
    { id: 'teachers', label: '講師' },
    { id: 'students', label: '生徒' },
    { id: 'settings', label: '設定' },
  ]

  const weekNav = (
    <div className="week-nav">
      <button className="arrow" onClick={() => setWeek(addDays(week, -7))} aria-label="前の週">
        ◀
      </button>
      <span className="label">{weekLabel(week)}</span>
      <button className="arrow" onClick={() => setWeek(addDays(week, 7))} aria-label="次の週">
        ▶
      </button>
      {week !== nextWeek && (
        <button className="link" style={{ marginLeft: 6 }} onClick={() => setWeek(nextWeek)}>
          来週に戻る
        </button>
      )}
    </div>
  )

  return (
    <>
      {header}
      <div className="admin-body">
        <nav className="side">
          {nav.map((n, i) =>
            n === 'sep' ? (
              <span key={i} className="sep" />
            ) : (
              <Fragment key={n.id}>
                <button
                  className={tab === n.id ? 'on' : ''}
                  aria-current={tab === n.id ? 'page' : undefined}
                  onClick={() => {
                    setTab(n.id)
                    window.scrollTo(0, 0)
                  }}
                >
                  {n.label}
                  {!!n.count && <span className="count">{n.count}</span>}
                </button>
              </Fragment>
            ),
          )}
        </nav>
        <main>
          <CronAlert />
          {tab === 'board' && (
            <ShiftBoard
              weekStart={week}
              weekNav={weekNav}
              teachers={teachers}
              students={students}
              settings={settings}
              onWeek={setWeek}
              onAbsenceSeen={refreshAbs}
              onMakeup={refreshMakeup}
            />
          )}
          {tab === 'recruit' && <RecruitAdmin teachers={teachers} onChanged={refreshRecruit} />}
          {tab === 'makeup' && <MakeupAdmin teachers={teachers} students={students} onChanged={refreshMakeup} />}
          {tab === 'status' && <SubmissionStatus weekStart={week} weekNav={weekNav} teachers={teachers} settings={settings} />}
          {tab === 'calendar' && <TeacherCalendar teachers={teachers} />}
          {tab === 'chat' && <AdminChat teachers={teachers} onRead={refreshChat} />}
          {tab === 'feedback' && <FeedbackInbox onChanged={base.reload} />}
          {tab === 'attendance' && <AttendanceAdmin teachers={teachers} />}
          {tab === 'skills' && <SkillsAdmin teachers={teachers} />}
          {tab === 'teachers' && <TeachersAdmin teachers={teachers} onChanged={base.reload} />}
          {tab === 'students' && <StudentsAdmin students={students} onChanged={base.reload} />}
          {tab === 'settings' && <SettingsAdmin settings={settings} onSaved={base.reload} />}
        </main>
      </div>
    </>
  )
}

/** 毎日の自動処理が止まっていたら、画面の上に出す（読み込めないときは何も出さない） */
function CronAlert() {
  const { data } = useLoad(() => api.cronStatus().catch(() => []), [])
  if (!data || data.length === 0) return null
  return (
    <div className="notice cron-alert" role="alert">
      <b>自動処理が止まっています</b>
      <ul>
        {data.map((m) => (
          <li key={m}>{m}</li>
        ))}
      </ul>
      <span className="small">Supabase の管理画面（Integrations → Cron）で確認してください。わからなければ作った人に連絡を。</span>
    </div>
  )
}
