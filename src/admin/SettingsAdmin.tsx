import { useState } from 'react'
import { api } from '../api'
import { errorMessage, useToast } from '../components/ui'
import { addDays, deadlineLabel, todayJST, weekLabel, weekStartOf, type Settings } from '../lib/dates'

export function SettingsAdmin({ settings, onSaved }: { settings: Settings; onSaved: () => void }) {
  const toast = useToast()
  const [s, setS] = useState<Settings>(settings)
  const [busy, setBusy] = useState(false)
  const example = addDays(weekStartOf(todayJST()), 21)
  const valid = s.deadline_days >= 0 && s.deadline_days <= 60 && s.max_days_ahead >= 7 && s.max_days_ahead <= 120

  async function save() {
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
        <span className="hint">例：{weekLabel(example)} の週 → 締切 {valid ? deadlineLabel(example, s) : '—'}。締切後は講師がアプリから変更できなくなります（運営は変更可）。</span>
      </label>
      <label className="field">
        何日先の週まで入力できるか
        <input type="number" min={7} max={120} value={s.max_days_ahead} onChange={(e) => setS({ ...s, max_days_ahead: Number(e.target.value) })} />
        <span className="hint">31日 ≒ 1か月先まで</span>
      </label>
      <label className="field">
        講師へのお知らせ
        <textarea value={s.notice} onChange={(e) => setS({ ...s, notice: e.target.value })} maxLength={1000} rows={4} />
        <span className="hint">講師の「希望を出す」画面の一番上に表示されます。空欄なら表示しません。</span>
      </label>
      <button className="btn primary" onClick={save} disabled={busy || !valid}>
        {busy ? '保存中…' : '保存'}
      </button>
      <p className="muted small">パスワードの変更は Supabase の管理画面（Authentication → Users）から行います。手順は README を参照してください。</p>
    </section>
  )
}
