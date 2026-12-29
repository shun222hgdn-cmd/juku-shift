import type { SkillLevel } from '../lib/skills'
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
  submitted_at: string
}

export interface Assignment {
  id: string
  slot_date: ISODate
  period: number
  /** 担当講師。null＝講師未定（生徒や座席だけ先に決めてある） */
  teacher_id: string | null
  /** 登録していない講師の名前（手入力）。teacher_id が null のときだけ */
  teacher_name?: string
  /** 登録していない生徒（手入力） */
  guests?: Guest[]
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
  /** 毎週固定の授業から入ったもの（固定の id） */
  fixed_id?: string | null
  /** 講習（冬期講習など）で来ている生徒の id */
  koshu?: string[]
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
  /** 講師グループ：送った講師 */
  teacher_id?: string
  /** 講師グループ：送った講師の名前 */
  sender?: string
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

/** 締切後の急な代理講師の募集 */
export interface Recruit {
  id: string
  slot_date: ISODate
  period: number
  /** 表示用「上田(中1/数)」 */
  students: string
  seat: number | null
  note: string
  status: 'open' | 'filled' | 'cancelled'
  created_at: string
  /** 運営：募集している授業の生徒 */
  student_ids?: string[]
  /** 運営：決まった講師 */
  chosen_teacher?: string | null
  /** 運営：手を挙げた講師 */
  applicants?: { teacher_id: string; at: string }[]
  /** 講師：自分が「入れます」を押しているか */
  applied?: boolean
  /** 講師：自分に決まったか */
  chosen_me?: boolean
  /** 運営：募集を出した講師（運営が出したものは null） */
  requested_by?: string | null
  /** 講師：自分が出した募集か */
  mine?: boolean
}

/** 講師の本人確認。パスワードを入れたときにもらう「この端末用の token」 */
/** 講師のいつも入れる枠。adopted＝運営が採用（毎週自動で入る） */
export interface TeacherFixed {
  dow: number
  period: number
  adopted: boolean
}
export interface TeacherFixedRow extends TeacherFixed {
  teacher_id: string
  /** 授業の固定にあわせて運営が入れた枠 */
  by_lesson?: boolean
}
/** 勤怠：その日の担当コマ数（記録）と、シフト上のコマ数 */
/** done は今日のコマ数を記録ずみか */
export interface KomaTeacher {
  id: string
  name: string
  done: boolean
}
export interface AttendanceData {
  /** jimu：事務作業の分数 */
  records: { teacher_id?: string; date: ISODate; koma: number; jimu?: number }[]
  shifts: { teacher_id?: string; date: ISODate; count: number }[]
}

export interface TeacherAuth {
  teacherId: string
  token: string | null
}

/** 登録していない生徒（手入力）。名前と科目だけ */
export interface Guest {
  name: string
  /** 1〜12。未選択は null */
  grade?: number | null
  subject: string
  /** 講習（冬期講習など）で来ている */
  koshu?: boolean
}

interface SlotItem {
  teacher_id: string | null
  teacher_name?: string
  guests?: Guest[]
  seat: number | null
  student_ids: string[]
  subjects: Record<string, string>
  note: string
  fixed_id?: string | null
  /** 講習で来ている生徒の id（student_ids のうち） */
  koshu?: string[]
}

/** 講師が「いつもの授業」を休みにしたもの */
export interface FixedAbsence {
  teacher_id: string
  slot_date: ISODate
  period: number
  /** 生徒の入った授業があった（講師未定にした） */
  has_students: boolean
  seen: boolean
  /** 講師未定になった授業の生徒 */
  students: string
}

export interface SkillSheet {
  skills: Record<string, SkillLevel>
  updated_at: string | null
}

export interface LineStatus {
  linked: boolean
  code: string | null
}

/** 振替になった生徒。いつ・だれ先生の授業・何の科目か */
export interface Makeup {
  id: string
  slot_date: ISODate
  period: number
  teacher_name: string
  student_id: string | null
  student_name: string
  grade: number | null
  subject: string
  done: boolean
  done_at: string | null
  created_at: string
}
export type NewMakeup = Pick<Makeup, 'slot_date' | 'period' | 'teacher_name' | 'student_id' | 'student_name' | 'grade' | 'subject'>

/** 運営：当日の急募をLINEで受け取る人 */
export interface AdminLineStatus {
  links: { id: string; name: string; linked_at: string }[]
  code: string | null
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
  /** 退職した講師を削除（提出・チャット・過去の担当もいっしょに消える） */
  deleteTeacher(id: string): Promise<void>
  /** その講師の担当（過去も含む）のコマ数 */
  countTeacherAssignments(id: string): Promise<number>
  updateTeacher(id: string, patch: Partial<Pick<Teacher, 'name' | 'active' | 'sort_order'>>): Promise<void>

