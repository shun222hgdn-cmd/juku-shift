import { useState } from 'react'
import { api } from '../api'
import { errorMessage, useDialog, useToast } from '../components/ui'
import { addDays, dayOfWeek, deadlineLabel, formatMD, todayJST, weekLabel, weekStartOf, type ISODate, type Settings } from '../lib/dates'

/** 範囲指定で一度に足せる日数の上限 */
const RANGE_MAX = 62

export function SettingsAdmin({ settings, onSaved }: { settings: Settings; onSaved: () => void }) {
  const toast = useToast()
  const dialog = useDialog()
  const [s, setS] = useState<Settings>(settings)
  const [busy, setBusy] = useState(false)
  const today = todayJST()
  const [from, setFrom] = useState<ISODate>('')
  const [to, setTo] = useState<ISODate>('')
  const example = addDays(weekStartOf(today), 21)
  const valid = s.deadline_days >= 0 && s.deadline_days <= 60
  const upcoming = [...s.closed_days].filter((d) => d >= today).sort()

  function addClosed() {
    if (!from) return
    const end = to && to > from ? to : from
    const days: ISODate[] = []
    for (let d = from; d <= end && days.length < RANGE_MAX; d = addDays(d, 1)) if (dayOfWeek(d) !== 0) days.push(d)
    if (days.length === 0) {
      toast('日曜はもともと授業がありません', true)
      return
    }
    setS({ ...s, closed_days: [...new Set([...s.closed_days, ...days])].sort() })
    setFrom('')
    setTo('')
  }

  async function save() {
    const added = s.closed_days.filter((d) => d >= today && !settings.closed_days.includes(d))
    if (added.length > 0) {
      setBusy(true)
      let n = 0
      try {
        const lo = added[0]
        const hi = added[added.length - 1]
        n = (await api.getAssignments(lo, hi)).filter((a) => added.includes(a.slot_date)).length
      } catch {
        /* 数えられなくても確認は出す */
      }
      setBusy(false)
      const ok = await dialog.confirm(
        <>
          <p>{added.map(formatMD).join('、')} を休校日にします。</p>
          <p>
            この日の講師の〇
            {n > 0 ? (
              <>
                と、組んである授業 <b>{n}件</b>
              </>
            ) : null}
            は消え、講師はこの日に〇を出せなくなります。消した授業は元に戻せません。
          </p>
        </>,
        { ok: '休校日にする', danger: n > 0 },
      )
      if (!ok) return
    }
    setBusy(true)
    try {
      await api.updateSettings({ ...s, notice: s.notice.trim() })
      toast('設定を保存しました')
      onSaved()
    } catch (e) {
      toast(errorMessage(e), true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="card">
      <div className="sec-head">
        <h2>設定</h2>
      </div>
      <label className="field">
        締切（対象週の月曜の何日前か）
        <input type="number" min={0} max={60} value={s.deadline_days} onChange={(e) => setS({ ...s, deadline_days: Number(e.target.value) })} />
        <span className="hint">
          {weekLabel(example)} の週なら、締切は {valid ? deadlineLabel(example, s) : '—'}。締切後は講師がアプリから変更できなくなります（運営は変更可）。
        </span>
      </label>
      <label className="field">
        講師へのお知らせ
        <textarea value={s.notice} onChange={(e) => setS({ ...s, notice: e.target.value })} maxLength={1000} rows={4} />
        <span className="hint">講師の「希望を出す」画面の一番上に表示されます。空欄なら表示しません。</span>
      </label>

      <div className="field">
        校舎の休み（休校日）
        <div className="closed-add">
          <input type="date" value={from} min={today} onChange={(e) => setFrom(e.target.value)} aria-label="休みにする日（から）" />
          <span className="muted">〜</span>
          <input type="date" value={to} min={from || today} onChange={(e) => setTo(e.target.value)} aria-label="休みにする日（まで・1日だけなら空欄）" />
          <button className="btn small" onClick={addClosed} disabled={!from}>
            追加
          </button>
        </div>
        <span className="hint">1日だけなら右は空欄。休校日は講師が〇を出せず、シフト作成でも授業を入れられません。いつもの授業も自動では入りません。</span>
        {upcoming.length > 0 ? (
          <ul className="closed-list">
            {upcoming.map((d) => (
              <li key={d}>
                {formatMD(d)}
                <button
                  className="x"
                  onClick={() => setS({ ...s, closed_days: s.closed_days.filter((x) => x !== d) })}
                  aria-label={`${formatMD(d)} を休校日から外す`}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <span className="hint">これからの休校日はありません。</span>
        )}
      </div>

      <button className="btn primary" onClick={save} disabled={busy || !valid}>
        {busy ? '保存中…' : '保存'}
      </button>
      <p className="muted small">パスワードの変更は Supabase の管理画面（Authentication → Users）から行います。手順は README を参照してください。</p>
    </section>
  )
}
