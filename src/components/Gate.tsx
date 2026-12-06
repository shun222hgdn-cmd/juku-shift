import type { ReactNode } from 'react'
import { SCHOOL_NAME } from '../api'

const DOW = ['日', '月', '火', '水', '木', '金', '土']
function todayText() {
  const d = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Tokyo' }))
  return `${d.getMonth() + 1}月${d.getDate()}日（${DOW[d.getDay()]}）`
}

/** 入口（役割えらび・名前えらび・パスワード・運営ログイン）の共通の枠 */
export function Gate({ back, step, children }: { back?: () => void; step?: string; children: ReactNode }) {
  return (
    <div className="gate">
      <div className="gate-in">
        <div className="gate-top">
          {back ? (
            <button type="button" className="gate-back" onClick={back} aria-label="戻る">
              <svg viewBox="0 0 24 24" aria-hidden>
                <path d="M15 5l-7 7 7 7" />
              </svg>
              戻る
            </button>
          ) : (
            <span />
          )}
          {step && <span className="gate-step">{step}</span>}
        </div>
        {children}
      </div>
    </div>
  )
}

export function GateBrand() {
  return (
    <div className="gate-brand">
      <span className="gate-date">{todayText()}</span>
      <h1>{SCHOOL_NAME}</h1>
      <span className="gate-app">シフト</span>
    </div>
  )
}

const svg = (d: string) => (
  <svg viewBox="0 0 24 24" aria-hidden>
    <path d={d} />
  </svg>
)

/** 最初の画面：講師か運営か */
export function StartScreen({ onTeacher, onAdmin }: { onTeacher: () => void; onAdmin: () => void }) {
  return (
    <Gate>
      <GateBrand />
      <div className="role-list">
        <button type="button" className="role" onClick={onTeacher}>
          <span className="role-ic">{svg('M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20c.8-3.6 3.9-6 7.5-6s6.7 2.4 7.5 6')}</span>
          <span className="role-tx">
            <b>講師</b>
            <small>希望を出す・シフトを見る</small>
          </span>
          <span className="role-go">{svg('M9 5l7 7-7 7')}</span>
        </button>
        <button type="button" className="role" onClick={onAdmin}>
          <span className="role-ic">{svg('M4 5h16v15H4zM4 10h16M9 5v15M8 3v4M16 3v4')}</span>
          <span className="role-tx">
            <b>運営</b>
            <small>シフトを組む・管理する</small>
          </span>
          <span className="role-go">{svg('M9 5l7 7-7 7')}</span>
        </button>
      </div>
    </Gate>
  )
}

/** 名前の頭文字の丸 */
export function Avatar({ name, big }: { name: string; big?: boolean }) {
  return <span className={`avatar${big ? ' big' : ''}`}>{name.trim().charAt(0)}</span>
}
