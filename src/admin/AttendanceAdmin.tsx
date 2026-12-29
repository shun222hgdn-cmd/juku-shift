import { useState, type KeyboardEvent, type ReactNode } from 'react'
import { api, type AttendanceData, type Teacher } from '../api'
import { ErrorBox, Loading, errorMessage, useCopy, useLoad, useToast } from '../components/ui'
import { KomaLink } from './KomaLink'
import { addDays, dayOfWeek, fmtMin, monthEnd, monthStart, shiftMonth, todayJST, type ISODate } from '../lib/dates'

const DOW = ['日', '月', '火', '水', '木', '金', '土']
const MAX_YEN = 100000
const yen = (n: number) => n.toLocaleString('ja-JP')
const sum = (a: number[]) => a.reduce((x, y) => x + y, 0)

/** 運営：月ごとの勤怠表（講師 × 日付のコマ数と、運営だけの時給・合計） */
export function AttendanceAdmin({ teachers }: { teachers: Teacher[] }) {
  const today = todayJST()
  const [month, setMonth] = useState(monthStart(addDays(today, -1)))
  const [linkOpen, setLinkOpen] = useState(false)
  const { data, error, reload } = useLoad(async () => {
    const [att, rates] = await Promise.all([api.attendanceAdmin(month, monthEnd(month)), api.payRates(month)])
    return { month, att, rates }
  }, [month])

  if (error) return <ErrorBox message={error} onRetry={reload} />
  const [y, m] = month.split('-').map(Number)
  const nav = (
    <div className="row">
      <button className="btn small" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="前の月">
        ◀
      </button>
      <h2>
        {y}年{m}月の勤怠
      </h2>
      <button className="btn small" onClick={() => setMonth(shiftMonth(month, 1))} disabled={month >= monthStart(today)} aria-label="次の月">
        ▶
      </button>
      <button className="btn small" onClick={() => setLinkOpen(true)}>
        コマ記録リンク
      </button>
    </div>
  )
  return (
    <section className="card">
      {data?.month === month ? (
        <Sheet key={month} month={month} today={today} teachers={teachers} att={data.att} initialRates={data.rates} nav={nav} />
      ) : (
        <>
          <div className="sec-head">{nav}</div>
          <Loading />
        </>
      )}
      {linkOpen && <KomaLink onClose={() => setLinkOpen(false)} />}
    </section>
  )
}

