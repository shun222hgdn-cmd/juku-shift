// Supabase 未設定時に使うデモ用 API（ブラウザの localStorage に保存）。
// 本番と同じルール（締切・公開前は講師に見せない）をここでも再現している。
import type { SkillLevel } from '../lib/skills'
import { SKILL_KEYS } from '../lib/skills'
import type {
  AdminLineStatus,
  Api,
  Assignment,
  Availability,
  FixedAbsence,
  Guest,
  TeacherAuth,
  Makeup,
  ChatMessage,
  Feedback,
  PublishedWeek,
  Recruit,
  Role,
  Student,
  Submission,
  Teacher,
  TeacherFixedRow,
} from './types'
import {
  DEFAULT_SETTINGS,
  isClosedDay,
  PERIODS,
  addDays,
  dayOfWeek,
  isWeekOpen,
  monthStart,
  shiftMonth,
  todayJST,
  weekDates,
  weekStartOf,
  type Settings,
  monthEnd,
} from '../lib/dates'
import { local, session } from '../lib/storage'
import { SUBJECT_MAX, compareStudents, formatStudents, gradeLabel, nextGrade, subjectsFor } from '../lib/grades'

const KEY = 'juku-shift-demo-v20'
const ROLE_KEY = 'juku-shift-demo-role'
/** デモの運営パスワード（メールアドレスは何でもよい） */
export const DEMO_ADMIN_PASSWORD = 'admin'

interface LessonFixed {
  id: string
  dow: number
  period: number
  start_date: string
  teacher_id: string | null
  teacher_name: string
  seat: number | null
  student_ids: string[]
  subjects: Record<string, string>
  guests: Guest[]
  note: string
}

/** デモの「最初のパスワード」（本番の値はDBにだけある） */
const DEMO_INITIAL = '0000'

const DEMO_KOMA = 'demo'

/** デモでは LINE とはつながらない（番号を出すところまで） */
const demoLine = new Map<string, { linked: boolean; code: string | null }>()
const demoAdminLine: AdminLineStatus = { links: [], code: null }

interface DB {
  settings: Settings
  teachers: Teacher[]
  students: Student[]
  availability: Availability[]
  submissions: Submission[]
  assignments: Assignment[]
  published: PublishedWeek[]
  feedback: Feedback[]
  chats: (ChatMessage & { teacher_id: string })[]
  /** 講師だけのグループ */
  group: { id: string; teacher_id: string; body: string; created_at: string; unsent: boolean }[]
  /** 講師ごとにグループをどこまで読んだか */
  groupRead: Record<string, string>
  recruits: (Recruit & { student_ids: string[]; subjects: Record<string, string>; applicants: { teacher_id: string; at: string }[] })[]
  teacherFixed: TeacherFixedRow[]
  /** 「週#講師#曜日#時限」：自動で入れ終わった枠（運営が消しても入れ直さない） */
  fixedApplied: string[]
  attendance: { teacher_id: string; date: string; koma: number; jimu?: number }[]
  /** 毎週固定の授業 */
  lessonFixed: LessonFixed[]
  /** 「週#固定id」：入れ終わった週（運営が消しても入れ直さない） */
  lessonApplied: string[]
  absences: (Omit<FixedAbsence, 'students'> & { lesson_ids: string[] })[]
  /** デモなので平文。本番はサーバーでハッシュ化している */
  passwords: Record<string, string>
  skills?: Record<string, { skills: Record<string, SkillLevel>; updated_at: string }>
  sessions: Record<string, string>
  makeups: Makeup[]
  /** 運営だけの時給（month から先に使う） */
  payRates?: { teacher_id: string; month: string; yen: number | null }[]
  /** コマ記録リンクの合言葉（作り直したときだけ入る） */
  komaKey?: string
}

const MONTH_MS = 31 * 86400000
const FEEDBACK_KEEP_MS = 14 * 86400000
const MAKEUP_KEEP_MS = 7 * 86400000

const NAMES = [
  '佐藤 健',
  '鈴木 美咲',
  '高橋 翔',
  '田中 優花',
  '伊藤 大輝',
  '渡辺 彩',
  '山本 拓海',
  '中村 葵',
  '小林 蓮',
  '加藤 結衣',
  '吉田 陽向',
  '山田 さくら',
  '佐々木 湊',
  '山口 花音',
  '松本 悠真',
  '井上 美月',
  '木村 颯',
  '林 七海',
  '清水 隼',
  '森 ひなた',
]
const STUDENTS = [
  '青木',
  '石川',
  '上田',
  '遠藤',
  '岡田',
  '加藤',
  '北村',
  '工藤',
  '小山',
  '斎藤',
  '坂本',
  '杉山',
  '関',
  '高田',
  '竹内',
  '中島',
  '西村',
  '野口',
  '原',
  '平野',
  '福田',
  '前田',
  '三浦',
  '村上',
  '矢野',
  '安藤',
  '今井',
  '大野',
  '片山',
  '菊地',
  '久保',
  '近藤',
  '酒井',
  '島田',
  '須藤',
  '田村',
]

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
      {
        id: uid(),
        category: 'シフト',
        body: 'どういう基準でシフトが決まっているのか分からないので、教えてほしいです。',
        created_on: addDays(today, -9),
        status: 'done',
        reply: '提出された〇をもとに、直近の出勤コマ数が少ない人から優先して入れる方針にしました。',
        is_public: true,
        done_at: new Date(Date.now() - 5 * 86400000).toISOString(),
      },
      {
        id: uid(),
        category: '業務',
        body: '授業報告の書き方を、講師のあいだでそろえたいです。見本があると助かります。',
        created_on: addDays(today, -6),
        status: 'done',
        reply: '見本を職員室の棚に置きました。来週のミーティングでも説明します。',
        is_public: true,
        done_at: new Date(Date.now() - 2 * 86400000).toISOString(),
      },
      {
        id: uid(),
        category: '環境',
        body: 'ブースのホワイトボードのペンが切れています。',
        created_on: addDays(today, -3),
        status: 'new',
        reply: '',
        is_public: false,
        done_at: null,
      },
      {
        id: uid(),
        category: 'シフト',
        body: '試験期間（1月中旬）は週2コマまでにしたいです。',
        created_on: addDays(today, -1),
        status: 'new',
        reply: '',
        is_public: false,
        done_at: null,
      },
    ],
    chats: demoChats(),
    group: demoGroup(),
    groupRead: {},
    recruits: [],
    teacherFixed: [],
    fixedApplied: [],
    attendance: [],
    lessonFixed: [],
    lessonApplied: [],
    absences: [],
    // 振替の例（講師が来られなかった授業）
    makeups: [
      {
        id: 'm1',
        slot_date: addDays(today, -6),
        period: 6,
        teacher_name: '伊藤 大輝',
        student_id: 's3',
        student_name: '上田',
        grade: 7,
        subject: '数',
        done: false,
        done_at: null,
        created_at: new Date().toISOString(),
      },
      {
        id: 'm2',
        slot_date: addDays(today, -6),
        period: 6,
        teacher_name: '伊藤 大輝',
        student_id: 's7',
        student_name: '北村',
        grade: 9,
        subject: '英',
        done: false,
        done_at: null,
        created_at: new Date().toISOString(),
      },
      {
        id: 'm3',
        slot_date: addDays(today, -3),
        period: 7,
        teacher_name: '渡辺 彩',
        student_id: 's10',
        student_name: '斎藤',
        grade: 10,
        subject: '物',
        done: false,
        done_at: null,
        created_at: new Date().toISOString(),
      },
      {
        id: 'm4',
        slot_date: addDays(today, -12),
        period: 5,
        teacher_name: '中村 葵',
        student_id: 's1',
        student_name: '青木',
        grade: 5,
        subject: '算',
        done: true,
        done_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
      },
    ],
    passwords: {},
    sessions: {},
  }
  // 過去4週〜再来週まで。よく入る5人（t1〜t5）に偏っている「今の状態」を再現する
  for (let w = -4; w <= 3; w++) {
    const ws = addDays(thisWeek, w * 7)
    const submitRate = w >= 2 ? 0.55 : 0.9
    const subs = teachers.filter(() => rand() < submitRate)
    for (const t of subs) {
      db.submissions.push({ teacher_id: t.id, week_start: ws, submitted_at: new Date().toISOString() })
      for (const d of weekDates(ws)) {
        for (const p of PERIODS) {
          const evening = p.no >= 5
          if (rand() < (evening ? 0.6 : 0.25)) db.availability.push({ teacher_id: t.id, slot_date: d, period: p.no })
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
          const rest = avail.filter((id) => !fav.includes(id))
          // 夕方は 6〜9 組、土曜の昼は 4〜6 組。よく入る5人から先に埋める（偏り）
          const want = p.no >= 5 ? 6 + Math.floor(rand() * 4) : 4 + Math.floor(rand() * 3)
          const pick = [...fav, ...rest].slice(0, w === 1 ? Math.ceil(want * 0.7) : want)
          const used = new Set<string>()
          let seatNo = 1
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
            for (const st of picked)
              if (rand() < 0.8)
                subjects[st.id] = (() => {
                  const l = subjectsFor(st.grade)
                  return l[Math.floor(rand() * l.length)]
                })()
            const seat = seatNo
            seatNo += pick.length <= 6 && rand() < 0.4 ? 2 : 1
            db.assignments.push({
              id: uid(),
              slot_date: d,
              period: p.no,
              teacher_id: id,
              seat: seat <= 12 ? seat : null,
              student_ids: picked.map((x) => x.id),
              subjects,
              students: formatStudents(picked, subjects),
              note: '',
              updated_at: new Date().toISOString(),
            })
          }
        }
      }
      if (w <= 1) db.published.push({ week_start: ws, published_at: new Date().toISOString() })
    }
  }
  addShowcase(db, thisWeek)
  addFixedAndAttendance(db, thisWeek)
  // 休校日の例：再来週の水曜。その日の〇・授業は入れない
  const closed = addDays(thisWeek, 16)
  db.settings.closed_days = [closed]
  db.availability = db.availability.filter((a) => a.slot_date !== closed)
  db.assignments = db.assignments.filter((a) => a.slot_date !== closed)
  return db
}

