import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type {
  AdminLineStatus,
  Api,
  AttendanceData,
  KomaTeacher,
  FixedAbsence,
  LineStatus,
  SkillSheet,
  TeacherAuth,
  ChatMessage,
  ChatThread,
  Recruit,
  Role,
  TeacherFixed,
  TeacherFixedRow,
} from './types'
import type { Settings } from '../lib/dates'

/** ID でログインする運営アカウントのメールのドメイン（実在しない .invalid） */
const ID_DOMAIN = 'juku-shift.invalid'

function fail(error: { message: string; code?: string } | null): void {
  if (!error) return
  if (error.code === '42501') throw new Error('権限がありません。ログインし直してください。')
  throw new Error(error.message)
}

function needToken(auth: TeacherAuth): string {
  if (!auth.token) throw new Error('もう一度パスワードを入れてください')
  return auth.token
}

export function createSupabaseApi(url: string, key: string): Api {
  const sb: SupabaseClient = createClient(url, key, {
    auth: { persistSession: true, autoRefreshToken: true, storageKey: 'juku-shift-auth' },
  })

  // ログインしていなければ講師。ログインしていても運営権限が無ければ、ログインを捨てて講師に戻す
  async function role(): Promise<Role> {
    const { data: s } = await sb.auth.getSession()
    if (!s.session) return 'teacher'
    const { data, error } = await sb.rpc('app_role')
    if (!error && data === 'admin') return 'admin'
    await sb.auth.signOut()
    return 'teacher'
  }

  return {
    demo: false,
    getRole: role,

    async signInAdmin(email, password) {
      // 「eisai.minami」のような @ のない ID は、実在しないドメインのメールアドレスとして登録してある
      const id = email.trim().toLowerCase()
      const { error } = await sb.auth.signInWithPassword({ email: id.includes('@') ? id : `${id}@${ID_DOMAIN}`, password })
      if (error) throw new Error('IDかパスワードが違います')
      if ((await role()) !== 'admin') throw new Error('このアカウントには運営の権限がありません')
    },

    async signOut() {
      await sb.auth.signOut()
    },

    async getSettings() {
      const { data, error } = await sb.from('app_settings').select('deadline_days, max_days_ahead, notice, closed_days').eq('id', 1).single()
      fail(error)
      return { ...data, closed_days: data?.closed_days ?? [] } as Settings
    },

    async updateSettings(s) {
      const { error } = await sb
        .from('app_settings')
        .update({ ...s, updated_at: new Date().toISOString() })
        .eq('id', 1)
      fail(error)
    },

    async listTeachers() {
      const { data, error } = await sb.from('teachers').select('id, name, active, sort_order').order('sort_order').order('name')
      fail(error)
      return data ?? []
    },

    async addTeacher(name) {
      const { error } = await sb.from('teachers').insert({ name: name.trim() })
      if (error?.code === '23505') throw new Error('同じ名前の講師がすでにいます')
      fail(error)
    },

    async deleteTeacher(id) {
      const { error } = await sb.from('teachers').delete().eq('id', id)
      fail(error)
    },

    async countTeacherAssignments(id) {
      const { count, error } = await sb.from('assignments').select('id', { count: 'exact', head: true }).eq('teacher_id', id)
      fail(error)
      return count ?? 0
    },

    async updateTeacher(id, patch) {
      const { error } = await sb.from('teachers').update(patch).eq('id', id)
      if (error?.code === '23505') throw new Error('同じ名前の講師がすでにいます')
      fail(error)
    },

    async getAvailability(from, to) {
      const { data, error } = await sb.from('availability').select('teacher_id, slot_date, period').gte('slot_date', from).lte('slot_date', to)
      fail(error)
      return data ?? []
    },

    async getSubmissions(from, to) {
      const { data, error } = await sb.from('submissions').select('teacher_id, week_start, submitted_at').gte('week_start', from).lte('week_start', to)
      fail(error)
      return data ?? []
    },

    async listStudents() {
      const { data, error } = await sb.from('students').select('id, name, grade, active')
      fail(error)
      return [...(data ?? [])].sort((a, b) => a.grade - b.grade || a.name.localeCompare(b.name, 'ja'))
    },

    async addStudents(names, grade) {
      const rows = names
        .map((n) => n.trim())
        .filter(Boolean)
        .map((name) => ({ name, grade }))
      if (rows.length === 0) return
      const { error } = await sb.from('students').insert(rows)
      fail(error)
    },

    async updateStudent(id, patch) {
      const p = patch.name !== undefined ? { ...patch, name: patch.name.trim() } : patch
      const { error } = await sb.from('students').update(p).eq('id', id)
      fail(error)
    },

    async deleteStudent(id) {
      const { error } = await sb.from('students').delete().eq('id', id)
      fail(error)
    },

    async promoteStudents() {
      const { data, error } = await sb.rpc('promote_students')
      fail(error)
      return data as { promoted: number; graduated: number }
    },

    async submitAvailability(auth, weekStart, slots) {
      const { error } = await sb.rpc('submit_availability', {
        p_token: auth.token,
        p_teacher_id: auth.teacherId,
        p_week_start: weekStart,
        p_slots: slots,
      })
      fail(error)
    },

    async backupInfo() {
      const { data, error } = await sb.rpc('admin_backup_info')
      fail(error)
      return data as { count: number; latest: string | null; oldest: string | null }
    },

    async exportAll() {
      const { data, error } = await sb.rpc('admin_export')
      fail(error)
      return data
    },

    async cronStatus() {
      const { data, error } = await sb.rpc('admin_cron_status')
      fail(error)
      return (data as string[] | null) ?? []
    },

    async getAssignments(from, to) {
      const { data, error } = await sb
        .from('assignments')
        .select('id, slot_date, period, teacher_id, teacher_name, guests, seat, student_ids, subjects, students, note, updated_at, fixed_id, koshu')
        .gte('slot_date', from)
        .lte('slot_date', to)
      fail(error)
      return data ?? []
    },

    async saveSlot(date, period, items) {
      const { error } = await sb.rpc('save_slot', { p_date: date, p_period: period, p_items: items })
      fail(error)
    },

    async listPublished() {
      const { data, error } = await sb.from('published_weeks').select('week_start, published_at').order('week_start', { ascending: false })
      fail(error)
      return data ?? []
    },

    async setPublished(weekStart, published) {
      const { error } = published
        ? await sb.from('published_weeks').upsert({ week_start: weekStart, published_at: new Date().toISOString() })
        : await sb.from('published_weeks').delete().eq('week_start', weekStart)
      fail(error)
    },

    async listFeedback() {
      const { data, error } = await sb
        .from('feedback')
        .select('id, category, body, created_on, status, reply, is_public, done_at')
        .order('created_on', { ascending: false })
      fail(error)
      return data ?? []
    },

    async sendFeedback(category, body) {
      // 誰が送ったかは一切送らない（講師は全員共通アカウントなので DB 側でも区別できない）
      const { error } = await sb.from('feedback').insert({ category, body: body.trim() })
      fail(error)
    },

    async updateFeedback(id, patch) {
      const { error } = await sb.from('feedback').update(patch).eq('id', id)
      fail(error)
    },

    async deleteFeedback(id) {
      const { error } = await sb.from('feedback').delete().eq('id', id)
      fail(error)
    },

    async listMakeups() {
      const { data, error } = await sb
        .from('makeups')
        .select('id, slot_date, period, teacher_name, student_id, student_name, grade, subject, done, done_at, created_at')
        .order('slot_date')
        .order('period')
      fail(error)
      return data ?? []
    },

    async addMakeups(items) {
      if (items.length === 0) return
      const { error } = await sb.from('makeups').insert(items)
      fail(error)
    },

    async setMakeupDone(id, done) {
      const { error } = await sb
        .from('makeups')
        .update({ done, done_at: done ? new Date().toISOString() : null })
        .eq('id', id)
      fail(error)
    },

    async deleteMakeup(id) {
      const { error } = await sb.from('makeups').delete().eq('id', id)
      fail(error)
    },

    // ---- 講師のパスワード ----
    async teacherHasPassword(teacherId) {
      const { data, error } = await sb.rpc('teacher_has_password', { p_teacher: teacherId })
      fail(error)
      return !!data
    },

    async teacherCheckInitial(teacherId, initial) {
      const { data, error } = await sb.rpc('teacher_check_initial', { p_teacher: teacherId, p_initial: initial })
      fail(error)
      return !!data
    },
    async teacherSetPassword(teacherId, password, initial) {
      const { data, error } = await sb.rpc('teacher_set_password', { p_teacher: teacherId, p_password: password, p_initial: initial })
      fail(error)
      const r = data as { token?: string; error?: string }
      if (!r?.token) throw new Error(r?.error ?? '最初のパスワードが違います')
      return r.token
    },

    async teacherLogin(teacherId, password) {
      const { data, error } = await sb.rpc('teacher_login', { p_teacher: teacherId, p_password: password })
      fail(error)
      const r = data as { token?: string; error?: string }
      if (!r?.token) throw new Error(r?.error ?? 'パスワードが違います')
      return r.token
    },

    async teacherCheck(token) {
      const { data, error } = await sb.rpc('teacher_check', { p_token: token })
      fail(error)
      return (data as string | null) ?? null
    },

    async teacherLogout(token) {
      await sb.rpc('teacher_logout', { p_token: token })
    },

    async resetTeacherPassword(teacherId) {
      const { error } = await sb.rpc('admin_reset_teacher_password', { p_teacher: teacherId })
      fail(error)
    },

    async teachersWithPassword() {
      const { data, error } = await sb.rpc('admin_teachers_with_password')
      fail(error)
      return ((data ?? []) as (string | { admin_teachers_with_password: string })[]).map((x) => (typeof x === 'string' ? x : x.admin_teachers_with_password))
    },

    // ---- チャット（すべて RPC。講師はパスワードでもらった token で本人確認） ----

    async chatList(auth, markRead) {
      const { data, error } = await sb.rpc('chat_list', { p_token: needToken(auth), p_mark_read: markRead })
      fail(error)
      return (data ?? []) as ChatMessage[]
    },

    async recruitCreate(date, period, studentIds, note) {
      const { error } = await sb.rpc('recruit_create', { p_date: date, p_period: period, p_student_ids: studentIds, p_note: note })
      fail(error)
    },
    async recruitAdminList() {
      const { data, error } = await sb.rpc('recruit_admin_list')
      fail(error)
      return (data ?? []) as Recruit[]
    },
    async recruitChoose(id, teacherId) {
      const { error } = await sb.rpc('recruit_choose', { p_id: id, p_teacher: teacherId })
      fail(error)
    },
    async recruitCancel(id) {
      const { error } = await sb.rpc('recruit_cancel', { p_id: id })
      fail(error)
    },
    async recruitList(auth) {
      if (!auth.token) return []
      const { data, error } = await sb.rpc('recruit_list', { p_token: auth.token })
      fail(error)
      return (data ?? []) as Recruit[]
    },
    async recruitApply(auth, id, ok) {
      const { error } = await sb.rpc('recruit_apply', { p_token: needToken(auth), p_id: id, p_ok: ok })
      fail(error)
    },
    async recruitRequest(auth, assignmentId, note) {
      const { error } = await sb.rpc('recruit_request', { p_token: needToken(auth), p_assignment: assignmentId, p_note: note })
      fail(error)
    },
    async recruitWithdraw(auth, id) {
      const { error } = await sb.rpc('recruit_withdraw', { p_token: needToken(auth), p_id: id })
      fail(error)
    },

    async myFixed(auth) {
      if (!auth.token) return []
      const { data, error } = await sb.rpc('teacher_fixed_mine', { p_token: auth.token })
      fail(error)
      return (data ?? []) as TeacherFixed[]
    },
    async setMyFixed(auth, slots) {
      const { error } = await sb.rpc('teacher_fixed_set', { p_token: needToken(auth), p_slots: slots })
      fail(error)
    },
    async listTeacherFixed() {
      const { data, error } = await sb.rpc('teacher_fixed_all')
      fail(error)
      return (data ?? []) as TeacherFixedRow[]
    },
    async adoptTeacherFixed(teacherId, dow, period, adopt) {
      const { data, error } = await sb.rpc('teacher_fixed_adopt', { p_teacher: teacherId, p_dow: dow, p_period: period, p_adopt: adopt })
      fail(error)
      return (data as number) ?? 0
    },
    async applyTeacherFixed() {
      const { data, error } = await sb.rpc('apply_teacher_fixed')
      fail(error)
      return (data as number) ?? 0
    },
    async myAttendance(auth, from, to) {
      if (!auth.token) return { records: [], shifts: [] }
      const { data, error } = await sb.rpc('attendance_mine', { p_token: auth.token, p_from: from, p_to: to })
      fail(error)
      return data as AttendanceData
    },
    async setAttendance(auth, date, koma, jimu = 0) {
      const { error } = await sb.rpc('attendance_set', { p_token: needToken(auth), p_date: date, p_koma: koma, p_jimu: jimu })
      fail(error)
    },
    async mySkills(auth) {
      if (!auth.token) return { skills: {}, updated_at: null }
      const { data, error } = await sb.rpc('skills_mine', { p_token: auth.token })
      fail(error)
      return data as SkillSheet
    },
    async setMySkills(auth, skills) {
      const { data, error } = await sb.rpc('skills_set', { p_token: needToken(auth), p_skills: skills })
      fail(error)
      return data as string
    },
    async allSkills() {
      const { data, error } = await sb.rpc('skills_all')
      fail(error)
      return (data ?? []) as (SkillSheet & { teacher_id: string })[]
    },
    async lineStatus(auth) {
      if (!auth.token) return { linked: false, code: null }
      const { data, error } = await sb.rpc('line_status', { p_token: auth.token })
      fail(error)
      return data as LineStatus
    },
    async lineCode(auth) {
      const { data, error } = await sb.rpc('line_code', { p_token: needToken(auth) })
      fail(error)
      return data as string
    },
    async lineUnlink(auth) {
      const { error } = await sb.rpc('line_unlink', { p_token: needToken(auth) })
      fail(error)
    },
    async adminLineStatus() {
      const { data, error } = await sb.rpc('line_admin_status')
      fail(error)
      return data as AdminLineStatus
    },
    async adminLineCode() {
      const { data, error } = await sb.rpc('line_admin_code')
      fail(error)
      return data as string
    },
    async adminLineUnlink(id) {
      const { error } = await sb.rpc('line_admin_unlink', { p_id: id })
      fail(error)
    },
    async fixLesson(date, period, items, fixedId) {
      const { data, error } = await sb.rpc('lesson_fix', { p_date: date, p_period: period, p_items: items, p_fixed_id: fixedId })
      fail(error)
      return (data as number) ?? 0
    },
    async unfixLesson(fixedId, after) {
      const { data, error } = await sb.rpc('lesson_unfix', { p_fixed_id: fixedId, p_after: after })
      fail(error)
      return (data as number) ?? 0
    },
    async listAbsences() {
      const { data, error } = await sb.rpc('fixed_absences_admin')
      fail(error)
      return (data ?? []) as FixedAbsence[]
    },
    async seeAbsences(one) {
      const { error } = await sb.rpc('fixed_absences_seen', one ? { p_teacher: one.teacher_id, p_date: one.slot_date, p_period: one.period } : {})
      fail(error)
    },
    async attendanceAdmin(from, to) {
      const { data, error } = await sb.rpc('attendance_admin', { p_from: from, p_to: to })
      fail(error)
      return data as AttendanceData
    },
    async payRates(month) {
      const { data, error } = await sb.rpc('admin_pay_rates', { p_month: month })
      fail(error)
      return data as Record<string, number>
    },
    async setPayRate(teacherId, month, yen) {
      const { error } = await sb.rpc('admin_set_pay_rate', { p_teacher: teacherId, p_month: month, p_yen: yen })
      fail(error)
    },
    async komaOpen(key) {
      const { data, error } = await sb.rpc('koma_open', { p_key: key })
      fail(error)
      return data as { today: string; teachers: KomaTeacher[] }
    },
    async komaRecord(key, teacherId, date, koma) {
      const { error } = await sb.rpc('koma_record', { p_key: key, p_teacher: teacherId, p_date: date, p_koma: koma })
      fail(error)
    },
    async komaKey(reset = false) {
      const { data, error } = await sb.rpc('admin_koma_key', { p_reset: reset })
      fail(error)
      return data as string
    },

    async chatUnread(auth) {
      if (!auth.token) return 0
      const { data, error } = await sb.rpc('chat_unread', { p_token: auth.token })
      fail(error)
      return (data as number) ?? 0
    },

    async chatSend(auth, body) {
      const { error } = await sb.rpc('chat_send', { p_token: needToken(auth), p_body: body })
      fail(error)
    },

    async chatUnsend(auth, id) {
      const { error } = await sb.rpc('chat_unsend', { p_token: needToken(auth), p_id: id })
      fail(error)
    },

    async groupList(auth, markRead) {
      const { data, error } = await sb.rpc('group_list', { p_token: needToken(auth), p_mark_read: markRead })
      fail(error)
      return ((data ?? []) as { id: string; teacher_id: string; sender: string; body: string; created_at: string; unsent: boolean }[]).map((m) => ({
        ...m,
        from_admin: false,
        read_at: null,
      }))
    },
    async groupUnread(auth) {
      if (!auth.token) return 0
      const { data, error } = await sb.rpc('group_unread', { p_token: auth.token })
      fail(error)
      return (data as number) ?? 0
    },
    async groupSend(auth, body) {
      const { error } = await sb.rpc('group_send', { p_token: needToken(auth), p_body: body })
      fail(error)
    },
    async groupUnsend(auth, id) {
      const { error } = await sb.rpc('group_unsend', { p_token: needToken(auth), p_id: id })
      fail(error)
    },

    async chatThreads() {
      const { data, error } = await sb.rpc('chat_admin_threads')
      fail(error)
      return (data ?? []) as ChatThread[]
    },

    async chatAdminList(teacherId, markRead) {
      const { data, error } = await sb.rpc('chat_admin_list', { p_teacher: teacherId, p_mark_read: markRead })
      fail(error)
      return (data ?? []) as ChatMessage[]
    },

    async chatAdminSend(teacherId, body) {
      const { error } = await sb.rpc('chat_admin_send', { p_teacher: teacherId, p_body: body })
      fail(error)
    },

    async chatAdminUnsend(id) {
      const { error } = await sb.rpc('chat_admin_unsend', { p_id: id })
      fail(error)
    },
  }
}
