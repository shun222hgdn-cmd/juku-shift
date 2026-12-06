import type { ISODate, Settings } from '../lib/dates'

export type Role = 'teacher' | 'admin'

export interface Teacher {
  id: string
  name: string
  active: boolean
  sort_order: number
}

/** 生徒。grade は 1〜12（lib/grades.ts） */
export interface Student {
  id: string
  name: string
  grade: number
  active: boolean
}

export interface Availability {
  teacher_id: string
  slot_date: ISODate
  period: number
}

export interface Submission {
  teacher_id: string
  week_start: ISODate
  note: string
  submitted_at: string
}

export interface Assignment {
  id: string
  slot_date: ISODate
  period: number
  teacher_id: string
  /** その時限で座る席（1〜12）。未定は null */
  seat: number | null
  /** 担当する生徒（登録済みの生徒の id） */
  student_ids: string[]
  /** 生徒ごとの科目 { 生徒id: "数学" }（任意） */
  subjects: Record<string, string>
  /** 表示用「山田(中2/数学)・佐藤(高1)」。保存時の学年で固定される */
  students: string
  note: string
  updated_at: string
}

export interface PublishedWeek {
  week_start: ISODate
  published_at: string
}

export const FEEDBACK_CATEGORIES = ['シフト', '業務', '環境', 'その他'] as const
export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number]

export interface Feedback {
  id: string
  category: FeedbackCategory
  body: string
  created_on: ISODate
  status: 'new' | 'read' | 'done'
  reply: string
  is_public: boolean
  /** 「対応済み」にした日時。ここから2週間で自動的に消える */
  done_at: string | null
}

/** 運営⇔講師のチャット。送信から1か月で消える */
export interface ChatMessage {
  id: string
  from_admin: boolean
  body: string
  created_at: string
  read_at: string | null
  /** 送信取り消し済み（本文は消えている） */
  unsent: boolean
}

export interface ChatThread {
  teacher_id: string
  last_body: string | null
  last_at: string | null
  last_from_admin: boolean | null
  last_unsent: boolean | null
  /** 講師から届いて、運営がまだ読んでいない数 */
  unread: number
}

/** 講師側のチャットの本人確認。本番は専用リンクの token、デモは teacherId だけで動く */
export interface ChatAuth {
  teacherId: string
  token: string | null
}

export interface SlotItem {
  teacher_id: string
  seat: number | null
  student_ids: string[]
  subjects: Record<string, string>
  note: string
}

export interface Api {
  readonly demo: boolean
  /** 運営としてログイン中なら 'admin'、それ以外は 'teacher'（講師はログイン不要） */
  getRole(): Promise<Role>
  signInAdmin(email: string, password: string): Promise<void>
  signOut(): Promise<void>

  getSettings(): Promise<Settings>
  updateSettings(s: Settings): Promise<void>

  listTeachers(): Promise<Teacher[]>
  addTeacher(name: string): Promise<void>
  updateTeacher(id: string, patch: Partial<Pick<Teacher, 'name' | 'active' | 'sort_order'>>): Promise<void>

  /** 生徒一覧（運営のみ） */
  listStudents(): Promise<Student[]>
  addStudents(names: string[], grade: number): Promise<void>
  updateStudent(id: string, patch: Partial<Pick<Student, 'name' | 'grade' | 'active'>>): Promise<void>
  /** 生徒を完全に削除（運営のみ）。過去のシフトの表示（名前・学年）は残る */
  deleteStudent(id: string): Promise<void>
  /** 在籍中の全員の学年を1つ上げる。高3 は卒業（在籍から外す） */
  promoteStudents(): Promise<{ promoted: number; graduated: number }>

  getAvailability(from: ISODate, to: ISODate): Promise<Availability[]>
  getSubmissions(from: ISODate, to: ISODate): Promise<Submission[]>
  submitAvailability(
    teacherId: string,
    weekStart: ISODate,
    slots: { date: ISODate; period: number }[],
    note: string,
  ): Promise<void>

  getAssignments(from: ISODate, to: ISODate): Promise<Assignment[]>
  saveSlot(date: ISODate, period: number, items: SlotItem[]): Promise<void>

  listPublished(): Promise<PublishedWeek[]>
  setPublished(weekStart: ISODate, published: boolean): Promise<void>

  listFeedback(): Promise<Feedback[]>
  sendFeedback(category: FeedbackCategory, body: string): Promise<void>
  updateFeedback(id: string, patch: Partial<Pick<Feedback, 'status' | 'reply' | 'is_public'>>): Promise<void>
  deleteFeedback(id: string): Promise<void>

  // ---- チャット ----
  /** true なら講師は「専用リンク」を開かないとチャットを使えない（本番） */
  readonly chatNeedsKey: boolean
  /** 専用リンクの token が誰のものか（使えなければ null） */
  chatWhoami(token: string): Promise<string | null>
  chatList(auth: ChatAuth, markRead: boolean): Promise<ChatMessage[]>
  chatUnread(auth: ChatAuth): Promise<number>
  chatSend(auth: ChatAuth, body: string): Promise<void>
  chatUnsend(auth: ChatAuth, id: string): Promise<void>
  /** 運営：講師ごとの最新メッセージと未読数 */
  chatThreads(): Promise<ChatThread[]>
  chatAdminList(teacherId: string, markRead: boolean): Promise<ChatMessage[]>
  chatAdminSend(teacherId: string, body: string): Promise<void>
  chatAdminUnsend(id: string): Promise<void>
  /** 運営：講師の専用リンク用 token（reset で作り直す） */
  chatKey(teacherId: string, reset: boolean): Promise<string>
}
