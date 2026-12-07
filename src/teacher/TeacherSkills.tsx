import { useEffect, useRef, useState } from 'react'
import { api, type TeacherAuth } from '../api'
import { ErrorBox, Loading, errorMessage, useLoad, useToast } from '../components/ui'
import { LEVELS, LEVEL_MARK, SKILL_GROUPS, SKILL_KEYS, type SkillLevel } from '../lib/skills'

const stamp = (iso: string) =>
  new Date(iso).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })

/** 講師：教えられる科目（○△×）。押すたびに保存される */
export function TeacherSkills({ auth }: { auth: TeacherAuth }) {
  const toast = useToast()
  const { data, error, reload } = useLoad(() => api.mySkills(auth), [auth.token])
  const [skills, setSkills] = useState<Record<string, SkillLevel> | null>(null)
  const [savedAt, setSavedAt] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const timer = useRef<number | null>(null)
  const latest = useRef<Record<string, SkillLevel>>({})

  useEffect(() => {
    if (!data) return
    setSkills(data.skills)
    latest.current = data.skills
    setSavedAt(data.updated_at)
  }, [data])

  // 画面を離れる前に、まだ送っていない分を送る
  useEffect(
    () => () => {
      if (timer.current) {
        clearTimeout(timer.current)
        api.setMySkills(auth, latest.current).catch(() => {})
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  if (error) return <ErrorBox message={error} onRetry={reload} />
  if (!skills) return <Loading />

  function pick(key: string, lv: SkillLevel) {
    const next = { ...latest.current }
    if (next[key] === lv) delete next[key]
    else next[key] = lv
    latest.current = next
    setSkills(next)
    if (timer.current) clearTimeout(timer.current)
    timer.current = window.setTimeout(async () => {
      timer.current = null
      setSaving(true)
      try {
        setSavedAt(await api.setMySkills(auth, latest.current))
      } catch (e) {
        toast(errorMessage(e), true)
      } finally {
        setSaving(false)
      }
    }, 600)
  }

  const filled = SKILL_KEYS.filter((k) => skills[k]).length

  return (
    <section className="card skills">
      <div className="sec-head">
        <h2>教えられる科目</h2>
        <span className="sk-state">
          <b>{filled}</b>/{SKILL_KEYS.length}
          <small>{saving ? '保存中…' : savedAt ? `${stamp(savedAt)} 更新` : '未入力'}</small>
        </span>
      </div>
      <div className="sk-legend">
        {LEVELS.map((lv) => (
          <span key={lv}>
            <i className={`sk-dot ${lv}`}>{LEVEL_MARK[lv]}</i>
            {lv === 'o' ? '教えられる' : lv === 't' ? '少しなら' : '教えられない'}
          </span>
        ))}
      </div>
      {SKILL_GROUPS.map((g) => (
        <div key={g.id} className="sk-group">
          <h3>{g.label}</h3>
          <ul>
            {g.items.map((it) => (
              <li key={it.key}>
                <span className="sk-name">{it.label}</span>
                <span className="sk-seg" role="radiogroup" aria-label={`${g.label} ${it.label}`}>
                  {LEVELS.map((lv) => (
                    <button
                      key={lv}
                      type="button"
                      role="radio"
                      aria-checked={skills[it.key] === lv}
                      className={`sk-btn ${lv}${skills[it.key] === lv ? ' on' : ''}`}
                      onClick={() => pick(it.key, lv)}
                    >
                      {LEVEL_MARK[lv]}
                    </button>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  )
}