/** 講師の固定（いつも入れる枠）と勤怠の例 */
function addFixedAndAttendance(db: DB, thisWeek: string) {
  db.teacherFixed = []
  db.fixedApplied = []
  db.attendance = []
  const fx: [string, number, number, boolean][] = [
    ['t1', 1, 6, true],
    ['t1', 1, 7, true],
    ['t1', 3, 7, true],
    ['t1', 5, 6, false],
    ['t2', 2, 5, true],
    ['t2', 2, 6, true],
    ['t2', 4, 6, true],
    ['t3', 6, 1, true],
    ['t3', 6, 2, true],
    ['t5', 1, 8, true],
    ['t5', 3, 8, false],
    ['t8', 4, 7, false],
    ['t8', 4, 8, false],
  ]
  // 固定の希望が集まりすぎた枠（未採用で講師があふれている例）
  const crowd: [number, number, number[]][] = [
    [1, 6, [6, 7, 9, 10, 11, 12, 13, 14, 15]],
    [1, 7, [6, 9, 12, 16, 18]],
    [2, 7, [4, 6, 7, 9, 10, 11, 12]],
    [3, 7, [10, 11, 13, 14, 16, 17, 19]],
    [4, 6, [6, 7, 12, 15, 20]],
    [5, 7, [9, 11, 13, 14, 16, 18, 19, 20]],
    [6, 4, [4, 7, 10, 12, 17, 18]],
  ]
  for (const [dow, period, ts] of crowd) for (const n of ts) fx.push([`t${n}`, dow, period, false])
  for (const [t, dow, period, adopted] of fx) db.teacherFixed.push({ teacher_id: t, dow, period, adopted })
  // 授業そのものの固定：来週の授業をいくつか毎週固定にする
  db.lessonFixed = []
  db.lessonApplied = []
  db.absences = []
  const next = addDays(thisWeek, 7)
  const picks = db.assignments.filter(
    (a) =>
      a.slot_date >= next && a.slot_date <= addDays(next, 5) && a.teacher_id && ['t1', 't2', 't3', 't4'].includes(a.teacher_id) && a.student_ids.length > 0,
  )
  const seen = new Set<string>()
  for (const a of picks) {
    if (seen.has(a.teacher_id!) || seen.size >= 4) continue
    seen.add(a.teacher_id!)
    fixFromAssignment(db, a, uid())
  }
  applyLessonFixedCore(db)
  // 先の週：自動で入れる（希望を出している週で〇のない枠は休み）
  applyTeacherFixedCore(db)
  // お休みの例：固定の授業の講師が、再来週のその枠を休みにした（生徒の授業は講師未定に）
  const tpl = db.lessonFixed.find((f) => f.teacher_id === 't2') ?? db.lessonFixed[0]
  if (tpl?.teacher_id) {
    const tid = tpl.teacher_id
    const offDay = addDays(thisWeek, 14 + tpl.dow - 1)
    const off = db.assignments.filter((a) => a.slot_date === offDay && a.period === tpl.period && (a.teacher_id === tid || a.fixed_id === tpl.id))
    for (const a of off) a.teacher_id = null
    db.absences.push({ teacher_id: tid, slot_date: offDay, period: tpl.period, has_students: off.length > 0, seen: false, lesson_ids: off.map((a) => a.id) })
    db.chats.push({
      id: uid(),
      teacher_id: tid,
      from_admin: false,
      body: `［自動メッセージ］
【お休みの連絡】いつもの授業に入れません\n${dateLabel(offDay, tpl.period)}${off.length ? '（生徒あり→講師未定）' : ''}`,
      created_at: new Date(Date.now() - 30 * 60000).toISOString(),
      read_at: null,
      unsent: false,
    })
  }
  // 教えられる科目：3分の2くらいの講師が入力済み
  db.skills = {}
  const rand = rng(20261207)
  for (const t of db.teachers) {
    if (rand() < 0.33) continue
    const strong = rand()
    const skills: Record<string, SkillLevel> = {}
    for (const k of SKILL_KEYS) {
      const hs = k.startsWith('hs-') && !/^hs-(en|ma)/.test(k)
      const r = rand()
      if (hs && r < 0.35) continue
      skills[k] = r < (hs ? 0.25 : 0.7) * (0.6 + strong) ? 'o' : r < 0.85 ? 'x' : 't'
    }
    db.skills[t.id] = { skills, updated_at: new Date(Date.now() - Math.floor(rand() * 20) * 86400000).toISOString() }
  }
  // 勤怠：先週と今週の過去の日を、シフトどおり（一部だけ違う・未記録）に入れておく
  const today = todayJST()
  for (let d = addDays(thisWeek, -7); d < today; d = addDays(d, 1)) {
    if (dayOfWeek(d) === 0) continue
    const counts = new Map<string, number>()
    for (const a of db.assignments) if (a.slot_date === d && a.teacher_id) counts.set(a.teacher_id, (counts.get(a.teacher_id) ?? 0) + 1)
    let k = 0
    for (const [t, c] of counts) {
      k++
      if (t === 't1' && d >= addDays(today, -2)) continue // 佐藤 健は直近が未記録
      if (k % 9 === 0) continue
      db.attendance.push({ teacher_id: t, date: d, koma: k % 13 === 0 ? c + 1 : c, jimu: k % 4 === 0 ? 30 : 0 })
    }
  }
}