function Sheet({
  month,
  today,
  teachers,
  att,
  initialRates,
  nav,
}: {
  month: ISODate
  today: ISODate
  teachers: Teacher[]
  att: AttendanceData
  initialRates: Record<string, number>
  nav: ReactNode
}) {
  const copy = useCopy()
  const toast = useToast()
  const [rates, setRates] = useState<Record<string, number | null>>(initialRates)

  const days: ISODate[] = []
  for (let d = month; d <= monthEnd(month); d = addDays(d, 1)) days.push(d)
  const rec = new Map(att.records.map((r) => [`${r.teacher_id}#${r.date}`, r]))
  const worked = new Set(att.records.filter((r) => r.koma > 0 || r.jimu).map((r) => r.teacher_id))

  const rows = teachers
    .filter((t) => t.active || worked.has(t.id))
    .map((t) => {
      const cells = days.map((d) => rec.get(`${t.id}#${d}`))
      const koma = sum(cells.map((c) => c?.koma ?? 0))
      const rate = rates[t.id] ?? null
      return { t, cells, koma, jimu: sum(cells.map((c) => c?.jimu ?? 0)), rate, pay: rate === null ? null : koma * rate }
    })
  const dayTotals = days.map((_, i) => sum(rows.map((r) => r.cells[i]?.koma ?? 0)))
  const komaTotal = sum(dayTotals)
  const jimuTotal = sum(rows.map((r) => r.jimu))
  const payTotal = sum(rows.map((r) => r.pay ?? 0))
  const missing = rows.filter((r) => r.koma > 0 && r.rate === null).length
  const label = (d: ISODate) => `${Number(d.slice(8))}(${DOW[dayOfWeek(d)]})`
  const cls = (d: ISODate) => `d${dayOfWeek(d)}${d === today ? ' today' : ''}`

  async function saveRate(teacherId: string, value: number | null) {
    const before = rates[teacherId] ?? null
    setRates((r) => ({ ...r, [teacherId]: value }))
    try {
      await api.setPayRate(teacherId, month, value)
    } catch (e) {
      setRates((r) => ({ ...r, [teacherId]: before }))
      toast(`時給を保存できませんでした。${errorMessage(e)}`, true)
    }
  }

  function copySheet() {
    copy.sheet([
      ['', ...days.map(label), 'コマ計', '事務（分）', '時給', '合計'],
      ...rows.map((r) => [r.t.name, ...r.cells.map((c) => c?.koma ?? 0), r.koma, r.jimu, r.rate ?? '', r.pay ?? '']),
      ['総計', ...dayTotals, komaTotal, jimuTotal, 'お金合計', payTotal],
      ...(jimuTotal > 0
        ? [[], ['事務（分）', ...days.map(label), '計'], ...rows.filter((r) => r.jimu > 0).map((r) => [r.t.name, ...r.cells.map((c) => c?.jimu ?? 0), r.jimu])]
        : []),
    ])
  }

  return (
    <>
      <div className="sec-head">
        {nav}
        <button className="btn small" onClick={copySheet}>
          エクセル用にコピー
        </button>
      </div>
      <div className="sheet-wrap">
        <table className="sheet">
          <thead>
            <tr>
              <th className="name" aria-label="講師" />
              {days.map((d) => (
                <th key={d} className={cls(d)}>
                  {Number(d.slice(8))}
                  <small>({DOW[dayOfWeek(d)]})</small>
                </th>
              ))}
              <th className="koma">コマ計</th>
              {jimuTotal > 0 && <th className="jimu">事務</th>}
              <th className="rate">
                時給<small>1コマ</small>
              </th>
              <th className="pay">合計</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.t.id}>
                <th className="name" scope="row">
                  {r.t.name}
                </th>
                {r.cells.map((c, i) => (
                  <td key={days[i]} className={`${cls(days[i])}${c?.koma ? '' : ' zero'}`} title={c?.jimu ? `事務 ${fmtMin(c.jimu)}` : undefined}>
                    {c?.koma ?? 0}
                    {!!c?.jimu && <small>{c.jimu}分</small>}
                  </td>
                ))}
                <td className="koma">{r.koma}</td>
                {jimuTotal > 0 && <td className="jimu">{r.jimu ? fmtMin(r.jimu) : ''}</td>}
                <td className="rate">
                  <RateInput name={r.t.name} value={r.rate} onSave={(v) => saveRate(r.t.id, v)} />
                </td>
                <td className="pay">{r.pay === null ? '' : yen(r.pay)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th className="name" scope="row">
                総計
              </th>
              {dayTotals.map((n, i) => (
                <td key={days[i]} className={`${cls(days[i])}${n ? '' : ' zero'}`}>
                  {n}
                </td>
              ))}
              <td className="koma">{komaTotal}</td>
              {jimuTotal > 0 && <td className="jimu">{fmtMin(jimuTotal)}</td>}
              <th className="rate">お金合計</th>
              <td className="pay">{yen(payTotal)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="hint">
        {missing > 0 && <b className="sheet-missing">時給が未入力の講師が{missing}人います（お金合計に入っていません）。</b>}
        時給は運営だけに見えます。変えると、この月から先の計算に使います。合計は「コマ計 × 時給」です
        {jimuTotal > 0 && '（青い字は事務の時間で、合計には含みません）'}。
      </p>
    </>
  )
}

/** 時給のマス。Enter・↑↓で上下の講師へ移り、離れたときに保存する */
function RateInput({ name, value, onSave }: { name: string; value: number | null; onSave: (v: number | null) => void }) {
  const [draft, setDraft] = useState<string | null>(null)

  function commit() {
    if (draft === null) return
    setDraft(null)
    const digits = draft.normalize('NFKC').replace(/[^\d]/g, '')
    const next = digits === '' ? null : Math.min(MAX_YEN, Number(digits))
    if (next !== value) onSave(next)
  }

  function onKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Escape') return setDraft(null)
    const step = e.key === 'ArrowUp' || (e.key === 'Enter' && e.shiftKey) ? -1 : e.key === 'ArrowDown' || e.key === 'Enter' ? 1 : 0
    if (!step) return
    e.preventDefault()
    const all = [...e.currentTarget.closest('table')!.querySelectorAll<HTMLInputElement>('.rate input')]
    const to = all[all.indexOf(e.currentTarget) + step]
    if (to) to.focus()
    else e.currentTarget.blur()
  }

  return (
    <input
      type="text"
      inputMode="numeric"
      aria-label={`${name}の時給（円）`}
      value={draft ?? value ?? ''}
      onChange={(e) => setDraft(e.target.value)}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={commit}
      onKeyDown={onKey}
    />
  )
}
