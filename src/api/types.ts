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
}
