import { useState, type FormEvent } from 'react'
import { api } from '../api'
import { DEMO_ADMIN_PASSWORD } from '../api/demoApi'
import { errorMessage } from './ui'
import { Gate } from './Gate'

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
    <Gate back={onCancel} step="運営">
      <div className="gate-head">
        <h1>運営ログイン</h1>
      </div>
      <form className="login-form" onSubmit={submit}>
        <label className="g-field">
          <span>ID・メールアドレス</span>
          <input
            type="text"
            inputMode="email"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="username"
            required={!api.demo}
            autoFocus={!api.demo}
          />
        </label>
        <label className="g-field">
          <span>パスワード</span>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        </label>
        {error && <p className="pw-err">{error}</p>}
        <button className="btn primary block pw-go" disabled={busy || !password}>
          {busy ? 'ログイン中…' : 'ログイン'}
        </button>
      </form>
      {api.demo && (
        <div className="demo-guide">
          <p>デモ版では、パスワードなしで運営画面を試せます。</p>
          <button type="button" className="btn block" disabled={busy} onClick={() => signIn('demo', DEMO_ADMIN_PASSWORD)}>
            運営画面を開く
          </button>
        </div>
      )}
    </Gate>
  )
}
