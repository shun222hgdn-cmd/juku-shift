import { useState } from 'react'
import { api, SCHOOL_NAME, type Teacher } from '../api'
import { local } from '../lib/storage'
import { ErrorBox, Loading, Tabs, useLoad } from '../components/ui'
import { AvailabilityForm } from './AvailabilityForm'
import { PublishedSchedule } from './PublishedSchedule'
import { FeedbackBox } from './FeedbackBox'

const ME_KEY = 'juku-shift-me'
type Tab = 'submit' | 'schedule' | 'feedback'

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
  const [tab, setTab] = useState<Tab>('submit')
  const [q, setQ] = useState('')

  const choose = (id: string | null) => {
    if (id) local.setItem(ME_KEY, id)
    else local.removeItem(ME_KEY)
    setMeId(id)
    setQ('')
  }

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
          { id: 'feedback', label: '意見箱', icon: icon('M4 5h16v11H9l-5 4V5z') },
        ]}
      />
      <main className="narrow">
        {tab === 'submit' && <AvailabilityForm me={me} settings={data.settings} />}
        {tab === 'schedule' && <PublishedSchedule me={me} teachers={data.teachers} />}
        {tab === 'feedback' && <FeedbackBox />}
      </main>
    </div>
  )
}
