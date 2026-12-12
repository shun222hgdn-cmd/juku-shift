import { useState } from 'react'
import { local } from '../lib/storage'
import { fmtMin } from './TeacherAttendance'

/** 講師の給与設定。この端末にだけ保存し、サーバー（運営）には送らない */
interface Wage {
  /** 授業の1コマの給料（円） */
  koma: number | null
  /** 事務の時給（円） */
  jimu: number | null
}
const DEFAULT: Wage = { koma: null, jimu: null }
const keyOf = (teacherId: string) => `juku-shift-pay:${teacherId}`

function loadWage(teacherId: string): Wage {
  try {
    const raw = local.getItem(keyOf(teacherId))
    return raw ? { ...DEFAULT, ...(JSON.parse(raw) as Partial<Wage>) } : DEFAULT
  } catch {
    return DEFAULT
  }
}

const yen = (n: number) => `${Math.round(n).toLocaleString('ja-JP')}円`
const num = (v: string) => {
  const n = Number(v.replace(/[^\d]/g, ''))
  return v.trim() === '' || !Number.isFinite(n) ? null : n
}

/** 勤怠：コマ給・事務の時給を入れると、この月の給与の目安を出す（計算は端末の中だけ） */
export function WageCard({ teacherId, koma, jimu }: { teacherId: string; koma: number; jimu: number }) {
  const [w, setW] = useState<Wage>(() => loadWage(teacherId))
  const [open, setOpen] = useState(() => loadWage(teacherId).koma === null && loadWage(teacherId).jimu === null)
  const set = (p: Partial<Wage>) => {
    const next = { ...w, ...p }
    setW(next)
    local.setItem(keyOf(teacherId), JSON.stringify(next))
  }

  const lessonPay = w.koma ? koma * w.koma : 0
  const jimuPay = w.jimu ? (jimu * w.jimu) / 60 : 0
  const any = !!w.koma || !!w.jimu

  return (
    <section className="wage">
      <button type="button" className="wage-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="wage-title">
          給与の目安<small>自分だけに表示</small>
        </span>
        <span className="wage-sum">{any ? <b>{yen(lessonPay + jimuPay)}</b> : <em>給料を入れる</em>}</span>
      </button>
      {any && (
        <dl className="wage-break">
          {!!w.koma && (
            <div>
              <dt>授業</dt>
              <dd>
                {koma}コマ × {yen(w.koma)} = <b>{yen(lessonPay)}</b>
              </dd>
            </div>
          )}
          {!!w.jimu && (
            <div>
              <dt>事務</dt>
              <dd>
                {fmtMin(jimu)} × {yen(w.jimu)}/時 = <b>{yen(jimuPay)}</b>
              </dd>
            </div>
          )}
        </dl>
      )}
      {open && (
        <div className="wage-form">
          <label>
            授業のコマ給
            <span className="wage-in">
              <input type="text" inputMode="numeric" value={w.koma ?? ''} placeholder="未設定" onChange={(e) => set({ koma: num(e.target.value) })} />円
            </span>
          </label>
          <label>
            事務の時給
            <span className="wage-in">
              <input type="text" inputMode="numeric" value={w.jimu ?? ''} placeholder="未設定" onChange={(e) => set({ jimu: num(e.target.value) })} />円
            </span>
          </label>
          <button type="button" className="btn small" onClick={() => setOpen(false)}>
            閉じる
          </button>
        </div>
      )}
    </section>
  )
}