/** 新しい機能が分かるように、手入力の講師・生徒と急募の例を入れておく */
function addShowcase(db: DB, thisWeek: string) {
  const next = addDays(thisWeek, 7)
  const now = Date.now()
  const iso = (ms: number) => new Date(now - ms).toISOString()
  const used = (d: string, p: number) => db.assignments.filter((a) => a.slot_date === d && a.period === p)
  const freeSeat = (d: string, p: number) => {
    const taken = new Set(used(d, p).map((a) => a.seat))
    for (let n = 1; n <= 12; n++) if (!taken.has(n)) return n
    return null
  }

  // 来週の火曜6限：登録していない講師（手入力）と体験の生徒（手入力）
  const tue = addDays(next, 1)
  db.assignments.push({
    id: uid(),
    slot_date: tue,
    period: 6,
    teacher_id: null,
    teacher_name: '応援 本部講師',
    seat: freeSeat(tue, 6),
    student_ids: [],
    subjects: {},
    guests: [{ name: '体験 春香', grade: 8, subject: '数' }],
    students: '体験 春香(中2/数)',
    note: '体験授業',
    updated_at: new Date().toISOString(),
  })
  // 来週の木曜5限：登録講師が見る、体験の生徒（学年なし）
  const thu = addDays(next, 3)
  db.assignments.push({
    id: uid(),
    slot_date: thu,
    period: 5,
    teacher_id: 't14',
    seat: freeSeat(thu, 5),
    student_ids: [],
    subjects: {},
    guests: [{ name: '見学 太一', grade: null, subject: '英' }],
    students: '見学 太一(—/英)',
    note: '',
    updated_at: new Date().toISOString(),
  })

  // 来週の水曜7限：担当の講師が自分で出した募集（2人が手を挙げている）
  const wed = addDays(next, 2)
  const target = used(wed, 7).find((a) => a.teacher_id && a.student_ids.length > 0)
  if (target) {
    const by = target.teacher_id
    target.teacher_id = null
    db.recruits.push({
      id: uid(),
      slot_date: wed,
      period: 7,
      student_ids: target.student_ids,
      subjects: target.subjects,
      students: target.students,
      seat: target.seat,
      requested_by: by,
      note: '大学の試験と重なってしまいました',
      status: 'open',
      chosen_teacher: null,
      created_at: iso(3 * 3600000),
      applicants: db.teachers
        .filter((t) => t.active && t.id !== by && !used(wed, 7).some((a) => a.teacher_id === t.id))
        .slice(2, 4)
        .map((t, i) => ({ teacher_id: t.id, at: iso((i ? 40 : 120) * 60000) })),
    })
  }
  // 来週の金曜8限：まだだれも手を挙げていない募集
  const fri = addDays(next, 4)
  const target2 = used(fri, 8).find((a) => a.teacher_id && a.student_ids.length > 0)
  if (target2) {
    target2.teacher_id = null
    db.recruits.push({
      id: uid(),
      slot_date: fri,
      period: 8,
      student_ids: target2.student_ids,
      subjects: target2.subjects,
      students: target2.students,
      seat: target2.seat,
      note: '',
      status: 'open',
      chosen_teacher: null,
      created_at: iso(30 * 60000),
      applicants: [],
    })
  }
  // 先週：決まった募集（終わった募集の例）
  const last = addDays(thisWeek, -7 + 1)
  const done = used(last, 6).find((a) => a.teacher_id && a.student_ids.length > 0)
  if (done) {
    db.recruits.push({
      id: uid(),
      slot_date: last,
      period: 6,
      student_ids: done.student_ids,
      subjects: done.subjects,
      students: done.students,
      seat: done.seat,
      note: '急な欠勤のため',
      status: 'filled',
      chosen_teacher: done.teacher_id,
      created_at: iso(8 * 86400000),
      applicants: [{ teacher_id: done.teacher_id!, at: iso(8 * 86400000 - 3600000) }],
    })
  }
}

function demoChats(): DB['chats'] {
  const ago = (min: number) => new Date(Date.now() - min * 60000).toISOString()
  const m = (teacher_id: string, from_admin: boolean, body: string, min: number, read: boolean): DB['chats'][number] => ({
    id: uid(),
    teacher_id,
    from_admin,
    body,
    created_at: ago(min),
    read_at: read ? ago(min - 1) : null,
    unsent: false,
  })
  return [
    m('t1', true, '来週から冬期講習の時間割になります。午前に入れる日があれば〇をお願いします。', 60 * 5, false),
    m('t6', true, '来週の土曜の午前に入れそうですか？冬期講習の準備で人が足りていません。', 60 * 26, true),
    m('t6', false, '土曜の午前なら2限まで大丈夫です！', 60 * 25, true),
    m('t6', true, 'ありがとうございます。1・2限でお願いします。', 60 * 25 - 10, true),
    m('t9', false, 'すみません、12/10(水)の6限ですが、大学の試験と重なってしまいました。代わってもらえる人はいますか？', 40, false),
    m('t12', true, '今月のシフトの希望がまだ出ていないので、出せるときにお願いします。', 60 * 3, false),
  ]
}

function demoGroup(): DB['group'] {
  const ago = (min: number) => new Date(Date.now() - min * 60000).toISOString()
  const m = (teacher_id: string, body: string, min: number) => ({ id: uid(), teacher_id, body, created_at: ago(min), unsent: false })
  return [
    m('t4', '冬期講習の中3英語、長文のプリントってどこにありますか？', 60 * 30),
    m('t8', '職員室の右の棚の2段目にあります！', 60 * 29),
    m('t4', 'ありがとうございます！', 60 * 29 - 5),
    m('t11', '12/26(土)の2限、だれか代わってもらえる人いませんか？急募にも出しておきます。', 90),
  ]
}

const DOW_JA = ['日', '月', '火', '水', '木', '金', '土']
const slotLabel = (dow: number, period: number) => `${DOW_JA[dow]}${period}`
const dateLabel = (d: string, period: number) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}(${DOW_JA[dayOfWeek(d)]})${period}限`
const emptyLesson = (a: Assignment) => a.student_ids.length === 0 && (a.guests ?? []).length === 0 && !a.note

/** 明日から7週先までの、採用された枠に講師だけの授業を入れる（本番の private.apply_teacher_fixed と同じ） */
function applyTeacherFixedCore(db: DB, teacherId?: string): number {
  const today = todayJST()
  let n = 0
  for (let i = 1; i <= 49; i++) {
    const d = addDays(today, i)
    const dow = dayOfWeek(d)
    if (dow === 0 || isClosedDay(d, db.settings)) continue
    const ws = weekStartOf(d)
    for (const f of db.teacherFixed) {
      if (!f.adopted || f.dow !== dow || (teacherId && f.teacher_id !== teacherId)) continue
      if (!db.teachers.some((t) => t.id === f.teacher_id && t.active)) continue
      const key = `${ws}#${f.teacher_id}#${f.dow}#${f.period}`
      if (db.fixedApplied.includes(key)) continue
      const submitted = db.submissions.some((s) => s.teacher_id === f.teacher_id && s.week_start === ws)
      if (submitted && !db.availability.some((a) => a.teacher_id === f.teacher_id && a.slot_date === d && a.period === f.period)) continue
      if (!db.assignments.some((a) => a.slot_date === d && a.period === f.period && a.teacher_id === f.teacher_id)) {
        db.assignments.push({
          id: uid(),
          slot_date: d,
          period: f.period,
          teacher_id: f.teacher_id,
          teacher_name: '',
          seat: null,
          student_ids: [],
          subjects: {},
          guests: [],
          students: '',
          note: '',
          updated_at: new Date().toISOString(),
        })
        n++
      }
      db.fixedApplied.push(key)
    }
  }
  return n
}
/** keepDays：今日から何日分は残すか（講師が枠を外したときは14＝今日を含む2週間） */
function dropFixedLessons(db: DB, teacherId: string, dow: number, period: number, keepDays = 0) {
  const today = todayJST()
  const keepUntil = addDays(today, keepDays)
  db.assignments = db.assignments.filter(
    (a) =>
      !(
        a.teacher_id === teacherId &&
        a.period === period &&
        dayOfWeek(a.slot_date) === dow &&
        a.slot_date > today &&
        a.slot_date >= keepUntil &&
        emptyLesson(a)
      ),
  )
  const from = addDays(today, -6)
  db.fixedApplied = db.fixedApplied.filter((k) => {
    const [ws, t, w, p] = k.split('#')
    return !(t === teacherId && Number(w) === dow && Number(p) === period && ws >= from)
  })
}

