import { useState } from 'react'
import { api, SCHOOL_NAME, type Teacher } from '../api'
import { local } from '../lib/storage'
import { ErrorBox, Loading, Tabs, useLoad } from '../components/ui'
import { AvailabilityForm } from './AvailabilityForm'
import { PublishedSchedule } from './PublishedSchedule'
import { FeedbackBox } from './FeedbackBox'
import { Guide } from './Guide'

const ME_KEY = 'juku-shift-me'
type Tab = 'submit' | 'schedule' | 'feedback' | 'guide'

export function TeacherApp({ onAdmin }: { onAdmin: () => void }) {
  const { data, error, loading, reload } = useLoad(async () => {
    const [settings, teachers] = await Promise.all([api.getSettings(), api.listTeachers()])
    return { settings, teachers }
  }, [])
  const [meId, setMeId] = useState<string | null>(() => local.getItem(ME_KEY))
  const [tab, setTab] = useState<Tab>('submit')

  const choose = (id: string | null) => {
    if (id) local.setItem(ME_KEY, id)
    else local.removeItem(ME_KEY)
    setMeId(id)
  }

  const header = (me?: Teacher) => (
    <header className="app-header">
      <div className="brand">
        {SCHOOL_NAME}
        <small>講師</small>
      </div>
      <div className="spacer" />
      {me && (
        <button onClick={() => choose(null)} title="名前を選び直す">
          {me.name} さん ▾
        </button>
      )}
      <button onClick={onAdmin} title="運営ログイン">運営</button>
    </header>
  )

  if (loading && !data) return <>{header()}<Loading /></>
  if (error || !data) return <>{header()}<main><ErrorBox message={error ?? '読み込めませんでした'} onRetry={reload} /></main></>

  const active = data.teachers.filter((t) => t.active)
  const me = active.find((t) => t.id === meId)

  if (!me) {
    return (
      <>
        {header()}
        <main>
          <section className="card">
            <h2>あなたの名前を選んでください</h2>
            <p className="muted">この端末に記憶されます。あとから右上で変更できます。</p>
            <div className="row">
              {active.map((t) => (
                <button key={t.id} className="btn" onClick={() => choose(t.id)}>
                  {t.name}
                </button>
              ))}
            </div>
            {active.length === 0 && <p className="empty">講師がまだ登録されていません。運営に登録を依頼してください。</p>}
            <p className="muted small">名前が無い場合は運営に追加を依頼してください。</p>
          </section>
        </main>
      </>
    )
  }

  return (
    <>
      {header(me)}
      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        items={[
          { id: 'submit', label: '希望提出' },
          { id: 'schedule', label: 'シフト表' },
          { id: 'feedback', label: '意見箱' },
          { id: 'guide', label: '使い方' },
        ]}
      />
      <main>
        {data.settings.notice && tab === 'submit' && <div className="notice">{data.settings.notice}</div>}
        {tab === 'submit' && <AvailabilityForm me={me} settings={data.settings} />}
        {tab === 'schedule' && <PublishedSchedule me={me} teachers={data.teachers} />}
        {tab === 'feedback' && <FeedbackBox />}
        {tab === 'guide' && <Guide settings={data.settings} />}
      </main>
    </>
  )
}
