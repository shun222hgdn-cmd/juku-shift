import { useState, type FormEvent } from 'react'
import { api, SCHOOL_NAME } from '../api'
import { DEMO_ADMIN_PASSWORD } from '../api/demoApi'
import { errorMessage } from './ui'

/** 運営ログイン（講師はログイン不要） */
export function Login({ onLogin, onCancel }: { onLogin: () => void; onCancel: () => void }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function signIn(e: string, p: string) {
    setBusy(true)
    setError(null)
    try {
      await api.signInAdmin(e, p)
      onLogin()
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    signIn(email, password)
  }

  return (
    <div className="login">
      <form className="card" onSubmit={submit}>
        <div className="sec-head">
          <h1>運営ログイン</h1>
          <span className="sub">{SCHOOL_NAME}</span>
        </div>
        <label className="field">
          メールアドレス
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required={!api.demo} />
        </label>
        <label className="field">
          パスワード
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        </label>
        {error && <div className="error">{error}</div>}
        <button className="btn primary block" disabled={busy || !password}>
          {busy ? 'ログイン中…' : 'ログイン'}
        </button>
        <button type="button" className="link" onClick={onCancel}>
          講師の画面に戻る
        </button>
        {api.demo && (
          <div className="demo-guide">
            <p>デモ版では、パスワードなしで運営画面を試せます。</p>
            <button type="button" className="btn" disabled={busy} onClick={() => signIn('demo', DEMO_ADMIN_PASSWORD)}>
              運営画面を開く
            </button>
            <ol className="small">
              <li>「シフト作成」でマスを押して、講師と生徒を割り当てる</li>
              <li>名前の横の赤い点は、最近担当が少ない講師</li>
              <li>組み終わったら「講師に公開する」</li>
            </ol>
          </div>
        )}
      </form>
    </div>
  )
}
