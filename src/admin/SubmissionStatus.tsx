import type { ReactNode } from 'react'
import { api, type Teacher } from '../api'
import { APP_URL } from '../lib/appUrl'
import { ErrorBox, Loading, useDialog, useLoad, useToast } from '../components/ui'
import { deadlineLabel, isWeekOpen, weekLabel, type ISODate, type Settings } from '../lib/dates'

/** 講師別の提出状況（誰がどの日の何限に入れるか、を一覧で） */
export function SubmissionStatus({ weekStart, weekNav, teachers, settings }: { weekStart: ISODate; weekNav: ReactNode; teachers: Teacher[]; settings: Settings }) {
  const toast = useToast()
  const dialog = useDialog()
  const { data, error, loading, reload } = useLoad(async () => {
    const subs = await api.getSubmissions(weekStart, weekStart)
    return { subs }
  }, [weekStart])

  if (error) return <ErrorBox message={error} onRetry={reload} />
  if (loading && !data) return <Loading />
  if (!data) return null

  const active = teachers.filter((t) => t.active)
  const subOf = new Map(data.subs.map((s) => [s.teacher_id, s]))
  const missing = active.filter((t) => !subOf.has(t.id))
  const open = isWeekOpen(weekStart, settings)
  const done = active.filter((t) => subOf.has(t.id))

  async function copyReminder() {
    const text =
      `【シフト希望の提出のお願い】\n${weekLabel(weekStart)} の週がまだ未提出の方：\n` +
      missing.map((t) => `・${t.name}`).join('\n') +
      `\n締切は ${deadlineLabel(weekStart, settings)} です。アプリから提出をお願いします。\n${APP_URL}`
    try {
      await navigator.clipboard.writeText(text)
      toast('LINE用の連絡文をコピーしました')
    } catch {
      dialog.show('連絡文（選択してコピーしてください）', <textarea readOnly value={text} rows={8} onFocus={(e) => e.currentTarget.select()} />)
    }
  }

  return (
    <>
      <div className="toolbar">{weekNav}</div>

      <section className="card ss">
        <div className="ss-head">
          <span className="ss-count">
            <b>{data.subs.length}</b> / {active.length}人 提出
          </span>
          <span className="muted small">
            締切 {deadlineLabel(weekStart, settings)}
            {open ? '' : '（締切済み）'}
          </span>
        </div>

        {missing.length > 0 ? (
          <div className="ss-group">
            <div className="ss-label">
              <span className="ss-dot" />
              まだの人 {missing.length}
              <span className="grow" />
              <button className="link" onClick={copyReminder}>
                LINE用の文をコピー
              </button>
            </div>
            <div className="ss-names">
              {missing.map((t) => (
                <span key={t.id} className="ss-name miss">
                  {t.name}
                </span>
              ))}
            </div>
          </div>
        ) : (
          <p className="ss-all">全員そろいました</p>
        )}

        {done.length > 0 && (
          <div className="ss-group">
            <div className="ss-label">出した人 {done.length}</div>
            <div className="ss-names">
              {done.map((t) => (
                <span key={t.id} className="ss-name">
                  {t.name}
                </span>
              ))}
            </div>
          </div>
        )}
      </section>
    </>
  )
}
