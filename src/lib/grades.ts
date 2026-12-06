// 学年は 1〜12 の数字で持つ（1〜6＝小1〜小6、7〜9＝中1〜中3、10〜12＝高1〜高3）

export const MIN_GRADE = 1
export const MAX_GRADE = 12

export const LEVELS = [
  { id: 'elem', short: '小', label: '小学生', grades: [1, 2, 3, 4, 5, 6] },
  { id: 'jh', short: '中', label: '中学生', grades: [7, 8, 9] },
  { id: 'hs', short: '高', label: '高校生', grades: [10, 11, 12] },
] as const

export type LevelId = (typeof LEVELS)[number]['id']

export function levelOf(grade: number) {
  return LEVELS.find((l) => (l.grades as readonly number[]).includes(grade)) ?? LEVELS[0]
}

/** 8 → '中2' */
export function gradeLabel(grade: number): string {
  const l = levelOf(grade)
  return `${l.short}${grade - l.grades[0] + 1}`
}

interface NamedStudent {
  name: string
  grade: number
}

/** 学年の低い順 → 名前順 */
export function compareStudents(a: NamedStudent, b: NamedStudent): number {
  return a.grade - b.grade || a.name.localeCompare(b.name, 'ja')
}

/** シフト表に載せる文字列。DB の save_slot と同じ形：「山田(中2)・佐藤(高1)」 */
/** 「山田(中2/数学)・佐藤(高1)」。科目は任意（subjects は 生徒id → 科目） */
export function formatStudents(list: (NamedStudent & { id?: string })[], subjects: Record<string, string> = {}): string {
  return [...list]
    .sort(compareStudents)
    .map((s) => {
      const subj = s.id ? subjects[s.id]?.trim() : ''
      return `${s.name}(${gradeLabel(s.grade)}${subj ? `/${subj}` : ''})`
    })
    .join('・')
}

/** 科目の候補（この順でプルダウンに並ぶ） */
export const SUBJECTS_ELEM = ['算', '理', '国', '社'] as const
export const SUBJECTS_JH = ['英', '数', '理', '国', '社'] as const
export const SUBJECTS_HS = ['英', '数', '物', '化', '国', '日本史', '世界史'] as const
export function subjectsFor(grade: number): readonly string[] {
  return grade <= 6 ? SUBJECTS_ELEM : grade <= 9 ? SUBJECTS_JH : SUBJECTS_HS
}

/** 科目の文字数の上限（座席表の欄に収まる長さ） */
export const SUBJECT_MAX = 4

/** 進級したときの学年。高3 は卒業（null） */
export function nextGrade(grade: number): number | null {
  return grade >= MAX_GRADE ? null : grade + 1
}
