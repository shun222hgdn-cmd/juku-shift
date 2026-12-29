import { useEffect, useState } from 'react'
import { api } from './api'
import { resetDemo } from './api/demoApi'
import { Login } from './components/Login'
import { Loading } from './components/ui'
import { StartScreen } from './components/Gate'
import { local } from './lib/storage'
import { OPEN_ATTENDANCE, TeacherApp } from './teacher/TeacherApp'
import { AdminApp } from './admin/AdminApp'

type View = 'loading' | 'start' | 'teacher' | 'login' | 'admin'

/** この端末で講師の名前を選んであれば、最初の画面を飛ばす */
const hasTeacher = () => OPEN_ATTENDANCE || !!local.getItem('juku-shift-me')

export function App() {
  const [view, setView] = useState<View>('loading')

  useEffect(() => {
    api
      .getRole()
      .then((r) => setView(r === 'admin' ? 'admin' : hasTeacher() ? 'teacher' : 'start'))
      .catch(() => setView(hasTeacher() ? 'teacher' : 'start'))
  }, [])

  async function logout() {
    await api.signOut()
    setView('start')
  }

  return (
    <>
      {api.demo && (
        <div className="demo-bar">
          <span>デモ版です。入力した内容はこのブラウザの中にだけ保存されます。</span>
          <button
            onClick={() => {
              resetDemo()
              location.reload()
            }}
          >
            最初の状態に戻す
          </button>
        </div>
      )}
      {view === 'loading' && <Loading />}
      {view === 'start' && <StartScreen onTeacher={() => setView('teacher')} onAdmin={() => setView('login')} />}
      {view === 'teacher' && <TeacherApp onExit={() => setView('start')} />}
      {view === 'login' && <Login onLogin={() => setView('admin')} onCancel={() => setView('start')} />}
      {view === 'admin' && <AdminApp onLogout={logout} />}
    </>
  )
}