  /** 生徒一覧（運営のみ） */
  listStudents(): Promise<Student[]>
  addStudents(names: string[], grade: number): Promise<void>
  updateStudent(id: string, patch: Partial<Pick<Student, 'name' | 'grade' | 'active'>>): Promise<void>
  /** 生徒を完全に削除（運営のみ）。過去のシフトの表示（名前・学年）は残る */
  deleteStudent(id: string): Promise<void>
  /** 生徒の固定授業（全員分） */
  /** その生徒の固定授業をまとめて置き換える */
  /** その週に固定授業の生徒と科目を入れる（講師・席は未定）。入れた数を返す */
  /** 在籍中の全員の学年を1つ上げる。高3 は卒業（在籍から外す） */
  promoteStudents(): Promise<{ promoted: number; graduated: number }>

  getAvailability(from: ISODate, to: ISODate): Promise<Availability[]>
  getSubmissions(from: ISODate, to: ISODate): Promise<Submission[]>
  submitAvailability(auth: TeacherAuth, weekStart: ISODate, slots: { date: ISODate; period: number }[]): Promise<void>

  getAssignments(from: ISODate, to: ISODate): Promise<Assignment[]>
  /** 毎日の自動処理の問題（なければ空）。運営のみ */
  cronStatus(): Promise<string[]>
  /** 毎日の自動バックアップの状況。運営のみ */
  backupInfo(): Promise<{ count: number; latest: string | null; oldest: string | null }>
  /** 今のデータをまるごと（パスワード・LINEの鍵・講師だけのグループは除く）。運営のみ */
  exportAll(): Promise<unknown>
  saveSlot(date: ISODate, period: number, items: SlotItem[]): Promise<void>

  listPublished(): Promise<PublishedWeek[]>
  setPublished(weekStart: ISODate, published: boolean): Promise<void>

  listFeedback(): Promise<Feedback[]>
  sendFeedback(category: FeedbackCategory, body: string): Promise<void>
  updateFeedback(id: string, patch: Partial<Pick<Feedback, 'status' | 'reply' | 'is_public'>>): Promise<void>
  deleteFeedback(id: string): Promise<void>

  /** 振替リスト（運営のみ） */
  listMakeups(): Promise<Makeup[]>
  addMakeups(items: NewMakeup[]): Promise<void>
  setMakeupDone(id: string, done: boolean): Promise<void>
  deleteMakeup(id: string): Promise<void>
  /** 振替先の日時を記録する（授業への追加は saveSlot で別に行う） */

  // ---- 講師のパスワード（ID なし。名前を選んでパスワードだけ） ----
  teacherHasPassword(teacherId: string): Promise<boolean>
  /** 初めてのパスワードを決める。この端末用の token を返す */
  /** 運営が配った最初のパスワードが合っているか */
  teacherCheckInitial(teacherId: string, initial: string): Promise<boolean>
  teacherSetPassword(teacherId: string, password: string, initial: string): Promise<string>
  /** パスワードを確かめる。この端末用の token を返す */
  teacherLogin(teacherId: string, password: string): Promise<string>
  /** token がまだ使えるか（使えれば講師の id） */
  teacherCheck(token: string): Promise<string | null>
  teacherLogout(token: string): Promise<void>
  /** 運営：パスワードをリセット（その講師の全端末がログアウト） */
  resetTeacherPassword(teacherId: string): Promise<void>
  /** 運営：パスワードを決めている講師の id */
  teachersWithPassword(): Promise<string[]>

  // ---- 急募（代理講師の募集） ----
  /** 運営：その授業の講師を外して募集を出す */
  recruitCreate(date: ISODate, period: number, studentIds: string[], note: string): Promise<void>
  recruitAdminList(): Promise<Recruit[]>
  /** 運営：手を挙げた講師から1人選ぶ（授業に入り、募集は閉じる） */
  recruitChoose(id: string, teacherId: string): Promise<void>
  recruitCancel(id: string): Promise<void>
  /** 講師：募集中のもの＋自分が手を挙げて閉じたもの */
  recruitList(auth: TeacherAuth): Promise<Recruit[]>
  recruitApply(auth: TeacherAuth, id: string, ok: boolean): Promise<void>
  /** 講師：自分の授業の代わりを募集する（自分は外れる） */
  recruitRequest(auth: TeacherAuth, assignmentId: string, note: string): Promise<void>
  /** 講師：自分が出した募集を取り下げる（授業は自分に戻る） */
  recruitWithdraw(auth: TeacherAuth, id: string): Promise<void>

