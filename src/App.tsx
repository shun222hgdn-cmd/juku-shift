import { useEffect, useState } from 'react'
import { api } from './api'
import { resetDemo } from './api/demoApi'
import { Login } from './components/Login'
import { Loading } from './components/ui'
import { TeacherApp } from './teacher/TeacherApp'
import { AdminApp } from './admin/AdminApp'

type View = 'loading' | 'teacher' | 'login' | 'admin'

export function App() {
  const [view, setView] = useState<View>('loading')

  useEffect(() => {
    api.getRole().then((r) => setView(r)).catch(() => setView('teacher'))
  }, [])

  async function logout() {
    await api.signOut()
    setView('teacher')
  }

  return (
    <>
      {api.demo && (
        <div className="demo-bar">
          <span>デモ版です。入力した内容はこのブラウザの中にだけ保存されます。</span>
          <button onClick={() => { resetDemo(); location.reload() }}>最初の状態に戻す</button>
        </div>
      )}
      {view === 'loading' && <Loading />}
      {view === 'teacher' && <TeacherApp onAdmin={() => setView('login')} />}
      {view === 'login' && <Login onLogin={() => setView('admin')} onCancel={() => setView('teacher')} />}
      {view === 'admin' && <AdminApp onLogout={logout} />}
    </>
  )
}
