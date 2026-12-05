// Supabase 未設定時に使うデモ用 API（ブラウザの localStorage に保存）。
// 本番と同じルール（締切・公開前は講師に見せない）をここでも再現している。
import type { Api, Assignment, Availability, Feedback, PublishedWeek, Role, Student, Submission, Teacher } from './types'
import {
  DEFAULT_SETTINGS,
  PERIODS,
  addDays,
  dayOfWeek,
  isWeekOpen,
  todayJST,
  weekDates,
  weekStartOf,
  type Settings,
} from '../lib/dates'
import { local, session } from '../lib/storage'
import { SUBJECT_MAX, formatStudents, nextGrade, subjectsFor } from '../lib/grades'

const KEY = 'juku-shift-demo-v4'
const ROLE_KEY = 'juku-shift-demo-role'
/** デモの運営パスワード（メールアドレスは何でもよい） */
export const DEMO_ADMIN_PASSWORD = 'admin'

interface DB {
  settings: Settings
  teachers: Teacher[]
  students: Student[]
  availability: Availability[]
  submissions: Submission[]
  assignments: Assignment[]
  published: PublishedWeek[]
  feedback: Feedback[]
}

const NAMES = [
  '佐藤 健', '鈴木 美咲', '高橋 翔', '田中 優花', '伊藤 大輝', '渡辺 彩', '山本 拓海', '中村 葵',
  '小林 蓮', '加藤 結衣', '吉田 陽向', '山田 さくら', '佐々木 湊', '山口 花音', '松本 悠真',
  '井上 美月', '木村 颯', '林 七海', '清水 隼', '森 ひなた',
]
const STUDENTS = ['青木', '石川', '上田', '遠藤', '岡田', '加藤', '北村', '工藤', '小山', '斎藤', '坂本', '杉山', '関', '高田', '竹内', '中島', '西村', '野口', '原', '平野', '福田', '前田', '三浦', '村上', '矢野', '安藤', '今井', '大野', '片山', '菊地', '久保', '近藤', '酒井', '島田', '須藤', '田村']

function rng(seed: number) {
  return () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return seed / 0x7fffffff
  }
}

const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36)

function seed(): DB {
  const rand = rng(20261205)
  const teachers: Teacher[] = NAMES.map((name, i) => ({ id: `t${i + 1}`, name, active: true, sort_order: i }))
  const today = todayJST()
  const thisWeek = weekStartOf(today)
  const db: DB = {
    settings: { ...DEFAULT_SETTINGS, notice: '年末年始（12/29〜1/3）は休講です。冬期講習期間は午前の授業が増えるので、入れる方は午前の〇もお願いします。' },
    teachers,
    // 中学生・高校生を多めに。学年は 1〜12
    students: STUDENTS.map((name, i) => ({ id: `s${i + 1}`, name, grade: [5, 6, 7, 7, 8, 8, 9, 9, 9, 10, 11, 12][i % 12], active: true })),
    availability: [],
    submissions: [],
    assignments: [],
    published: [],
    feedback: [
      { id: uid(), category: 'シフト', body: 'どういう基準でシフトが決まっているのか分からないので、教えてほしいです。', created_on: addDays(today, -9), status: 'done', reply: '提出された〇をもとに、直近の出勤コマ数が少ない人から優先して入れる方針にしました。アプリで各自の出勤コマ数も見られます。', is_public: true },
      { id: uid(), category: '環境', body: 'ブースのホワイトボードのペンが切れています。', created_on: addDays(today, -3), status: 'new', reply: '', is_public: false },
    ],
  }
  // 過去4週〜再来週まで。よく入る5人（t1〜t5）に偏っている「今の状態」を再現する
  for (let w = -4; w <= 3; w++) {
    const ws = addDays(thisWeek, w * 7)
    const submitRate = w >= 2 ? 0.55 : 0.9
    const subs = teachers.filter(() => rand() < submitRate)
    for (const t of subs) {
      db.submissions.push({ teacher_id: t.id, week_start: ws, note: rand() < 0.15 ? '週3コマまででお願いします' : '', submitted_at: new Date().toISOString() })
      for (const d of weekDates(ws)) {
        for (const p of PERIODS) {
          const evening = p.no >= 5
          if (rand() < (evening ? 0.45 : 0.18)) db.availability.push({ teacher_id: t.id, slot_date: d, period: p.no })
        }
      }
    }
    if (w <= 1) {
      // シフト作成：ほぼ t1〜t5 だけで埋める（偏り）
      for (const d of weekDates(ws)) {
        for (const p of PERIODS) {
          if (p.no < 5 && dayOfWeek(d) !== 6) continue
          const avail = db.availability.filter((a) => a.slot_date === d && a.period === p.no).map((a) => a.teacher_id)
          const fav = avail.filter((id) => ['t1', 't2', 't3', 't4', 't5'].includes(id))
          const pick = (w === 1 ? fav.slice(0, 1) : fav.slice(0, 2)).concat(fav.length === 0 && avail.length && rand() < 0.3 ? [avail[0]] : [])
          const used = new Set<string>()
          let seatNo = 1 + Math.floor(rand() * 6)
          for (const id of pick) {
            const n = rand() < 0.6 ? 2 : 1
            const picked: Student[] = []
            while (picked.length < n) {
              const st = db.students[Math.floor(rand() * db.students.length)]
              if (!used.has(st.id)) {
                used.add(st.id)
                picked.push(st)
              }
            }
            const subjects: Record<string, string> = {}
            for (const st of picked) if (rand() < 0.8) subjects[st.id] = subjectsFor(st.grade)[Math.floor(rand() * 5)]
            const seat = seatNo
            seatNo += 1 + Math.floor(rand() * 3)
            db.assignments.push({ id: uid(), slot_date: d, period: p.no, teacher_id: id, seat: seat <= 12 ? seat : null, student_ids: picked.map((x) => x.id), subjects, students: formatStudents(picked, subjects), note: '', updated_at: new Date().toISOString() })
          }
        }
      }
      if (w <= 0) db.published.push({ week_start: ws, published_at: new Date().toISOString() })
    }
  }
  return db
}

