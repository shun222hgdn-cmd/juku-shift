import { useEffect, useState, type FormEvent } from 'react'
import { api, type Teacher } from '../api'
import { ErrorBox, Loading, errorMessage } from '../components/ui'

/**
 * 名前を選んだあとのパスワード画面。
 * まだ決めていない人は、ここで自分のパスワードを決める（ID は無し）。
 */
export function PasswordGate({ me, onDone, onBack }: { me: Teacher; onDone: (token: string) => void; onBack: () => void }) {
  const [has, setHas] = useState<boolean | null>(null)
  const [loadErr, setLoadErr] = useState<string | null>(null)
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [forgot, setForgot] = useState(false)

  const load = () => {
    setLoadErr(null)
    api.teacherHasPassword(me.id).then(setHas).catch((e) => setLoadErr(errorMessage(e)))
  }
  useEffect(load, [me.id])

  if (loadErr) return <ErrorBox message={loadErr} onRetry={load} />
  if (has === null) return <Loading />

  const creating = !has
  const tooShort = pw.length < 4
  const mismatch = creating && pw2.length > 0 && pw !== pw2

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (tooShort || (creating && pw !== pw2)) return
    setBusy(true)
    setErr(null)
    try {
      onDone(creating ? await api.teacherSetPassword(me.id, pw) : await api.teacherLogin(me.id, pw))
    } catch (e) {
      setErr(errorMessage(e))
      // 決めようとしたら他の端末で先に決まっていた、など
      if (creating) api.teacherHasPassword(me.id).then(setHas).catch(() => {})
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="card">
      <div className="sec-head">
        <h1>{me.name} さん</h1>
        <button className="link" onClick={onBack}>名前を選び直す</button>
      </div>
      <form className="stack" onSubmit={submit} style={{ marginTop: 12 }}>
        {creating ? (
          <p>
            はじめに、<b>自分だけのパスワード</b>を決めてください（4文字以上・数字だけでもOK）。
            <br />
            <span className="hint">他の人があなたの名前で希望を出したり、チャットを読んだりできないようにするためのものです。この端末では次から入力しなくて済みます。</span>
          </p>
        ) : (
          <p>パスワードを入れてください。</p>
        )}
        <label className="field">
          パスワード
          <input
            type={show ? 'text' : 'password'}
            value={pw}
            onChange={(e) => setPw(e.target.value)}
            autoComplete={creating ? 'new-password' : 'current-password'}
            maxLength={32}
            autoFocus
          />
        </label>
        {creating && (
          <label className="field">
            もう一度
            <input type={show ? 'text' : 'password'} value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" maxLength={32} />
            {mismatch && <span className="hint" style={{ color: 'var(--red)' }}>1回目と違います</span>}
          </label>
        )}
        <label className="check">
          <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> 文字を表示する
        </label>
        {err && <p style={{ color: 'var(--red)' }}>{err}</p>}
        <button className="btn primary block" disabled={busy || tooShort || (creating && pw !== pw2)}>
          {busy ? '確認中…' : creating ? 'このパスワードにする' : '開く'}
        </button>
      </form>
      {!creating && (
        <div style={{ marginTop: 14 }}>
          <button className="link" onClick={() => setForgot((v) => !v)}>パスワードを忘れた</button>
          {forgot && (
            <p className="hint" style={{ marginTop: 6 }}>
              運営に「パスワードをリセットしてください」と伝えてください（LINE・口頭でOK）。リセットされたら、もう一度この画面を開くと新しいパスワードを決められます。
            </p>
          )}
        </div>
      )}
    </section>
  )
}
