// 日付はすべて「日本時間のカレンダー日付」を 'YYYY-MM-DD' 文字列で扱う。
// Date オブジェクトのタイムゾーン差でズレないよう、計算は UTC 正午で行う。

export type ISODate = string

export interface Period {
  no: number
  start: string
  end: string
}

export const PERIODS: Period[] = [
  { no: 1, start: '9:30', end: '10:55' },
  { no: 2, start: '11:00', end: '12:25' },
  { no: 3, start: '12:30', end: '13:55' },
  { no: 4, start: '14:00', end: '15:30' },
  { no: 5, start: '15:30', end: '16:55' },
  { no: 6, start: '17:00', end: '18:25' },
  { no: 7, start: '18:30', end: '19:55' },
  { no: 8, start: '20:00', end: '21:25' },
]

/** 月〜土（日曜は休み） */
export const DAY_LABELS = ['月', '火', '水', '木', '金', '土'] as const
const WEEKDAY_JA = ['日', '月', '火', '水', '木', '金', '土']

export interface Settings {
  /** 対象週の月曜の何日前の 0:00 に締め切るか */
  deadline_days: number
  /** 今日から何日先の週まで入力できるか（週の月曜で判定） */
  max_days_ahead: number
  /** 講師向けお知らせ */
  notice: string
  /** 校舎の休み（休校日）。この日は〇も授業も入れられない */
  closed_days: ISODate[]
}

export const DEFAULT_SETTINGS: Settings = { deadline_days: 14, max_days_ahead: 50, notice: '', closed_days: [] }

/** 休校日か */
export const isClosedDay = (d: ISODate, s: Settings) => (s.closed_days ?? []).includes(d)

function toUTC(d: ISODate): Date {
  const [y, m, day] = d.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, day, 12))
}

function fromUTC(dt: Date): ISODate {
  return dt.toISOString().slice(0, 10)
}

/** 日本時間での今日 */
export function todayJST(now: Date = new Date()): ISODate {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
}

export function addDays(d: ISODate, n: number): ISODate {
  const dt = toUTC(d)
  dt.setUTCDate(dt.getUTCDate() + n)
  return fromUTC(dt)
}

/** 0=日, 1=月, … 6=土 */
export function dayOfWeek(d: ISODate): number {
  return toUTC(d).getUTCDay()
}

/** その日を含む週の月曜（日曜は前の月曜の週に属する） */
export function weekStartOf(d: ISODate): ISODate {
  const dow = dayOfWeek(d)
  return addDays(d, dow === 0 ? -6 : 1 - dow)
}

/** 週の月〜土 6日分 */
export function weekDates(weekStart: ISODate): ISODate[] {
  return Array.from({ length: 6 }, (_, i) => addDays(weekStart, i))
}

export function diffDays(a: ISODate, b: ISODate): number {
  return Math.round((toUTC(a).getTime() - toUTC(b).getTime()) / 86400000)
}

/** 締切の瞬間（この時刻以降は講師が変更できない） */
export function deadlineOf(weekStart: ISODate, s: Settings): Date {
  return new Date(`${addDays(weekStart, -s.deadline_days)}T00:00:00+09:00`)
}

/** 画面表示用「◯/◯(◯) 23:59 まで」の日付（締切の前日） */
export function deadlineLabel(weekStart: ISODate, s: Settings): string {
  return `${formatMD(addDays(weekStart, -s.deadline_days - 1))} 23:59`
}

export function isWeekOpen(weekStart: ISODate, s: Settings, now: Date = new Date()): boolean {
  if (dayOfWeek(weekStart) !== 1) return false
  if (now.getTime() >= deadlineOf(weekStart, s).getTime()) return false
  return diffDays(weekStart, todayJST(now)) <= s.max_days_ahead
}

export interface InputWeek {
  weekStart: ISODate
  open: boolean
  deadline: Date
}

/** 講師が見る「提出対象の週」一覧（今週の次の週から、入力可能期間の最後まで） */
export function listInputWeeks(s: Settings, now: Date = new Date()): InputWeek[] {
  const today = todayJST(now)
  const result: InputWeek[] = []
  let ws = addDays(weekStartOf(today), 7)
  while (diffDays(ws, today) <= s.max_days_ahead) {
    result.push({ weekStart: ws, open: isWeekOpen(ws, s, now), deadline: deadlineOf(ws, s) })
    ws = addDays(ws, 7)
  }
  return result
}

export function formatMD(d: ISODate): string {
  const dt = toUTC(d)
  return `${dt.getUTCMonth() + 1}/${dt.getUTCDate()}(${WEEKDAY_JA[dt.getUTCDay()]})`
}

export function weekLabel(weekStart: ISODate): string {
  return `${formatMD(weekStart)}〜${formatMD(addDays(weekStart, 5))}`
}

/** 「12/21〜26」「12/28〜1/2」 */
export function shortWeekLabel(weekStart: ISODate): string {
  const a = toUTC(weekStart)
  const b = toUTC(addDays(weekStart, 5))
  const end = a.getUTCMonth() === b.getUTCMonth() ? `${b.getUTCDate()}` : `${b.getUTCMonth() + 1}/${b.getUTCDate()}`
  return `${a.getUTCMonth() + 1}/${a.getUTCDate()}〜${end}`
}

export function periodLabel(no: number): string {
  const p = PERIODS[no - 1]
  return p ? `${no}限 ${p.start}〜${p.end}` : `${no}限`
}

/** 締切までの残り（「あと3日」「あと5時間」） */
export function remainingLabel(deadline: Date, now: Date = new Date()): string {
  const ms = deadline.getTime() - now.getTime()
  if (ms <= 0) return '締切済み'
  const h = Math.floor(ms / 3600000)
  if (h >= 48) return `あと${Math.floor(h / 24)}日`
  if (h >= 1) return `あと${h}時間`
  return `あと${Math.max(1, Math.floor(ms / 60000))}分`
}

export function slotKey(date: ISODate, period: number): string {
  return `${date}#${period}`
}

/** 90 → 「1時間30分」 */
export function fmtMin(m: number): string {
  const h = Math.floor(m / 60)
  const r = m % 60
  return h ? `${h}時間${r ? `${r}分` : ''}` : `${r}分`
}

/** その月の1日 */
export const monthStart = (d: ISODate): ISODate => `${d.slice(0, 7)}-01`

/** 月の1日から、その月の末日 */
export function monthEnd(start: ISODate): ISODate {
  const [y, m] = start.split('-').map(Number)
  return `${start.slice(0, 7)}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`
}

/** 月の1日を n か月ずらす */
export function shiftMonth(start: ISODate, n: number): ISODate {
  const [y, m] = start.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 + n, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`
}

/** 日時（ISO文字列）を「12/3」の形に */
export const shortDate = (iso: string) => new Date(iso).toLocaleDateString('ja-JP', { month: 'numeric', day: 'numeric' })
