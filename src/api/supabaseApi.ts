import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { Api, Role } from './types'
import type { Settings } from '../lib/dates'

function fail(error: { message: string; code?: string } | null): void {
  if (!error) return
  if (error.code === '42501') throw new Error('権限がありません。ログインし直してください。')
  throw new Error(error.message)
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
      const { error } = await sb.auth.signInWithPassword({ email: email.trim(), password })
      if (error) throw new Error('メールアドレスかパスワードが違います')
      if ((await role()) !== 'admin') throw new Error('このアカウントには運営の権限がありません')
    },

    async signOut() {
      await sb.auth.signOut()
    },

    async getSettings() {
      const { data, error } = await sb
        .from('app_settings')
        .select('deadline_days, max_days_ahead, notice')
        .eq('id', 1)
        .single()
      fail(error)
      return data as Settings
    },

    async updateSettings(s) {
      const { error } = await sb
        .from('app_settings')
        .update({ ...s, updated_at: new Date().toISOString() })
        .eq('id', 1)
      fail(error)
    },

    async listTeachers() {
      const { data, error } = await sb
        .from('teachers')
        .select('id, name, active, sort_order')
        .order('sort_order')
        .order('name')
      fail(error)
      return data ?? []
    },

    async addTeacher(name) {
      const { error } = await sb.from('teachers').insert({ name: name.trim() })
      if (error?.code === '23505') throw new Error('同じ名前の講師がすでにいます')
      fail(error)
    },

    async updateTeacher(id, patch) {
      const { error } = await sb.from('teachers').update(patch).eq('id', id)
      if (error?.code === '23505') throw new Error('同じ名前の講師がすでにいます')
      fail(error)
    },

    async getAvailability(from, to) {
      const { data, error } = await sb
        .from('availability')
        .select('teacher_id, slot_date, period')
        .gte('slot_date', from)
        .lte('slot_date', to)
      fail(error)
      return data ?? []
    },

    async getSubmissions(from, to) {
      const { data, error } = await sb
        .from('submissions')
        .select('teacher_id, week_start, note, submitted_at')
        .gte('week_start', from)
        .lte('week_start', to)
      fail(error)
      return data ?? []
    },

    async listStudents() {
      const { data, error } = await sb.from('students').select('id, name, grade, active')
      fail(error)
      return [...(data ?? [])].sort((a, b) => a.grade - b.grade || a.name.localeCompare(b.name, 'ja'))
    },

    async addStudents(names, grade) {
      const rows = names.map((n) => n.trim()).filter(Boolean).map((name) => ({ name, grade }))
      if (rows.length === 0) return
      const { error } = await sb.from('students').insert(rows)
      fail(error)
    },

    async updateStudent(id, patch) {
      const p = patch.name !== undefined ? { ...patch, name: patch.name.trim() } : patch
      const { error } = await sb.from('students').update(p).eq('id', id)
      fail(error)
    },

    async promoteStudents() {
      const { data, error } = await sb.rpc('promote_students')
      fail(error)
      return data as { promoted: number; graduated: number }
    },

    async submitAvailability(teacherId, weekStart, slots, note) {
      const { error } = await sb.rpc('submit_availability', {
        p_teacher_id: teacherId,
        p_week_start: weekStart,
        p_slots: slots,
        p_note: note,
      })
      fail(error)
    },

    async getAssignments(from, to) {
      const { data, error } = await sb
        .from('assignments')
        .select('id, slot_date, period, teacher_id, seat, student_ids, subjects, students, note, updated_at')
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
      const { data, error } = await sb
        .from('published_weeks')
        .select('week_start, published_at')
        .order('week_start', { ascending: false })
      fail(error)
      return data ?? []
    },

    async setPublished(weekStart, published) {
      const { error } = published
        ? await sb
            .from('published_weeks')
            .upsert({ week_start: weekStart, published_at: new Date().toISOString() })
        : await sb.from('published_weeks').delete().eq('week_start', weekStart)
      fail(error)
    },

    async listFeedback() {
      const { data, error } = await sb
        .from('feedback')
        .select('id, category, body, created_on, status, reply, is_public')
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
  }
}
