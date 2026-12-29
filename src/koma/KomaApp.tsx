import { useEffect, useState } from 'react'
import { api, type KomaTeacher } from '../api'
import { Gate } from '../components/Gate'
import { ErrorBox, Loading, errorMessage, useLoad } from '../components/ui'
import { dayOfWeek, type ISODate } from '../lib/dates'
import { local } from '../lib/storage'

const DOW = ['日', '月', '火', '水', '木', '金', '土']
const KOMA = [1, 2, 3, 4, 5, 6, 7, 8]
const LAST = 'juku-shift-koma-last'
const STALE_MS = 60_000

const dateText = (d: ISODate) => `${Number(d.slice(5, 7))}月${Number(d.slice(8))}日（${DOW[dayOfWeek(d)]}）`

const APP_LINK = (
  <a className="koma-app" href="./index.html">
    シフトアプリ →
  </a>
)

/** このページで扱えない日の直し方。押すとアプリの「勤怠」が開く */
const OTHER_DAYS = (
  <a className="koma-other" href="./index.html#kintai">
    <b>今日以外の日を入れる・直すには</b>
    <span>シフトアプリの「勤怠」で、日付を選んで入れてください。前の日も、今月末までの先の日も入れられます。</span>
    <em>「勤怠」を開く →</em>
    <small>はじめて開く端末では、アプリのパスワードが必要です。</small>
  </a>
)

/** 今日のコマ数だけの専用ページ：名前を押す → コマ数を押す、で終わり */
export function KomaApp() {
  const [key] = useState(() => location.hash.slice(1))
  const { data, error, reload } = useLoad(() => api.komaOpen(key), [key])
  const [who, setWho] = useState<KomaTeacher | null>(null)
  /** 記録し終わったコマ数（null は取り消した） */
  const [result, setResult] = useState<{ koma: number | null } | null>(null)
  const [busy, setBusy] = useState<number | 'clear' | null>(null)
  const [fail, setFail] = useState('')

  function toList() {
    setWho(null)
    setResult(null)
    setFail('')
    reload()
  }

  // 開きっぱなしで次の日になっても、前の日のまま記録しないように読み直す
  useEffect(() => {
    let hiddenAt = 0
    const onVisible = () => {
      if (document.hidden) hiddenAt = Date.now()
      else if (hiddenAt && Date.now() - hiddenAt > STALE_MS) toList()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function record(koma: number | null) {
    if (!who || !data || busy !== null) return
    setBusy(koma ?? 'clear')
    setFail('')
    try {
      await api.komaRecord(key, who.id, data.today, koma)
      if (koma !== null) local.setItem(LAST, who.id)
      setWho({ ...who, done: koma !== null })
      setResult({ koma })
    } catch (e) {
      setFail(errorMessage(e))
      reload()
    } finally {
      setBusy(null)
    }
  }

  if (!data) return <Gate step={APP_LINK}>{error ? <ErrorBox message={error} onRetry={reload} /> : <Loading />}</Gate>

  if (who && result)
    return (
      <Gate step={APP_LINK}>
        <div className="koma-done" role="status">
          <span className="koma-date">{dateText(data.today)}</span>
          <h1>{who.name}</h1>
          {result.koma === null ? (
            <p>今日の記録を取り消しました</p>
          ) : (
            <>
              <strong>
                {result.koma}
                <small>コマ</small>
              </strong>
              <p>記録しました</p>
            </>
          )}
          <button className="btn primary koma-wide" onClick={toList}>
            名前の一覧へ
          </button>
          <button className="btn koma-wide" onClick={() => setResult(null)}>
            {result.koma === null ? '入れ直す' : 'まちがえた・直す'}
          </button>
        </div>
        {OTHER_DAYS}
      </Gate>
    )

  if (who) {
    return (
      <Gate back={toList} step={APP_LINK}>
        <div className="gate-head">
          <span className="koma-date">{dateText(data.today)}</span>
          <h1>{who.name}</h1>
          <span>{who.done ? '記録ずみです。押すと書き直します。' : '今日は何コマ？'}</span>
        </div>
        <div className="koma-grid">
          {KOMA.map((n) => (
            <button key={n} onClick={() => record(n)} disabled={busy !== null} aria-label={`${n}コマ`} className={busy === n ? 'busy' : ''}>
              {n}
            </button>
          ))}
        </div>
        {fail && (
          <p className="pw-err koma-fail" role="alert">
            {fail}
          </p>
        )}
        {who.done && (
          <button className="koma-clear" onClick={() => record(null)} disabled={busy !== null}>
            今日の記録を取り消す
          </button>
        )}
        {OTHER_DAYS}
      </Gate>
    )
  }

  const last = data.teachers.find((t) => t.id === local.getItem(LAST))
  const card = (t: KomaTeacher, cls = '') => (
    <button key={t.id} className={`name-card koma-name${cls}`} onClick={() => setWho(t)}>
      <span>{t.name}</span>
      {t.done && <small>記録ずみ</small>}
    </button>
  )
  return (
    <Gate step={APP_LINK}>
      <div className="gate-head koma-head">
        <span className="koma-date">{dateText(data.today)}</span>
        <h1>今日のコマ数</h1>
        <span>名前を押してください</span>
      </div>
      {last && card(last, ' last')}
      <div className="name-grid">{data.teachers.filter((t) => t !== last).map((t) => card(t))}</div>
      {data.teachers.length === 0 && <p className="gate-empty">講師がまだ登録されていません</p>}
      {OTHER_DAYS}
    </Gate>
  )
}
