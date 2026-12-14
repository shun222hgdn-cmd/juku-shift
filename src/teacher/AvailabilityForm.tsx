import { useEffect, useRef, useState } from 'react'
import { api, type Teacher, type TeacherAuth } from '../api'
import { ErrorBox, Loading, errorMessage, useDialog, useLoad, useScrollToActive, useToast } from '../components/ui'
import {
  DAY_LABELS,
  PERIODS,
  addDays,
  dayOfWeek,
  deadlineLabel,
  formatMD,
  isWeekOpen,
  listInputWeeks,
  remainingLabel,
  shortWeekLabel,
  slotKey,
  todayJST,
  weekDates,
  weekLabel,
  type ISODate,
  type Settings,
  isClosedDay,
} from '../lib/dates'
import { SubmitRules } from './Guide'
import { FixedCard } from './FixedCard'

export function AvailabilityForm({ me, auth, settings }: { me: Teacher; auth: TeacherAuth; settings: Settings }) {
  const toast = useToast()
  const dialog = useDialog()
  const weeks = listInputWeeks(settings)
  const from = weeks.length ? addDays(weeks[0].weekStart, -7) : ''
  const to = weeks.length ? addDays(weeks[weeks.length - 1].weekStart, 5) : ''

  const { data, error, loading, reload } = useLoad(async () => {
    if (!from) return { avail: [], subs: [], fixed: [] }
    const [avail, subs, fixed] = await Promise.all([api.getAvailability(from, to), api.getSubmissions(from, to), api.myFixed(auth).catch(() => [])])
    return { avail: avail.filter((a) => a.teacher_id === me.id), subs: subs.filter((s) => s.teacher_id === me.id), fixed }
  }, [me.id, from, to])
  /** 運営が採用した「いつもの授業」の枠（曜日#時限） */
  const adopted = new Set((data?.fixed ?? []).filter((f) => f.adopted).map((f) => `${f.dow}#${f.period}`))
  const isFixed = (d: ISODate, p: number) => adopted.has(`${dayOfWeek(d)}#${p}`)
  const closed = (d: ISODate) => isClosedDay(d, settings)

  const [sel, setSel] = useState<ISODate | null>(null)
  const [draft, setDraft] = useState<Set<string>>(new Set())
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const keepDraft = useRef<ISODate | null>(null)
  // 開いたまま締切を過ぎたら、その場で入力できなくする
  const [, setTick] = useState(0)
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), 20000)
    return () => clearInterval(id)
  }, [])

  // 最初に開く週：受付中でまだ出していない週 → 受付中の週 → 先頭
  useEffect(() => {
    if (!data || sel) return
    const submitted = new Set(data.subs.map((s) => s.week_start))
    const first = weeks.find((w) => w.open && !submitted.has(w.weekStart)) ?? weeks.find((w) => w.open) ?? weeks[0]
    setSel(first?.weekStart ?? null)
  }, [data, sel, weeks])

  // 週を切り替えたとき・保存後に、サーバーの内容で下書きを作り直す
  useEffect(() => {
    if (!data || !sel) return
    // いつもの枠を保存しただけのときは、書きかけの希望を消さない
    if (keepDraft.current === sel) {
      keepDraft.current = null
      return
    }
    const end = addDays(sel, 5)
    const submitted = data.subs.some((s) => s.week_start === sel)
    const keys = data.avail.filter((a) => a.slot_date >= sel && a.slot_date <= end).map((a) => slotKey(a.slot_date, a.period))
    // まだ出していない週は、いつもの授業が入った状態から始める
    if (!submitted) for (const f of data.fixed) if (f.adopted) keys.push(slotKey(addDays(sel, f.dow - 1), f.period))
    setDraft(new Set(keys.filter((k) => !isClosedDay(k.split('#')[0], settings))))
    setDirty(false)
  }, [data, sel])

  // 締切を過ぎた週の出していない変更は捨てて、提出済みの内容に戻す
  const openNow = !!sel && isWeekOpen(sel, settings)
  useEffect(() => {
    if (sel && !openNow && dirty) {
      toast('締切を過ぎたため、提出していない変更は取り消されました', true)
      reload()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openNow])

  // スマホで選択中の週が横スクロールの外に隠れないように
  const weeksRef = useScrollToActive<HTMLElement>(sel)
  const today = todayJST()

  if (!weeks.length) return <section className="card empty">提出できる週がありません。</section>
  if (error) return <ErrorBox message={error} onRetry={reload} />
  if ((loading && !data) || !sel) return <Loading />

  const submission = data?.subs.find((s) => s.week_start === sel)
  const open = isWeekOpen(sel, settings)
  const selWeek = weeks.find((w) => w.weekStart === sel)
  const days = weekDates(sel)

  async function selectWeek(ws: ISODate) {
    if (ws === sel) return
    if (dirty && !(await dialog.confirm('まだ提出していない変更があります。破棄して週を切り替えますか？', { ok: '破棄して切り替える', danger: true }))) return
    setSel(ws)
  }

  function update(fn: (next: Set<string>) => void) {
    if (!open) return
    setDraft((prev) => {
      const next = new Set(prev)
      fn(next)
      // 休校日には〇を付けない
      for (const k of [...next]) if (closed(k.split('#')[0])) next.delete(k)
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

  // 見出しを押すと、その列／行をまとめて〇・解除
  const toggleMany = (keys: string[]) =>
    update((s) => {
      const ks = keys.filter((k) => !closed(k.split('#')[0]))
      const allOn = ks.every((k) => s.has(k))
      ks.forEach((k) => (allOn ? s.delete(k) : s.add(k)))
    })

  function copyPrevWeek() {
    if (!data || !sel) return
    const prev = addDays(sel, -7)
    const prevEnd = addDays(prev, 5)
    const src = data.avail.filter((a) => a.slot_date >= prev && a.slot_date <= prevEnd)
    if (src.length === 0) {
      toast('前の週の〇がありません', true)
      return
    }
    update((s) => {
      s.clear()
      src.forEach((a) => s.add(slotKey(addDays(a.slot_date, 7), a.period)))
    })
    toast(`${weekLabel(prev)} と同じ〇にしました`)
  }

  async function submit() {
    if (!sel) return
    setBusy(true)
    try {
      const slots = [...draft].map((k) => {
        const [date, period] = k.split('#')
        return { date, period: Number(period) }
      })
      await api.submitAvailability(auth, sel, slots)
      toast(slots.length ? `提出しました（${slots.length}コマ）` : '「この週は入れない」で提出しました')
      reload()
    } catch (e) {
      toast(errorMessage(e), true)
    } finally {
      setBusy(false)
    }
  }

  const submittedAt = submission
    ? new Date(submission.submitted_at).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
    : null

  return (
    <>
      {settings.notice && (
        <div className="notice">
          <b>お知らせ</b>
          {settings.notice}
        </div>
      )}

      <nav className="weeks" aria-label="週" ref={weeksRef}>
        {weeks.map((w) => {
          const sub = data?.subs.some((s) => s.week_start === w.weekStart)
          const state = !w.open
            ? { t: sub ? '締切・提出済み' : '締切済み', c: '' }
            : sub
              ? { t: `提出済み・${remainingLabel(w.deadline)}`, c: 'ok' }
              : { t: `未提出・${remainingLabel(w.deadline)}`, c: 'red' }
          return (
            <button
              key={w.weekStart}
              className={`wk${w.weekStart === sel ? ' on' : ''}`}
              onClick={() => selectWeek(w.weekStart)}
              aria-current={w.weekStart === sel}
            >
              <span className="d">{shortWeekLabel(w.weekStart)}</span>
              <span className={`s ${state.c}`}>{state.t}</span>
            </button>
          )
        })}
      </nav>

      <section className="card">
        <div className="sec-head">
          <div>
            <h2>{weekLabel(sel)}</h2>
            <p className="sub">
              {open && selWeek ? (
                <>
                  締切 {deadlineLabel(sel, settings)}（{remainingLabel(selWeek.deadline)}）
                </>
              ) : (
                <>締切済みのため変更できません。変更は運営に直接連絡してください。</>
              )}
            </p>
          </div>
          {open && (
            <button className="btn small" onClick={copyPrevWeek}>
              前の週と同じにする
            </button>
          )}
        </div>

        <div className="avail-legend">
          {adopted.size > 0 && (
            <>
              <span>
                <i className="lg fix">授業</i>いつもの授業
              </span>
              <span>
                <i className="lg off">休</i>いつもの授業を休みにする
              </span>
            </>
          )}
          <span>
            <i className="lg on">
              <span className="o" />
            </i>
            {adopted.size > 0 ? '追加で入れる' : '入れる'}
          </span>
        </div>
        <table className="avail-grid">
          <thead>
            <tr>
              <th className="ph" />
              {days.map((d, i) => (
                <th key={d} className={[d === today && 'today', closed(d) && 'closed'].filter(Boolean).join(' ') || undefined}>
                  <button disabled={!open || closed(d)} onClick={() => toggleMany(PERIODS.map((p) => slotKey(d, p.no)))} title="この日をまとめて〇／解除">
                    {DAY_LABELS[i]}
                    <span className="dd">{formatMD(d).replace(/\(.\)/, '')}</span>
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
                  if (closed(d))
                    return (
                      <td key={d} className="closed" aria-label={`${formatMD(d)} ${p.no}限 休校日`}>
                        {p.no === 1 ? '休校' : ''}
                      </td>
                    )
                  const on = draft.has(slotKey(d, p.no))
                  const fx = isFixed(d, p.no)
                  const cls = fx ? (on ? ' fix' : ' off') : on ? ' on' : ''
                  return (
                    <td key={d}>
                      <button
                        className={`cell-btn${cls}`}
                        disabled={!open}
                        onClick={() => toggle(d, p.no)}
                        aria-label={`${formatMD(d)} ${p.no}限 ${fx ? (on ? 'いつもの授業' : '休み') : on ? '入れる' : '入れない'}`}
                        aria-pressed={on}
                      >
                        {fx ? on ? <span className="fx">授業</span> : <span className="x">休</span> : on && <span className="o" />}
                      </button>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {open && <p className="hint">曜日や時限の見出しを押すと、その列・行をまとめて〇にできます。</p>}
        {open && (
          <div className="actionbar in-card">
            <div className="state">
              〇 <b>{draft.size}</b> コマ
              {(() => {
                const offs = days.flatMap((d) => PERIODS.filter((p) => !closed(d) && isFixed(d, p.no) && !draft.has(slotKey(d, p.no)))).length
                return offs > 0 ? <span className="off-n">　休み {offs}</span> : null
              })()}
              {dirty ? <span className="dirty">　未提出の変更あり</span> : submittedAt && <span>　{submittedAt} に提出済み</span>}
            </div>
            <button className="btn primary" onClick={submit} disabled={busy || (!dirty && !!submission)}>
              {busy ? '送信中…' : draft.size === 0 ? 'この週は入れない' : submission ? 'この内容で更新' : 'この内容で提出'}
            </button>
          </div>
        )}
      </section>

      <FixedCard
        auth={auth}
        fixed={data?.fixed ?? []}
        onSaved={() => {
          if (dirty) keepDraft.current = sel
          reload()
        }}
      />
      <SubmitRules settings={settings} />
    </>
  )
}