  // ---- 講師の固定（いつも入れる曜日・時限） ----
  myFixed(auth: TeacherAuth): Promise<TeacherFixed[]>
  /** 置き換える。変わったら運営のチャットに自動で連絡が届く */
  setMyFixed(auth: TeacherAuth, slots: { dow: number; period: number }[]): Promise<void>
  /** 運営：全員分 */
  listTeacherFixed(): Promise<TeacherFixedRow[]>
  /** 運営：採用する／やめる。採用すると先の週に自動で入る（入れた数を返す） */
  adoptTeacherFixed(teacherId: string, dow: number, period: number, adopt: boolean): Promise<number>
  /** 運営：採用された枠を先の週に入れる（入れた数を返す） */
  applyTeacherFixed(): Promise<number>

  // ---- 授業の固定・お休み ----
  /** 運営：その時限を保存し、items のうち fixed_id を付けた授業を毎週固定する（先の週に入れた数を返す） */
  fixLesson(date: ISODate, period: number, items: SlotItem[], fixedId: string): Promise<number>
  /** 運営：固定をやめる。after より後に入っている同じ固定の授業も消す（消した数を返す） */
  unfixLesson(fixedId: string, after: ISODate): Promise<number>
  /** 運営：今日以降のお休み */
  listAbsences(): Promise<FixedAbsence[]>
  /** 運営：確認済みにする（省略ですべて） */
  seeAbsences(one?: { teacher_id: string; slot_date: ISODate; period: number }): Promise<void>

  // ---- 勤怠 ----
  myAttendance(auth: TeacherAuth, from: ISODate, to: ISODate): Promise<AttendanceData>
  /** koma が null なら記録を消す */
  /** koma が null ならその日を未記録に戻す。jimu は事務作業の分数 */
  setAttendance(auth: TeacherAuth, date: ISODate, koma: number | null, jimu?: number): Promise<void>
  attendanceAdmin(from: ISODate, to: ISODate): Promise<AttendanceData>
  /** 運営だけが見る時給（1コマあたり・円）。その月に使う値を講師IDごとに返す */
  payRates(month: ISODate): Promise<Record<string, number>>
  /** month から先の時給を決める（null で未設定） */
  setPayRate(teacherId: string, month: ISODate, yen: number | null): Promise<void>

  // ---- 今日のコマ数だけの専用リンク（パスワードなし。key はリンクに入っている合言葉） ----
  komaOpen(key: string): Promise<{ today: ISODate; teachers: KomaTeacher[] }>
  /** date は画面に出ている今日。koma が null なら今日の記録を取り消す（事務の時間は残る） */
  komaRecord(key: string, teacherId: string, date: ISODate, koma: number | null): Promise<void>
  /** 運営：リンクの合言葉（なければ作る）。reset で作り直す */
  komaKey(reset?: boolean): Promise<string>

  // ---- 教えられる科目 ----
  mySkills(auth: TeacherAuth): Promise<SkillSheet>
  /** 保存した時刻を返す */
  setMySkills(auth: TeacherAuth, skills: Record<string, SkillLevel>): Promise<string>
  /** 運営：全講師分 */
  allSkills(): Promise<(SkillSheet & { teacher_id: string })[]>

  // ---- LINE通知 ----
  lineStatus(auth: TeacherAuth): Promise<LineStatus>
  /** 公式アカウントに送る6桁の番号（30分有効） */
  lineCode(auth: TeacherAuth): Promise<string>
  lineUnlink(auth: TeacherAuth): Promise<void>
  /** 運営：当日の急募のLINE通知 */
  adminLineStatus(): Promise<AdminLineStatus>
  adminLineCode(): Promise<string>
  adminLineUnlink(id: string): Promise<void>

  // ---- チャット ----
  chatList(auth: TeacherAuth, markRead: boolean): Promise<ChatMessage[]>
  chatUnread(auth: TeacherAuth): Promise<number>
  chatSend(auth: TeacherAuth, body: string): Promise<void>
  chatUnsend(auth: TeacherAuth, id: string): Promise<void>
  /** 講師だけのグループ（運営は読めない）。送信から1か月で消える */
  groupList(auth: TeacherAuth, markRead: boolean): Promise<ChatMessage[]>
  groupUnread(auth: TeacherAuth): Promise<number>
  groupSend(auth: TeacherAuth, body: string): Promise<void>
  groupUnsend(auth: TeacherAuth, id: string): Promise<void>
  /** 運営：講師ごとの最新メッセージと未読数 */
  chatThreads(): Promise<ChatThread[]>
  chatAdminList(teacherId: string, markRead: boolean): Promise<ChatMessage[]>
  chatAdminSend(teacherId: string, body: string): Promise<void>
  chatAdminUnsend(id: string): Promise<void>
}
