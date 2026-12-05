import { useEffect, useMemo, useState } from 'react'
import { api, type Teacher } from '../api'
import { ErrorBox, Loading, errorMessage, useDialog, useLoad, useToast } from '../components/ui'
import {
  DAY_LABELS,
  PERIODS,
  addDays,
  deadlineLabel,
  formatMD,
  isWeekOpen,
  listInputWeeks,
  remainingLabel,
  slotKey,
  weekDates,
  weekLabel,
  type ISODate,
  type Settings,
} from '../lib/dates'

export function AvailabilityForm({ me, settings }: { me: Teacher; settings: Settings }) {
  const toast = useToast()
  const dialog = useDialog()
  const weeks = useMemo(() => listInputWeeks(settings), [settings])
  const [sel, setSel] = useState<ISODate | null>(() => (weeks.find((w) => w.open) ?? weeks[0])?.weekStart ?? null)
  const from = weeks.length ? addDays(weeks[0].weekStart, -7) : ''
  const to = weeks.length ? addDays(weeks[weeks.length - 1].weekStart, 5) : ''

  const { data, error, loading, reload } = useLoad(async () => {
    if (!from) return { avail: [], subs: [] }
    const [avail, subs] = await Promise.all([api.getAvailability(from, to), api.getSubmissions(from, to)])
    return { avail: avail.filter((a) => a.teacher_id === me.id), subs: subs.filter((s) => s.teacher_id === me.id) }
  }, [me.id, from, to])

  const [draft, setDraft] = useState<Set<string>>(new Set())
  const [note, setNote] = useState('')
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)

  const submission = data?.subs.find((s) => s.week_start === sel)
  const open = sel ? isWeekOpen(sel, settings) : false

  // 週を切り替えたとき・保存後に、サーバーの内容で下書きを作り直す
  useEffect(() => {
    if (!data || !sel) return
    const end = addDays(sel, 5)
    setDraft(new Set(data.avail.filter((a) => a.slot_date >= sel && a.slot_date <= end).map((a) => slotKey(a.slot_date, a.period))))
    setNote(data.subs.find((s) => s.week_start === sel)?.note ?? '')
    setDirty(false)
  }, [data, sel])

  // スマホで選択中の週が横スクロールの外に隠れないように
  useEffect(() => {
    document.querySelector('.week-chip.on')?.scrollIntoView({ inline: 'center', block: 'nearest' })
  }, [sel, data])

  if (!weeks.length || !sel) return <section className="card empty">提出できる週がありません。</section>
  if (error) return <ErrorBox message={error} onRetry={reload} />
  if (loading && !data) return <Loading />

  const days = weekDates(sel)

  async function selectWeek(ws: ISODate) {
    if (ws === sel) return
    if (dirty && !(await dialog.confirm('保存していない変更があります。破棄して週を切り替えますか？', { ok: '破棄して切り替え', danger: true }))) return
    setSel(ws)
  }

  function update(fn: (next: Set<string>) => void) {
    if (!open) return
    setDraft((prev) => {
      const next = new Set(prev)
      fn(next)
      return next
    })
    setDirty(true)
  }

  const toggle = (d: ISODate, p: number) =>
    update((s) => {
      const k = slotKey(d, p)
      if (s.has(k)) s.delete(k)
      else s.add(k)
    })

  // 見出しをタップすると、その列／行をまとめて〇・解除
  const toggleMany = (keys: string[]) =>
    update((s) => {
      const allOn = keys.every((k) => s.has(k))
      keys.forEach((k) => (allOn ? s.delete(k) : s.add(k)))
    })

  function copyPrevWeek() {
    if (!data || !sel) return
    const prev = addDays(sel, -7)
    const prevEnd = addDays(prev, 5)
    const src = data.avail.filter((a) => a.slot_date >= prev && a.slot_date <= prevEnd)
    if (src.length === 0) {
      toast('前の週の提出がありません', true)
      return
    }
    update((s) => {
      s.clear()
      src.forEach((a) => s.add(slotKey(addDays(a.slot_date, 7), a.period)))
    })
    toast(`前の週（${weekLabel(prev)}）と同じにしました`)
  }

  async function submit() {
    if (!sel) return
    setBusy(true)
    try {
      const slots = [...draft].map((k) => {
        const [date, period] = k.split('#')
        return { date, period: Number(period) }
      })
      await api.submitAvailability(me.id, sel, slots, note.trim())
      toast(slots.length ? `提出しました（${slots.length}コマ）` : '「この週は入れない」で提出しました')
      reload()
    } catch (e) {
      toast(errorMessage(e), true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <section className="card">
        <div className="week-chips">
          {weeks.map((w) => {
            const sub = data?.subs.find((s) => s.week_start === w.weekStart)
            return (
              <button key={w.weekStart} className={`week-chip${w.weekStart === sel ? ' on' : ''}`} onClick={() => selectWeek(w.weekStart)}>
                <div className="w">{weekLabel(w.weekStart)}</div>
                <div className="s">
                  {w.open ? (
                    <>
                      <span className={`badge ${sub ? 'ok' : 'warn'}`}>{sub ? '提出済み' : '未提出'}</span>{' '}
                      <span className="muted">{remainingLabel(w.deadline)}</span>
                    </>
                  ) : (
                    <span className="badge">締切済み{sub ? '・提出済み' : ''}</span>
                  )}
                </div>
              </button>
            )
          })}
        </div>
      </section>

      <section className="card">
        <div className="row between">
          <div>
            <h2>{weekLabel(sel)}</h2>
            <p className="muted small">
              {open
                ? `締切：${deadlineLabel(sel, settings)}（${remainingLabel(weeks.find((w) => w.weekStart === sel)!.deadline)}）　入れる時限をタップして〇にしてください`
                : '締切を過ぎたため変更できません。変更が必要な場合は運営に直接連絡してください。'}
            </p>
          </div>
          {open && (
            <button className="btn small" onClick={copyPrevWeek}>
              前の週と同じにする
            </button>
          )}
        </div>

        <table className="avail-grid">
          <thead>
            <tr>
              <th className="ph" />
              {days.map((d, i) => (
                <th key={d}>
                  <button disabled={!open} onClick={() => toggleMany(PERIODS.map((p) => slotKey(d, p.no)))} title="この日をまとめて〇／解除">
                    {DAY_LABELS[i]}
                    <br />
                    <span className="muted small">{formatMD(d).replace(/\(.\)/, '')}</span>
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {PERIODS.map((p) => (
              <tr key={p.no}>
                <th className="ph">
                  <button disabled={!open} onClick={() => toggleMany(days.map((d) => slotKey(d, p.no)))} title="この時限をまとめて〇／解除">
                    {p.no}限<span className="t">{p.start}〜</span>
                  </button>
                </th>
                {days.map((d) => {
                  const on = draft.has(slotKey(d, p.no))
                  return (
                    <td key={d}>
                      <button
                        className={`cell-btn${on ? ' on' : ''}`}
                        disabled={!open}
                        onClick={() => toggle(d, p.no)}
                        aria-label={`${formatMD(d)} ${p.no}限 ${on ? '入れる' : '入れない'}`}
                        aria-pressed={on}
                      >
                        {on ? '〇' : ''}
                      </button>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted small">曜日や時限の見出しをタップすると、その列・行をまとめて〇／解除できます。</p>

        <label className="field">
          運営への連絡（任意）
          <textarea
            value={note}
            disabled={!open}
            maxLength={500}
            onChange={(e) => {
              setNote(e.target.value)
              setDirty(true)
            }}
            placeholder=""
          />
          <span className="hint">「週◯コマまで」「◯日は早めに上がりたい」など</span>
        </label>

        {open && (
          <div className="sticky-bottom">
            <div className="row between">
              <span className="muted">
                〇 {draft.size}コマ
                {submission && !dirty && <>　・最終提出 {new Date(submission.submitted_at).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</>}
                {dirty && <span className="badge warn" style={{ marginLeft: 6 }}>未保存</span>}
              </span>
              <button className="btn ok" onClick={submit} disabled={busy || (!dirty && !!submission)}>
                {busy ? '送信中…' : submission ? '更新する' : draft.size ? '提出する' : 'この週は入れない で提出'}
              </button>
            </div>
          </div>
        )}
      </section>
    </>
  )
}
