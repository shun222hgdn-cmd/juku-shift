import { useState } from 'react'
import { local } from '../lib/storage'
import { useToast } from '../components/ui'
import { fmtMin } from '../lib/dates'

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
  const toast = useToast()
  // 保存した設定。変えるまでこのまま使う
  const [w, setW] = useState<Wage>(() => loadWage(teacherId))
  // 変更中の入力（null＝変更していない）
  const [draft, setDraft] = useState<Wage | null>(() => {
    const saved = loadWage(teacherId)
    return saved.koma === null && saved.jimu === null ? saved : null
  })

  function save() {
    if (!draft) return
    local.setItem(keyOf(teacherId), JSON.stringify(draft))
    setW(draft)
    setDraft(null)
    toast('給料の設定を保存しました')
  }

  const lessonPay = w.koma ? koma * w.koma : 0
  const jimuPay = w.jimu ? (jimu * w.jimu) / 60 : 0
  const any = !!w.koma || !!w.jimu

  return (
    <section className="wage">
      <div className="wage-head">
        <span className="wage-title">
          給与の目安<small>自分だけに表示</small>
        </span>
        <span className="wage-sum">{any ? <b>{yen(lessonPay + jimuPay)}</b> : <em>未設定</em>}</span>
      </div>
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
      {draft ? (
        <div className="wage-form">
          <label>
            授業のコマ給
            <span className="wage-in">
              <input
                type="text"
                inputMode="numeric"
                value={draft.koma ?? ''}
                placeholder="未設定"
                onChange={(e) => setDraft({ ...draft, koma: num(e.target.value) })}
              />
              円
            </span>
          </label>
          <label>
            事務の時給
            <span className="wage-in">
              <input
                type="text"
                inputMode="numeric"
                value={draft.jimu ?? ''}
                placeholder="未設定"
                onChange={(e) => setDraft({ ...draft, jimu: num(e.target.value) })}
              />
              円
            </span>
          </label>
          <div className="wage-actions">
            {any && (
              <button type="button" className="btn small" onClick={() => setDraft(null)}>
                やめる
              </button>
            )}
            <button type="button" className="btn small primary" disabled={draft.koma === w.koma && draft.jimu === w.jimu} onClick={save}>
              保存
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="link wage-edit" onClick={() => setDraft(w)}>
          コマ給・時給を変える
        </button>
      )}
    </section>
  )
}