function load(): DB {
  const raw = local.getItem(KEY)
  if (raw) {
    try {
      return JSON.parse(raw) as DB
    } catch {
      /* 壊れていたら作り直す */
    }
  }
  const db = seed()
  save(db)
  return db
}

function save(db: DB) {
  local.setItem(KEY, JSON.stringify(db))
}

const wait = () => new Promise((r) => setTimeout(r, 120))

export function createDemoApi(): Api {
  let db = load()
  const role = (): Role => (session.getItem(ROLE_KEY) === 'admin' ? 'admin' : 'teacher')
  const requireRole = (r?: Role) => {
    const cur = role()
    if (!cur || (r && cur !== r)) throw new Error('権限がありません。ログインし直してください。')
    return cur
  }
  const commit = async () => {
    save(db)
    await wait()
  }
  const isPublished = (date: string) => db.published.some((p) => p.week_start === weekStartOf(date))

  return {
    demo: true,
    async getRole() {
      return role()
    },
    async signInAdmin(_email, password) {
      await wait()
      if (password !== DEMO_ADMIN_PASSWORD) throw new Error('メールアドレスかパスワードが違います')
      session.setItem(ROLE_KEY, 'admin')
    },
    async signOut() {
      session.removeItem(ROLE_KEY)
    },
    async getSettings() {
      requireRole()
      return { ...db.settings }
    },
    async updateSettings(s) {
      requireRole('admin')
      db.settings = { ...s }
      await commit()
    },
    async listTeachers() {
      requireRole()
      return [...db.teachers].sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'ja'))
    },
    async addTeacher(name) {
      requireRole('admin')
      const n = name.trim()
      if (db.teachers.some((t) => t.active && t.name === n)) throw new Error('同じ名前の講師がすでにいます')
      db.teachers.push({ id: uid(), name: n, active: true, sort_order: db.teachers.length })
      await commit()
    },
    async updateTeacher(id, patch) {
      requireRole('admin')
      db.teachers = db.teachers.map((t) => (t.id === id ? { ...t, ...patch } : t))
      await commit()
    },
    async listStudents() {
      requireRole('admin')
      return [...db.students].sort((a, b) => a.grade - b.grade || a.name.localeCompare(b.name, 'ja'))
    },
    async addStudents(names, grade) {
      requireRole('admin')
      for (const n of names.map((x) => x.trim()).filter(Boolean)) db.students.push({ id: uid(), name: n, grade, active: true })
      await commit()
    },
    async updateStudent(id, patch) {
      requireRole('admin')
      db.students = db.students.map((s) => (s.id === id ? { ...s, ...patch, ...(patch.name !== undefined ? { name: patch.name.trim() } : {}) } : s))
      await commit()
    },
    async promoteStudents() {
      requireRole('admin')
      let promoted = 0
      let graduated = 0
      db.students = db.students.map((s) => {
        if (!s.active) return s
        const g = nextGrade(s.grade)
        if (g === null) {
          graduated++
          return { ...s, active: false }
        }
        promoted++
        return { ...s, grade: g }
      })
      await commit()
      return { promoted, graduated }
    },
    async getAvailability(from, to) {
      requireRole()
      return db.availability.filter((a) => a.slot_date >= from && a.slot_date <= to)
    },
    async getSubmissions(from, to) {
      requireRole()
      return db.submissions.filter((s) => s.week_start >= from && s.week_start <= to)
    },
    async submitAvailability(teacherId, weekStart, slots, note) {
      const r = requireRole()
      if (r !== 'admin' && !isWeekOpen(weekStart, db.settings)) throw new Error('この週は締切を過ぎているため変更できません')
      const end = addDays(weekStart, 5)
      db.availability = db.availability.filter((a) => !(a.teacher_id === teacherId && a.slot_date >= weekStart && a.slot_date <= end))
      for (const s of slots) db.availability.push({ teacher_id: teacherId, slot_date: s.date, period: s.period })
      db.submissions = db.submissions.filter((s) => !(s.teacher_id === teacherId && s.week_start === weekStart))
      db.submissions.push({ teacher_id: teacherId, week_start: weekStart, note, submitted_at: new Date().toISOString() })
      await commit()
    },
    async getAssignments(from, to) {
      const r = requireRole()
      return db.assignments.filter((a) => a.slot_date >= from && a.slot_date <= to && (r === 'admin' || isPublished(a.slot_date)))
    },
    async saveSlot(date, period, items) {
      requireRole('admin')
      const byId = new Map(db.students.map((s) => [s.id, s]))
      const seats = items.map((it) => it.seat).filter((n): n is number => n != null)
      if (seats.some((n) => !Number.isInteger(n) || n < 1 || n > 12)) throw new Error('座席は1〜12で選んでください')
      const dup = seats.find((n, i) => seats.indexOf(n) !== i)
      if (dup != null) throw new Error(`座席${dup}に2人の講師が入っています`)
      const all = items.flatMap((it) => it.student_ids)
      if (new Set(all).size !== all.length) throw new Error('同じ生徒が同じ時限に2人の講師に入っています')
      if (all.some((id) => !byId.has(id))) throw new Error('登録されていない生徒が含まれています')
      db.assignments = db.assignments.filter((a) => !(a.slot_date === date && a.period === period))
      for (const it of items) {
        const list = it.student_ids.map((id) => byId.get(id)!)
        const subjects: Record<string, string> = {}
        for (const id of it.student_ids) {
          const v = it.subjects[id]?.trim().slice(0, SUBJECT_MAX)
          if (v) subjects[id] = v
        }
        db.assignments.push({ id: uid(), slot_date: date, period, teacher_id: it.teacher_id, seat: it.seat, student_ids: it.student_ids, subjects, students: formatStudents(list, subjects), note: it.note, updated_at: new Date().toISOString() })
      }
      await commit()
    },
    async listPublished() {
      requireRole()
      return [...db.published].sort((a, b) => b.week_start.localeCompare(a.week_start))
    },
    async setPublished(weekStart, published) {
      requireRole('admin')
      db.published = db.published.filter((p) => p.week_start !== weekStart)
      if (published) db.published.push({ week_start: weekStart, published_at: new Date().toISOString() })
      await commit()
    },
    async listFeedback() {
      const r = requireRole()
      const list = r === 'admin' ? db.feedback : db.feedback.filter((f) => f.is_public)
      return [...list].sort((a, b) => b.created_on.localeCompare(a.created_on))
    },
    async sendFeedback(category, body) {
      requireRole()
      db.feedback.push({ id: uid(), category, body: body.trim(), created_on: todayJST(), status: 'new', reply: '', is_public: false })
      await commit()
    },
    async updateFeedback(id, patch) {
      requireRole('admin')
      db.feedback = db.feedback.map((f) => (f.id === id ? { ...f, ...patch } : f))
      await commit()
    },
    async deleteFeedback(id) {
      requireRole('admin')
      db.feedback = db.feedback.filter((f) => f.id !== id)
      await commit()
    },
  }
}

export function resetDemo() {
  local.removeItem(KEY)
}
