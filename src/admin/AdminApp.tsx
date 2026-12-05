import { useState } from 'react'
import { api, SCHOOL_NAME } from '../api'
import { ErrorBox, Loading, Tabs, useLoad } from '../components/ui'
import { addDays, todayJST, weekLabel, weekStartOf, type ISODate } from '../lib/dates'
import { ShiftBoard } from './ShiftBoard'
import { SubmissionStatus } from './SubmissionStatus'
import { FairnessView } from './FairnessView'
import { FeedbackInbox } from './FeedbackInbox'
import { TeachersAdmin } from './TeachersAdmin'
import { StudentsAdmin } from './StudentsAdmin'
import { SettingsAdmin } from './SettingsAdmin'

type Tab = 'board' | 'status' | 'fair' | 'feedback' | 'teachers' | 'students' | 'settings'

export function AdminApp({ onLogout }: { onLogout: () => void }) {
  const [tab, setTab] = useState<Tab>('board')
  // 既定は「来週」（＝これから公開する週）
  const [week, setWeek] = useState<ISODate>(() => addDays(weekStartOf(todayJST()), 7))
  const base = useLoad(async () => {
    const [settings, teachers, students, feedback] = await Promise.all([api.getSettings(), api.listTeachers(), api.listStudents(), api.listFeedback()])
    return { settings, teachers, students, unread: feedback.filter((f) => f.status === 'new').length }
  }, [])

  const header = (
    <header className="app-header">
      <div className="brand">
        {SCHOOL_NAME}
        <small>運営</small>
      </div>
      <div className="spacer" />
      <button onClick={onLogout}>ログアウト</button>
    </header>
  )

  if (base.error) return <>{header}<main><ErrorBox message={base.error} onRetry={base.reload} /></main></>
  if (!base.data) return <>{header}<Loading /></>
  const { settings, teachers, students, unread } = base.data

  const weekNav = (
    <section className="card">
      <div className="week-nav">
        <button className="btn small" onClick={() => setWeek(addDays(week, -7))} aria-label="前の週">◀</button>
        <span className="label grow">{weekLabel(week)}</span>
        <button className="btn small" onClick={() => setWeek(addDays(weekStartOf(todayJST()), 7))}>来週</button>
        <button className="btn small" onClick={() => setWeek(addDays(week, 7))} aria-label="次の週">▶</button>
      </div>
    </section>
  )

  return (
    <>
      {header}
      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        items={[
          { id: 'board', label: 'シフト作成' },
          { id: 'status', label: '提出状況' },
          { id: 'fair', label: '公平性' },
          { id: 'feedback', label: <>意見箱{unread > 0 && <span className="badge danger">{unread}</span>}</> },
          { id: 'teachers', label: '講師' },
          { id: 'students', label: '生徒' },
          { id: 'settings', label: '設定' },
        ]}
      />
      <main>
        {(tab === 'board' || tab === 'status') && weekNav}
        {tab === 'board' && <ShiftBoard weekStart={week} teachers={teachers} students={students} settings={settings} />}
        {tab === 'status' && <SubmissionStatus weekStart={week} teachers={teachers} settings={settings} />}
        {tab === 'fair' && <FairnessView teachers={teachers} />}
        {tab === 'feedback' && <FeedbackInbox onChanged={base.reload} />}
        {tab === 'teachers' && <TeachersAdmin teachers={teachers} onChanged={base.reload} />}
        {tab === 'students' && <StudentsAdmin students={students} onChanged={base.reload} />}
        {tab === 'settings' && <SettingsAdmin settings={settings} onSaved={base.reload} />}
      </main>
    </>
  )
}