const guestText = (g: Guest) => (g.grade || g.subject ? `${g.name}(${g.grade ? gradeLabel(g.grade) : '—'}${g.subject ? `/${g.subject}` : ''})` : g.name)
function lessonText(db: DB, ids: string[], subjects: Record<string, string>, guests: Guest[]) {
  const list = ids.map((id) => db.students.find((s) => s.id === id)).filter((s): s is Student => !!s)
  return [formatStudents(list, subjects), ...guests.map(guestText)].filter(Boolean).join('・')
}

/** 毎週固定の授業を、明日から7週先まで入れる（本番の private.apply_lesson_fixed と同じ） */
function applyLessonFixedCore(db: DB, fixedId?: string): number {
  const today = todayJST()
  let n = 0
  for (const t of db.lessonFixed) {
    if (fixedId && t.id !== fixedId) continue
    let d = addDays(today, 1) > t.start_date ? addDays(today, 1) : t.start_date
    d = addDays(d, (t.dow - dayOfWeek(d) + 7) % 7)
    for (; d <= addDays(today, 49); d = addDays(d, 7)) {
      const ws = weekStartOf(d)
      const key = `${ws}#${t.id}`
      if (db.lessonApplied.includes(key) || isClosedDay(d, db.settings)) continue
      db.lessonApplied.push(key)
      if (db.assignments.some((a) => a.fixed_id === t.id && a.slot_date === d)) continue
      const here = () => db.assignments.filter((a) => a.slot_date === d && a.period === t.period)
      const ids = t.student_ids.filter((sid) => db.students.some((s) => s.id === sid && s.active) && !here().some((a) => a.student_ids.includes(sid)))
      const subjects = Object.fromEntries(Object.entries(t.subjects).filter(([k]) => ids.includes(k)))
      let teacher = t.teacher_id
      if (teacher) {
        const submitted = db.submissions.some((s) => s.teacher_id === teacher && s.week_start === ws)
        if (
          !db.teachers.some((x) => x.id === teacher && x.active) ||
          db.absences.some((b) => b.teacher_id === teacher && b.slot_date === d && b.period === t.period) ||
          (submitted && !db.availability.some((a) => a.teacher_id === teacher && a.slot_date === d && a.period === t.period))
        )
          teacher = null
      }
      if (teacher) {
        const ex = here().find((a) => a.teacher_id === teacher)
        if (ex) {
          if (emptyLesson(ex)) db.assignments = db.assignments.filter((a) => a !== ex)
          else teacher = null
        }
      }
      const tname = t.teacher_id ? '' : t.teacher_name
      const seat = t.seat != null && here().some((a) => a.seat === t.seat) ? null : t.seat
      if (!teacher && !tname && ids.length === 0 && t.guests.length === 0) continue
      db.assignments.push({
        id: uid(),
        slot_date: d,
        period: t.period,
        teacher_id: teacher,
        teacher_name: tname,
        seat,
        student_ids: ids,
        subjects,
        guests: t.guests,
        students: lessonText(db, ids, subjects, t.guests),
        note: t.note,
        updated_at: new Date().toISOString(),
        fixed_id: t.id,
      })
      n++
    }
  }
  db.absences = db.absences.filter((b) => b.slot_date >= addDays(today, -14))
  return n
}

/** 授業を固定する（保存済みの授業から型を作る） */
function fixFromAssignment(db: DB, a: Assignment, fixedId: string) {
  const dow = dayOfWeek(a.slot_date)
  db.lessonFixed.push({
    id: fixedId,
    dow,
    period: a.period,
    start_date: a.slot_date,
    teacher_id: a.teacher_id,
    teacher_name: a.teacher_name ?? '',
    seat: a.seat,
    student_ids: [...a.student_ids],
    subjects: { ...a.subjects },
    guests: [...(a.guests ?? [])],
    note: a.note,
  })
  a.fixed_id = fixedId
  db.lessonApplied.push(`${weekStartOf(a.slot_date)}#${fixedId}`)
  if (a.teacher_id) {
    const f = db.teacherFixed.find((x) => x.teacher_id === a.teacher_id && x.dow === dow && x.period === a.period)
    if (f) f.adopted = true
    else db.teacherFixed.push({ teacher_id: a.teacher_id, dow, period: a.period, adopted: true, by_lesson: true })
  }
}

