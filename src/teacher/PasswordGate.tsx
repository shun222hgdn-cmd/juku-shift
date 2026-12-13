import { useEffect, useState, type FormEvent } from 'react'
import { api, type Teacher } from '../api'
import { ErrorBox, Loading, errorMessage } from '../components/ui'
import { Avatar } from '../components/Gate'

/**
 * 名前を選んだあとのパスワード画面。
 * まだ決めていない人は、運営が配った「最初のパスワード」を入れてから、自分のパスワードを決める（ID は無し）。
 */
export function PasswordGate({ me, onDone }: { me: Teacher; onDone: (token: string) => void }) {
  const [has, setHas] = useState<boolean | null>(null)
  const [loadErr, setLoadErr] = useState<string | null>(null)
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [forgot, setForgot] = useState(false)
  /** 最初のパスワード（合っていると確かめられたら ok） */
  const [initial, setInitial] = useState('')
  const [initialOk, setInitialOk] = useState(false)

  const load = () => {
    setLoadErr(null)
    api
      .teacherHasPassword(me.id)
      .then(setHas)
      .catch((e) => setLoadErr(errorMessage(e)))
  }
  useEffect(load, [me.id])

  if (loadErr) return <ErrorBox message={loadErr} onRetry={load} />
  if (has === null) return <Loading />

  const creating = !has

  async function checkInitial(code: string) {
    if (!code || busy) return
    setBusy(true)
    setErr(null)
    try {
      if (await api.teacherCheckInitial(me.id, code)) setInitialOk(true)
      else setErr('最初のパスワードが違います')
    } catch (e) {
      setErr(errorMessage(e))
      api
        .teacherHasPassword(me.id)
        .then(setHas)
        .catch(() => {})
    } finally {
      setBusy(false)
    }
  }

  if (creating && !initialOk)
    return (
      <div className="pw">
        <div className="pw-who">
          <Avatar name={me.name} big />
          <h1>{me.name}</h1>
          <p>最初のパスワードを入れてください</p>
        </div>
        <form
          className="pw-form"
          onSubmit={(e) => {
            e.preventDefault()
            checkInitial(initial)
          }}
        >
          <div className="pw-field">
            <input
              type="password"
              inputMode="numeric"
              value={initial}
              onChange={(e) => {
                const v = e.target.value
                setInitial(v)
                setErr(null)
                if (/^\d{4}$/.test(v)) checkInitial(v)
              }}
              autoComplete="off"
              maxLength={32}
              placeholder="最初のパスワード"
              aria-label="最初のパスワード"
              autoFocus
            />
          </div>
          {err && <p className="pw-err">{err}</p>}
          <button className="btn primary block pw-go" disabled={busy || !initial}>
            {busy ? '確認中…' : '次へ'}
          </button>
        </form>
      </div>
    )
  const tooShort = pw.length < 4
  const mismatch = creating && pw2.length > 0 && pw !== pw2

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (tooShort || (creating && pw !== pw2)) return
    setBusy(true)
    setErr(null)
    try {
      onDone(creating ? await api.teacherSetPassword(me.id, pw, initial) : await api.teacherLogin(me.id, pw))
    } catch (e) {
      setErr(errorMessage(e))
      // 決めようとしたら他の端末で先に決まっていた、など
      if (creating)
        api
          .teacherHasPassword(me.id)
          .then(setHas)
          .catch(() => {})
      if (creating && errorMessage(e).includes('最初のパスワード')) setInitialOk(false)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="pw">
      <div className="pw-who">
        <Avatar name={me.name} big />
        <h1>{me.name}</h1>
        <p>{creating ? '自分だけのパスワードを決めてください' : 'パスワードを入れてください'}</p>
      </div>
      <form className="pw-form" onSubmit={submit}>
        <div className="pw-field">
          <input
            type={show ? 'text' : 'password'}
            value={pw}
            onChange={(e) => setPw(e.target.value)}
            autoComplete={creating ? 'new-password' : 'current-password'}
            maxLength={32}
            placeholder={creating ? '4文字以上（数字だけでもOK）' : 'パスワード'}
            aria-label="パスワード"
            autoFocus
          />
          <button type="button" className="pw-eye" onClick={() => setShow((v) => !v)} aria-label={show ? '文字を隠す' : '文字を表示する'}>
            {show ? '隠す' : '表示'}
          </button>
        </div>
        {creating && (
          <div className="pw-field">
            <input
              type={show ? 'text' : 'password'}
              value={pw2}
              onChange={(e) => setPw2(e.target.value)}
              autoComplete="new-password"
              maxLength={32}
              placeholder="もう一度"
              aria-label="もう一度"
            />
          </div>
        )}
        {mismatch && <p className="pw-err">1回目と違います</p>}
        {err && <p className="pw-err">{err}</p>}
        <button className="btn primary block pw-go" disabled={busy || tooShort || (creating && pw !== pw2)}>
          {busy ? '確認中…' : creating ? 'このパスワードにする' : '開く'}
        </button>
        {creating && <p className="pw-note">この端末では次から入力しなくて済みます</p>}
      </form>
      {!creating && (
        <div className="pw-forgot">
          <button className="link" onClick={() => setForgot((v) => !v)}>
            パスワードを忘れた
          </button>
          {forgot && <p>運営に「パスワードをリセットしてください」と伝えてください。リセット後にもう一度開くと、新しいパスワードを決められます。</p>}
        </div>
      )}
    </div>
  )
}
