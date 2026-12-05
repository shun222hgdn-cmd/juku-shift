import type { ISODate, Settings } from '../lib/dates'

export type Role = 'teacher' | 'admin'

export interface Teacher {
  id: string
  name: string
  active: boolean
  sort_order: number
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
  students: string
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
