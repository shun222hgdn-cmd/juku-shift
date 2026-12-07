/** 講師が教えられる科目（教室のスプレッドシートと同じ並び・表記） */
export type SkillLevel = 'o' | 't' | 'x'

export interface SkillItem {
  key: string
  label: string
}
export interface SkillGroup {
  id: string
  label: string
  items: SkillItem[]
}

const five = (id: string) =>
  ['英語', '数学', '国語', '理科', '社会'].map((label, i) => ({ key: `${id}-${['en', 'ma', 'ja', 'sc', 'so'][i]}`, label }))

export const SKILL_GROUPS: SkillGroup[] = [
  { id: 'es', label: '小学生', items: five('es') },
  { id: 'ex', label: '中学受験生', items: five('ex') },
  { id: 'jh', label: '中学生', items: five('jh') },
  {
    id: 'hs',
    label: '高校',
    items: [
      ['en1', '高1 英語'],
      ['en2', '高2 英語'],
      ['en3', '高3 英語'],
      ['ma1', '高1 数学'],
      ['ma2', '高2 数学'],
      ['ma3', '高3 数学'],
      ['gen', '現文'],
      ['kob', '古典'],
      ['kan', '漢文'],
      ['ess', '小論文'],
      ['che', '化学'],
      ['phy', '物理'],
      ['bio', '生物'],
      ['ear', '地学'],
      ['sci', '理総'],
      ['jhi', '日本史'],
      ['geo', '地理'],
      ['whi', '世界史'],
      ['pol', '政経'],
      ['eth', '倫理'],
      ['soc', '現社'],
    ].map(([k, label]) => ({ key: `hs-${k}`, label })),
  },
]

export const SKILL_KEYS = SKILL_GROUPS.flatMap((g) => g.items.map((i) => i.key))

export const LEVEL_MARK: Record<SkillLevel, string> = { o: '○', t: '△', x: '×' }
export const LEVELS: SkillLevel[] = ['o', 't', 'x']