function load(): DB {
  const raw = local.getItem(KEY)
  if (raw) {
    try {
      const db = JSON.parse(raw) as DB
      db.settings = { ...DEFAULT_SETTINGS, ...db.settings }
      return db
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
      return { ...DEFAULT_SETTINGS, ...db.settings }
    },
    async updateSettings(s) {
      requireRole('admin')
      const before = db.settings.closed_days ?? []
      db.settings = { ...s }
      // 休校日にした日の〇・授業・急募を消し、外した日はいつもの授業を入れ直す
      const today = todayJST()
      const added = s.closed_days.filter((d) => d >= today && !before.includes(d))
      if (added.length) {
        const hit = (x: { slot_date: string }) => added.includes(x.slot_date)
        db.availability = db.availability.filter((x) => !hit(x))
        db.assignments = db.assignments.filter((x) => !hit(x))
        db.absences = db.absences.filter((x) => !hit(x))
        db.recruits = db.recruits.filter((x) => !hit(x))
      }
      if (before.some((d) => d > today && !s.closed_days.includes(d))) {
        applyLessonFixedCore(db)
        applyTeacherFixedCore(db)
      }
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
    async deleteTeacher(id) {
      requireRole('admin')
      if (db.teachers.find((t) => t.id === id)?.active) throw new Error('在籍中の講師は削除できません。先に「退職」にしてください')
      db.teachers = db.teachers.filter((t) => t.id !== id)
      db.availability = db.availability.filter((a) => a.teacher_id !== id)
      db.submissions = db.submissions.filter((s) => s.teacher_id !== id)
      db.assignments = db.assignments.filter((a) => a.teacher_id !== id)
      db.chats = db.chats.filter((c) => c.teacher_id !== id)
      db.group = db.group.filter((g) => g.teacher_id !== id)
      db.recruits = db.recruits.map((r) => ({ ...r, applicants: r.applicants.filter((a) => a.teacher_id !== id) }))
      delete db.passwords[id]
      for (const [k, v] of Object.entries(db.sessions)) if (v === id) delete db.sessions[k]
      await commit()
    },
    async countTeacherAssignments(id) {
      requireRole('admin')
      return db.assignments.filter((a) => a.teacher_id === id).length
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
    async deleteStudent(id) {
      requireRole('admin')
      db.students = db.students.filter((s) => s.id !== id)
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
    async submitAvailability(auth, weekStart, slots) {
      const r = requireRole()
      const teacherId = r === 'admin' ? auth.teacherId : who(auth)
      if (r !== 'admin' && !isWeekOpen(weekStart, db.settings)) throw new Error('この週は締切を過ぎているため変更できません')
      const end = addDays(weekStart, 5)
      db.availability = db.availability.filter((a) => !(a.teacher_id === teacherId && a.slot_date >= weekStart && a.slot_date <= end))
      for (const s of slots) if (!isClosedDay(s.date, db.settings)) db.availability.push({ teacher_id: teacherId, slot_date: s.date, period: s.period })
      db.submissions = db.submissions.filter((s) => !(s.teacher_id === teacherId && s.week_start === weekStart))
      db.submissions.push({ teacher_id: teacherId, week_start: weekStart, submitted_at: new Date().toISOString() })
      // 採用された枠の休み：生徒のいない自動の授業は消し、生徒の入った授業は講師未定に。運営に知らせる
      const today = todayJST()
      const offs: string[] = []
      const backs: string[] = []
      for (const f of db.teacherFixed) {
        if (f.teacher_id !== teacherId || !f.adopted) continue
        const d = addDays(weekStart, f.dow - 1)
        if (d <= today || isClosedDay(d, db.settings)) continue
        const same = (b: { teacher_id: string; slot_date: string; period: number }) => b.teacher_id === teacherId && b.slot_date === d && b.period === f.period
        const ab = db.absences.find(same)
        if (slots.some((s) => s.date === d && s.period === f.period)) {
          if (ab) {
            if (!db.assignments.some((a) => a.slot_date === d && a.period === f.period && a.teacher_id === teacherId))
              for (const a of db.assignments) if (ab.lesson_ids.includes(a.id) && !a.teacher_id && !a.teacher_name) a.teacher_id = teacherId
            db.absences = db.absences.filter((b) => b !== ab)
            backs.push(dateLabel(d, f.period))
          }
          continue
        }
        db.assignments = db.assignments.filter((a) => !(a.teacher_id === teacherId && a.slot_date === d && a.period === f.period && emptyLesson(a)))
        db.fixedApplied = db.fixedApplied.filter((k) => k !== `${weekStart}#${teacherId}#${f.dow}#${f.period}`)
        const mine = db.assignments.filter((a) => a.teacher_id === teacherId && a.slot_date === d && a.period === f.period)
        for (const a of mine) a.teacher_id = null
        if (!ab) {
          db.absences.push({
            teacher_id: teacherId,
            slot_date: d,
            period: f.period,
            has_students: mine.length > 0,
            seen: false,
            lesson_ids: mine.map((a) => a.id),
          })
          offs.push(dateLabel(d, f.period) + (mine.length ? '（生徒あり→講師未定）' : ''))
        } else if (mine.length) {
          Object.assign(ab, { has_students: true, seen: false, lesson_ids: [...ab.lesson_ids, ...mine.map((a) => a.id)] })
        }
      }
      if (r !== 'admin') {
        if (offs.length)
          pushChat(
            teacherId,
            false,
            `［自動メッセージ］
【お休みの連絡】いつもの授業に入れません\n${offs.join('\n')}`,
          )
        if (backs.length)
          pushChat(
            teacherId,
            false,
            `［自動メッセージ］
【お休みの取り消し】やっぱり入れます\n${backs.join('\n')}`,
          )
      }
      applyLessonFixedCore(db)
      applyTeacherFixedCore(db, teacherId)
      await commit()
    },
    async backupInfo() {
      requireRole('admin')
      return { count: 0, latest: null, oldest: null }
    },
    async exportAll() {
      requireRole('admin')
      const { passwords: _p, sessions: _s, group: _g, groupRead: _r, ...rest } = db
      return { exported_at: new Date().toISOString(), app: 'juku-shift-demo', ...rest }
    },
    async cronStatus() {
      requireRole('admin')
      return []
    },
    async getAssignments(from, to) {
      const r = requireRole()
      return db.assignments.filter((a) => a.slot_date >= from && a.slot_date <= to && (r === 'admin' || isPublished(a.slot_date)))
    },
    async saveSlot(date, period, items) {
      requireRole('admin')
      if (isClosedDay(date, db.settings)) throw new Error('休校日には授業を入れられません')
      const byId = new Map(db.students.map((s) => [s.id, s]))
      const seats = items.map((it) => it.seat).filter((n): n is number => n != null)
      if (seats.some((n) => !Number.isInteger(n) || n < 1 || n > 12)) throw new Error('座席は1〜12で選んでください')
      const dup = seats.find((n, i) => seats.indexOf(n) !== i)
      if (dup != null) throw new Error(`座席${dup}が2つの授業で使われています`)
      const tids = items.map((it) => it.teacher_id).filter((x): x is string => !!x)
      if (new Set(tids).size !== tids.length) throw new Error('同じ講師が同じ時限に2回入っています')
      const tname = (it: (typeof items)[number]) => (it.teacher_id ? '' : (it.teacher_name ?? '').trim().slice(0, 20))
      const clean = (v: string, n: number) =>
        v
          .replace(/[・()（）/]/g, '')
          .trim()
          .slice(0, n)
      const guestsOf = (it: (typeof items)[number]) =>
        (it.guests ?? [])
          .slice(0, 8)
          .map((g) => ({
            name: clean(g.name, 20),
            grade: g.grade && g.grade >= 1 && g.grade <= 12 ? g.grade : null,
            subject: clean(g.subject, SUBJECT_MAX),
            koshu: !!g.koshu,
          }))
          .filter((g) => g.name)
      items = items.filter((it) => it.teacher_id || tname(it) || it.student_ids.length > 0 || guestsOf(it).length > 0)
      const all = items.flatMap((it) => it.student_ids)
      if (new Set(all).size !== all.length) throw new Error('同じ生徒が同じ時限の2つの授業に入っています')
      if (all.some((id) => !byId.has(id))) throw new Error('登録されていない生徒が含まれています')
      db.assignments = db.assignments.filter((a) => !(a.slot_date === date && a.period === period))
      for (const it of items) {
        const list = it.student_ids.map((id) => byId.get(id)!)
        const subjects: Record<string, string> = {}
        for (const id of it.student_ids) {
          const v = it.subjects[id]?.trim().slice(0, SUBJECT_MAX)
          if (v) subjects[id] = v
        }
        db.assignments.push({
          id: uid(),
          slot_date: date,
          period,
          teacher_id: it.teacher_id,
          teacher_name: tname(it),
          seat: it.seat,
          // 表示の文字列と同じ並び（学年→名前）で持つ
          student_ids: [...list].sort(compareStudents).map((s) => s.id),
          subjects,
          koshu: (it.koshu ?? []).filter((id) => it.student_ids.includes(id)),
          guests: guestsOf(it),
          students: [
            formatStudents(list, subjects),
            ...guestsOf(it).map((g) =>
              g.grade || g.subject ? `${g.name}(${g.grade ? gradeLabel(g.grade) : '—'}${g.subject ? `/${g.subject}` : ''})` : g.name,
            ),
          ]
            .filter(Boolean)
            .join('・'),
          note: it.note,
          updated_at: new Date().toISOString(),
          fixed_id: it.fixed_id && db.lessonFixed.some((f) => f.id === it.fixed_id) ? it.fixed_id : null,
        })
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
      purge()
      const list = r === 'admin' ? db.feedback : db.feedback.filter((f) => f.is_public)
      return [...list].sort((a, b) => b.created_on.localeCompare(a.created_on))
    },
    async sendFeedback(category, body) {
      requireRole()
      db.feedback.push({ id: uid(), category, body: body.trim(), created_on: todayJST(), status: 'new', reply: '', is_public: false, done_at: null })
      await commit()
    },
    async updateFeedback(id, patch) {
      requireRole('admin')
      db.feedback = db.feedback.map((f) => {
        if (f.id !== id) return f
        const next = { ...f, ...patch }
        next.done_at = next.status === 'done' ? (f.status === 'done' ? f.done_at : new Date().toISOString()) : null
        return next
      })
      await commit()
    },
    async deleteFeedback(id) {
      requireRole('admin')
      db.feedback = db.feedback.filter((f) => f.id !== id)
      await commit()
    },

    async listMakeups() {
      requireRole('admin')
      purge()
      return [...db.makeups].sort((a, b) => a.slot_date.localeCompare(b.slot_date) || a.period - b.period)
    },
    async addMakeups(items) {
      requireRole('admin')
      const now = new Date().toISOString()
      for (const m of items) db.makeups.push({ ...m, id: uid(), done: false, done_at: null, created_at: now })
      await commit()
    },
    async setMakeupDone(id, done) {
      requireRole('admin')
      db.makeups = db.makeups.map((m) => (m.id === id ? { ...m, done, done_at: done ? new Date().toISOString() : null } : m))
      await commit()
    },
    async deleteMakeup(id) {
      requireRole('admin')
      db.makeups = db.makeups.filter((m) => m.id !== id)
      await commit()
    },

    // ---- 講師のパスワード ----
    async teacherHasPassword(teacherId) {
      return teacherId in db.passwords
    },
    async teacherCheckInitial(teacherId, initial) {
      if (teacherId in db.passwords) throw new Error('パスワードはもう決まっています')
      return initial === DEMO_INITIAL
    },
    async teacherSetPassword(teacherId, password, initial) {
      if (initial !== DEMO_INITIAL) throw new Error('最初のパスワードが違います')
      if (password.length < 4 || password.length > 32) throw new Error('パスワードは4〜32文字にしてください')
      if (teacherId in db.passwords) throw new Error('パスワードはもう決まっています。忘れた場合は運営にリセットを頼んでください')
      db.passwords[teacherId] = password
      const t = newSession(teacherId)
      await commit()
      return t
    },
    async teacherLogin(teacherId, password) {
      await wait()
      if (!(teacherId in db.passwords)) throw new Error('まだパスワードが決まっていません')
      if (db.passwords[teacherId] !== password) throw new Error('パスワードが違います')
      const t = newSession(teacherId)
      await commit()
      return t
    },
    async teacherCheck(token) {
      const id = db.sessions[token]
      return id && db.teachers.some((t) => t.id === id && t.active) ? id : null
    },
    async teacherLogout(token) {
      delete db.sessions[token]
      save(db)
    },
    async resetTeacherPassword(teacherId) {
      requireRole('admin')
      delete db.passwords[teacherId]
      for (const [k, v] of Object.entries(db.sessions)) if (v === teacherId) delete db.sessions[k]
      await commit()
    },
    async teachersWithPassword() {
      requireRole('admin')
      return Object.keys(db.passwords)
    },

    // ---- チャット ----
    async chatList(auth, markRead) {
      requireRole()
      purge()
      const id = who(auth)
      if (markRead) markReadFor(id, true)
      return thread(id)
    },
    async recruitCreate(date, period, studentIds, note) {
      requireRole('admin')
      const a = db.assignments
        .filter((x) => x.slot_date === date && x.period === period && x.student_ids.some((id) => studentIds.includes(id)))
        .sort((x, y) => y.student_ids.length - x.student_ids.length)[0]
      if (!a) throw new Error('先に授業を保存してください')
      if (db.recruits.some((r) => r.status === 'open' && r.slot_date === date && r.period === period && r.student_ids.some((id) => a.student_ids.includes(id))))
        throw new Error('この授業はすでに募集中です')
      a.teacher_id = null
      a.teacher_name = ''
      db.recruits.push({
        id: uid(),
        slot_date: date,
        period,
        student_ids: a.student_ids,
        subjects: a.subjects,
        students: a.students,
        seat: a.seat,
        note: note.trim().slice(0, 200),
        status: 'open',
        chosen_teacher: null,
        created_at: new Date().toISOString(),
        applicants: [],
      })
      await commit()
    },
    async recruitAdminList() {
      requireRole('admin')
      const cut = Date.now() - 14 * 86400000
      return db.recruits
        .filter((r) => r.status === 'open' || new Date(r.created_at).getTime() > cut)
        .sort((a, b) => Number(b.status === 'open') - Number(a.status === 'open') || a.slot_date.localeCompare(b.slot_date) || a.period - b.period)
    },
    async recruitChoose(id, teacherId) {
      requireRole('admin')
      const r = db.recruits.find((x) => x.id === id)
      if (!r || r.status !== 'open') throw new Error('この募集はもう閉じています')
      if (db.assignments.some((a) => a.slot_date === r.slot_date && a.period === r.period && a.teacher_id === teacherId))
        throw new Error('この講師は同じ時限に別の授業が入っています')
      const a = db.assignments.find(
        (x) => x.slot_date === r.slot_date && x.period === r.period && !x.teacher_id && x.student_ids.some((s) => r.student_ids.includes(s)),
      )
      if (a) {
        a.teacher_id = teacherId
        a.teacher_name = ''
      } else
        db.assignments.push({
          id: uid(),
          slot_date: r.slot_date,
          period: r.period,
          teacher_id: teacherId,
          seat: null,
          student_ids: r.student_ids,
          subjects: r.subjects,
          students: r.students,
          note: '',
          updated_at: new Date().toISOString(),
        })
      r.status = 'filled'
      r.chosen_teacher = teacherId
      await commit()
    },
    async recruitCancel(id) {
      requireRole('admin')
      db.recruits = db.recruits.map((r) => (r.id === id && r.status === 'open' ? { ...r, status: 'cancelled' } : r))
      await commit()
    },
    async recruitList(auth) {
      if (!auth.token) return []
      const me = who(auth)
      const today = todayJST()
      return db.recruits
        .filter(
          (r) =>
            (r.status === 'open' && r.slot_date >= today) || (r.status !== 'open' && (r.requested_by === me || r.applicants.some((a) => a.teacher_id === me))),
        )
        .map((r) => ({
          id: r.id,
          slot_date: r.slot_date,
          period: r.period,
          students: r.students,
          seat: r.seat,
          note: r.note,
          status: r.status,
          created_at: r.created_at,
          applied: r.applicants.some((a) => a.teacher_id === me),
          chosen_me: r.chosen_teacher === me,
          mine: r.requested_by === me,
        }))
        .sort((a, b) => Number(b.status === 'open') - Number(a.status === 'open') || a.slot_date.localeCompare(b.slot_date) || a.period - b.period)
    },
    async recruitApply(auth, id, ok) {
      const me = who(auth)
      const r = db.recruits.find((x) => x.id === id)
      if (!r || r.status !== 'open') throw new Error('この募集はもう締め切られました')
      if (r.requested_by === me) throw new Error('自分が出した募集です')
      r.applicants = r.applicants.filter((a) => a.teacher_id !== me)
      if (ok) r.applicants.push({ teacher_id: me, at: new Date().toISOString() })
      await commit()
    },
    async recruitRequest(auth, assignmentId, note) {
      const me = who(auth)
      const a = db.assignments.find((x) => x.id === assignmentId)
      if (!a || a.teacher_id !== me) throw new Error('あなたの授業ではありません')
      if (a.slot_date < todayJST()) throw new Error('終わった授業です')
      if (!db.published.some((p) => p.week_start === weekStartOf(a.slot_date))) throw new Error('まだ公開されていない週です')
      if (a.student_ids.length === 0) throw new Error('生徒が入っていない授業は運営に連絡してください')
      if (
        db.recruits.some(
          (r) => r.status === 'open' && r.slot_date === a.slot_date && r.period === a.period && r.student_ids.some((id) => a.student_ids.includes(id)),
        )
      )
        throw new Error('この授業はすでに募集中です')
      a.teacher_id = null
      a.teacher_name = ''
      db.recruits.push({
        id: uid(),
        slot_date: a.slot_date,
        period: a.period,
        student_ids: a.student_ids,
        subjects: a.subjects,
        students: a.students,
        seat: a.seat,
        note: note.trim().slice(0, 200),
        status: 'open',
        chosen_teacher: null,
        created_at: new Date().toISOString(),
        applicants: [],
        requested_by: me,
      })
      await commit()
    },
    async recruitWithdraw(auth, id) {
      const me = who(auth)
      const r = db.recruits.find((x) => x.id === id)
      if (!r || r.requested_by !== me) throw new Error('あなたが出した募集ではありません')
      if (r.status !== 'open') throw new Error('この募集はもう閉じています')
      if (!db.assignments.some((a) => a.slot_date === r.slot_date && a.period === r.period && a.teacher_id === me)) {
        const a = db.assignments.find(
          (x) => x.slot_date === r.slot_date && x.period === r.period && !x.teacher_id && x.student_ids.some((s) => r.student_ids.includes(s)),
        )
        if (a) {
          a.teacher_id = me
          a.teacher_name = ''
        }
      }
      r.status = 'cancelled'
      await commit()
    },
    async myFixed(auth) {
      if (!auth.token) return []
      const me = who(auth)
      return db.teacherFixed
        .filter((f) => f.teacher_id === me)
        .map(({ dow, period, adopted }) => ({ dow, period, adopted }))
        .sort((a, b) => a.dow - b.dow || a.period - b.period)
    },
    async setMyFixed(auth, slots) {
      const me = who(auth)
      const mine = db.teacherFixed.filter((f) => f.teacher_id === me).sort((a, b) => a.dow - b.dow || a.period - b.period)
      const next = [...new Map(slots.map((s) => [`${s.dow}#${s.period}`, s])).values()].sort((a, b) => a.dow - b.dow || a.period - b.period)
      const label = (xs: { dow: number; period: number }[]) => xs.map((x) => slotLabel(x.dow, x.period)).join('・')
      const before = label(mine)
      const after = label(next)
      if (before === after) return
      for (const f of mine) {
        if (next.some((s) => s.dow === f.dow && s.period === f.period)) continue
        if (f.adopted) dropFixedLessons(db, me, f.dow, f.period, 14)
      }
      db.teacherFixed = db.teacherFixed.filter((f) => f.teacher_id !== me || next.some((s) => s.dow === f.dow && s.period === f.period))
      for (const s of next)
        if (!mine.some((f) => f.dow === s.dow && f.period === s.period)) db.teacherFixed.push({ teacher_id: me, dow: s.dow, period: s.period, adopted: false })
      pushChat(
        me,
        false,
        `［自動メッセージ］
【固定で入れる曜日・時限を変更しました】\n前：${before || 'なし'}\n今：${after || 'なし'}`,
      )
      await commit()
    },
    async listTeacherFixed() {
      requireRole('admin')
      return [...db.teacherFixed].sort((a, b) => a.dow - b.dow || a.period - b.period)
    },
    async adoptTeacherFixed(teacherId, dow, period, adopt) {
      requireRole('admin')
      const f = db.teacherFixed.find((x) => x.teacher_id === teacherId && x.dow === dow && x.period === period)
      if (!f) throw new Error('この枠はもう講師が外しています')
      f.adopted = adopt
      let n = 0
      if (adopt) n = applyTeacherFixedCore(db, teacherId)
      else dropFixedLessons(db, teacherId, dow, period)
      await commit()
      return n
    },
    async fixLesson(date, period, items, fixedId) {
      requireRole('admin')
      db.lessonFixed.push({
        id: fixedId,
        dow: dayOfWeek(date),
        period,
        start_date: date,
        teacher_id: null,
        teacher_name: '',
        seat: null,
        student_ids: [],
        subjects: {},
        guests: [],
        note: '',
      })
      try {
        await this.saveSlot(date, period, items)
      } catch (e) {
        db.lessonFixed = db.lessonFixed.filter((f) => f.id !== fixedId)
        throw e
      }
      const a = db.assignments.find((x) => x.fixed_id === fixedId && x.slot_date === date && x.period === period)
      db.lessonFixed = db.lessonFixed.filter((f) => f.id !== fixedId)
      if (!a) {
        await commit()
        throw new Error('講師か生徒が入った授業だけ固定できます')
      }
      fixFromAssignment(db, a, fixedId)
      const n = applyLessonFixedCore(db, fixedId)
      await commit()
      return n
    },
    async unfixLesson(fixedId, after) {
      requireRole('admin')
      const before = db.assignments.length
      const t = db.lessonFixed.find((f) => f.id === fixedId)
      db.assignments = db.assignments.filter((a) => !(a.fixed_id === fixedId && a.slot_date > after))
      const n = before - db.assignments.length
      for (const a of db.assignments) if (a.fixed_id === fixedId) a.fixed_id = null
      db.lessonFixed = db.lessonFixed.filter((f) => f.id !== fixedId)
      if (t?.teacher_id && !db.lessonFixed.some((f) => f.teacher_id === t.teacher_id && f.dow === t.dow && f.period === t.period)) {
        const tf = db.teacherFixed.find((x) => x.teacher_id === t.teacher_id && x.dow === t.dow && x.period === t.period && x.by_lesson)
        if (tf) {
          db.teacherFixed = db.teacherFixed.filter((x) => x !== tf)
          dropFixedLessons(db, t.teacher_id, t.dow, t.period)
        }
      }
      db.lessonApplied = db.lessonApplied.filter((k) => !k.endsWith(`#${fixedId}`))
      await commit()
      return n
    },
    async listAbsences() {
      requireRole('admin')
      const today = todayJST()
      return db.absences
        .filter((b) => b.slot_date >= today)
        .sort((a, b) => a.slot_date.localeCompare(b.slot_date) || a.period - b.period)
        .map(({ lesson_ids, ...b }) => ({
          ...b,
          students: db.assignments
            .filter((a) => lesson_ids.includes(a.id) && a.students)
            .map((a) => a.students)
            .join('・'),
        }))
    },
    async seeAbsences(one) {
      requireRole('admin')
      for (const b of db.absences) if (!one || (b.teacher_id === one.teacher_id && b.slot_date === one.slot_date && b.period === one.period)) b.seen = true
      await commit()
    },
    async applyTeacherFixed() {
      requireRole('admin')
      const n = applyLessonFixedCore(db) + applyTeacherFixedCore(db)
      if (n) await commit()
      return n
    },
    async myAttendance(auth, from, to) {
      if (!auth.token) return { records: [], shifts: [] }
      const me = who(auth)
      const counts = new Map<string, number>()
      for (const a of db.assignments)
        if (a.teacher_id === me && a.slot_date >= from && a.slot_date <= to && isPublished(a.slot_date))
          counts.set(a.slot_date, (counts.get(a.slot_date) ?? 0) + 1)
      return {
        records: db.attendance
          .filter((r) => r.teacher_id === me && r.date >= from && r.date <= to)
          .map(({ date, koma, jimu }) => ({ date, koma, jimu: jimu ?? 0 })),
        shifts: [...counts].map(([date, count]) => ({ date, count })),
      }
    },
    async setAttendance(auth, date, koma, jimu = 0) {
      const me = who(auth)
      const today = todayJST()
      if (date > monthEnd(today) || date < shiftMonth(monthStart(today), -5)) throw new Error('この日は記録できません')
      db.attendance = db.attendance.filter((r) => !(r.teacher_id === me && r.date === date))
      if (koma != null) {
        if (!Number.isInteger(koma) || koma < 0 || koma > 12) throw new Error('コマ数は0〜12で入れてください')
        if (!Number.isInteger(jimu) || jimu < 0 || jimu > 720) throw new Error('事務作業は0〜720分で入れてください')
        db.attendance.push({ teacher_id: me, date, koma, jimu })
      }
      await commit()
    },
    async mySkills(auth) {
      if (!auth.token) return { skills: {}, updated_at: null }
      const r = db.skills?.[who(auth)]
      return r ? { skills: { ...r.skills }, updated_at: r.updated_at } : { skills: {}, updated_at: null }
    },
    async setMySkills(auth, skills) {
      const at = new Date().toISOString()
      db.skills = { ...(db.skills ?? {}), [who(auth)]: { skills: { ...skills }, updated_at: at } }
      await commit()
      return at
    },
    async allSkills() {
      requireRole('admin')
      return Object.entries(db.skills ?? {}).map(([teacher_id, r]) => ({ teacher_id, skills: { ...r.skills }, updated_at: r.updated_at }))
    },
    async lineStatus(auth) {
      if (!auth.token) return { linked: false, code: null }
      return demoLine.get(who(auth)) ?? { linked: false, code: null }
    },
    async lineCode(auth) {
      const me = who(auth)
      const code = String(Math.floor(Math.random() * 1e6)).padStart(6, '0')
      demoLine.set(me, { linked: false, code })
      return code
    },
    async lineUnlink(auth) {
      demoLine.delete(who(auth))
    },
    async adminLineStatus() {
      requireRole('admin')
      return { links: [...demoAdminLine.links], code: demoAdminLine.code }
    },
    async adminLineCode() {
      requireRole('admin')
      demoAdminLine.code = String(Math.floor(Math.random() * 1e6)).padStart(6, '0')
      // デモ：番号を出して少しすると、つながったことにする
      setTimeout(() => {
        demoAdminLine.links.push({ id: uid(), name: '運営（デモ）', linked_at: new Date().toISOString() })
        demoAdminLine.code = null
      }, 6000)
      return demoAdminLine.code
    },
    async adminLineUnlink(id) {
      requireRole('admin')
      demoAdminLine.links = demoAdminLine.links.filter((l) => l.id !== id)
    },
    async attendanceAdmin(from, to) {
      requireRole('admin')
      const counts = new Map<string, number>()
      for (const a of db.assignments)
        if (a.teacher_id && a.slot_date >= from && a.slot_date <= to)
          counts.set(`${a.teacher_id}#${a.slot_date}`, (counts.get(`${a.teacher_id}#${a.slot_date}`) ?? 0) + 1)
      return {
        records: db.attendance.filter((r) => r.date >= from && r.date <= to),
        shifts: [...counts].map(([k, count]) => {
          const [teacher_id, date] = k.split('#')
          return { teacher_id, date, count }
        }),
      }
    },
    async payRates(month) {
      requireRole('admin')
      const out: Record<string, number> = {}
      for (const r of [...(db.payRates ?? [])].sort((a, b) => a.month.localeCompare(b.month))) {
        if (r.month > month) continue
        if (r.yen === null) delete out[r.teacher_id]
        else out[r.teacher_id] = r.yen
      }
      return out
    },
    async setPayRate(teacherId, month, yen) {
      requireRole('admin')
      db.payRates = (db.payRates ?? []).filter((r) => r.teacher_id !== teacherId || r.month !== month)
      db.payRates.push({ teacher_id: teacherId, month, yen })
      await commit()
    },
    async komaOpen(key) {
      checkKoma(key)
      const today = todayJST()
      const done = new Set(db.attendance.filter((r) => r.date === today && r.koma > 0).map((r) => r.teacher_id))
      const teachers = db.teachers.filter((t) => t.active).sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'ja'))
      return { today, teachers: teachers.map((t) => ({ id: t.id, name: t.name, done: done.has(t.id) })) }
    },
    async komaRecord(key, teacherId, date, koma) {
      checkKoma(key)
      if (date !== todayJST()) throw new Error('日付が変わりました。もう一度選んでください')
      const old = db.attendance.find((r) => r.teacher_id === teacherId && r.date === date)
      db.attendance = db.attendance.filter((r) => r !== old)
      if (koma !== null || old?.jimu) db.attendance.push({ teacher_id: teacherId, date, koma: koma ?? 0, jimu: old?.jimu ?? 0 })
      await commit()
    },
    async komaKey(reset = false) {
      requireRole('admin')
      if (reset) {
        db.komaKey = uid()
        await commit()
      }
      return db.komaKey ?? DEMO_KOMA
    },
    async chatUnread(auth) {
      purge()
      const id = who(auth)
      return db.chats.filter((c) => c.teacher_id === id && c.from_admin && !c.read_at && !c.unsent).length
    },
    async chatSend(auth, body) {
      requireRole()
      pushChat(who(auth), false, body)
      await commit()
    },
    async chatUnsend(auth, id) {
      requireRole()
      const t = who(auth)
      db.chats = db.chats.map((c) => (c.id === id && c.teacher_id === t && !c.from_admin ? { ...c, unsent: true, body: '' } : c))
      await commit()
    },
    // ---- 講師だけのグループ（運営の画面からは呼ばない） ----
    async groupList(auth, markRead) {
      requireRole()
      purge()
      const id = who(auth)
      if (markRead) {
        db.groupRead[id] = new Date().toISOString()
        save(db)
      }
      const names = new Map(db.teachers.map((t) => [t.id, t.name]))
      return [...db.group]
        .sort((a, b) => a.created_at.localeCompare(b.created_at))
        .map((g) => ({ ...g, sender: names.get(g.teacher_id) ?? '', from_admin: false, read_at: null }))
    },
    async groupUnread(auth) {
      purge()
      const id = who(auth)
      const since = db.groupRead[id] ?? ''
      return db.group.filter((g) => g.teacher_id !== id && !g.unsent && g.created_at > since).length
    },
    async groupSend(auth, body) {
      requireRole()
      const id = who(auth)
      const b = body.trim()
      if (b.length < 1 || b.length > 1000) throw new Error('メッセージは1〜1000文字で入力してください')
      const now = new Date().toISOString()
      db.group.push({ id: uid(), teacher_id: id, body: b, created_at: now, unsent: false })
      db.groupRead[id] = now
      await commit()
    },
    async groupUnsend(auth, id) {
      requireRole()
      const t = who(auth)
      db.group = db.group.map((g) => (g.id === id && g.teacher_id === t ? { ...g, unsent: true, body: '' } : g))
      await commit()
    },
    async chatThreads() {
      requireRole('admin')
      purge()
      return db.teachers
        .filter((t) => t.active)
        .map((t) => {
          const list = db.chats.filter((c) => c.teacher_id === t.id).sort((a, b) => a.created_at.localeCompare(b.created_at))
          const last = list[list.length - 1]
          return {
            teacher_id: t.id,
            last_body: last?.body ?? null,
            last_at: last?.created_at ?? null,
            last_from_admin: last?.from_admin ?? null,
            last_unsent: last?.unsent ?? null,
            unread: list.filter((c) => !c.from_admin && !c.read_at && !c.unsent).length,
          }
        })
    },
    async chatAdminList(teacherId, markRead) {
      requireRole('admin')
      purge()
      if (markRead) markReadFor(teacherId, false)
      return thread(teacherId)
    },
    async chatAdminSend(teacherId, body) {
      requireRole('admin')
      pushChat(teacherId, true, body)
      await commit()
    },
    async chatAdminUnsend(id) {
      requireRole('admin')
      db.chats = db.chats.map((c) => (c.id === id && c.from_admin ? { ...c, unsent: true, body: '' } : c))
      await commit()
    },
  }

  /** token が本人のものか確かめて、講師の id を返す */
  function checkKoma(key: string) {
    if (key !== (db.komaKey ?? DEMO_KOMA)) throw new Error('このリンクは使えません。運営に新しいリンクを聞いてください')
  }
  function who(auth: TeacherAuth) {
    if (!auth.token || db.sessions[auth.token] !== auth.teacherId) throw new Error('もう一度パスワードを入れてください')
    return auth.teacherId
  }
  function newSession(teacherId: string) {
    const t = Array.from({ length: 4 }, () => uid())
      .join('')
      .padEnd(40, '0')
    db.sessions[t] = teacherId
    return t
  }
  function thread(teacherId: string): ChatMessage[] {
    return db.chats
      .filter((c) => c.teacher_id === teacherId)
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map(({ teacher_id: _t, ...c }) => c)
  }
  /** fromAdmin=true なら「運営から届いたもの」を既読にする（講師が開いたとき） */
  function markReadFor(teacherId: string, fromAdmin: boolean) {
    let changed = false
    db.chats = db.chats.map((c) => {
      if (c.teacher_id === teacherId && c.from_admin === fromAdmin && !c.read_at && !c.unsent) {
        changed = true
        return { ...c, read_at: new Date().toISOString() }
      }
      return c
    })
    if (changed) save(db)
  }
  function pushChat(teacherId: string, fromAdmin: boolean, body: string) {
    const b = body.trim()
    if (b.length < 1 || b.length > 1000) throw new Error('メッセージは1〜1000文字で入力してください')
    db.chats.push({ id: uid(), teacher_id: teacherId, from_admin: fromAdmin, body: b, created_at: new Date().toISOString(), read_at: null, unsent: false })
  }
  /** チャットは送信から1か月、意見箱は対応済みから2週間で消す */
  function purge() {
    const now = Date.now()
    const before = db.chats.length + db.group.length + db.feedback.length + db.makeups.length
    db.chats = db.chats.filter((c) => now - Date.parse(c.created_at) < MONTH_MS)
    db.group = db.group.filter((g) => now - Date.parse(g.created_at) < MONTH_MS)
    db.feedback = db.feedback.filter((f) => !(f.status === 'done' && f.done_at && now - Date.parse(f.done_at) >= FEEDBACK_KEEP_MS))
    db.makeups = db.makeups.filter((m) => !(m.done && m.done_at && now - Date.parse(m.done_at) >= MAKEUP_KEEP_MS))
    if (db.chats.length + db.group.length + db.feedback.length + db.makeups.length !== before) save(db)
  }
}

export function resetDemo() {
  local.removeItem(KEY)
}
