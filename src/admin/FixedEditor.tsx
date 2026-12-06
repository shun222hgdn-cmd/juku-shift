import { useState } from 'react'
import { api, type Student, type StudentFixed } from '../api'
import { Modal, errorMessage, useToast } from '../components/ui'
import { DAY_LABELS, PERIODS } from '../lib/dates'
import { SUBJECT_MAX, gradeLabel, subjectsFor } from '../lib/grades'

type Row = { key: number; dow: number; period: number; subject: string }
let seq = 0

/** 「月6 数学」のような短い表示 */
export function fixedLabel(f: Pick<StudentFixed, 'dow' | 'period' | 'subject'>) {
  return `${DAY_LABELS[f.dow - 1]}${f.period}${f.subject ? ` ${f.subject}` : ''}`
}

export const sortFixed = <T extends Pick<StudentFixed, 'dow' | 'period'>>(list: T[]) => [...list].sort((a, b) => a.dow - b.dow || a.period - b.period)

/** 生徒の固定授業（毎週 何曜 何限 に 何の科目）を編集する */
export function FixedEditor({ student, fixed, onClose, onSaved }: { student: Student; fixed: StudentFixed[]; onClose: () => void; onSaved: () => void }) {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const [rows, setRows] = useState<Row[]>(() => {
    const list = sortFixed(fixed).map((f) => ({ key: ++seq, dow: f.dow, period: f.period, subject: f.subject }))
    return list.length ? list : [{ key: ++seq, dow: 1, period: 6, subject: '' }]
  })
  const presets = subjectsFor(student.grade)
  const keyOf = (r: Row) => `${r.dow}:${r.period}`
  const dups = new Set(rows.map(keyOf).filter((k, i, a) => a.indexOf(k) !== i))

  const set = (key: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)))

  async function save() {
    if (dups.size) return
    setBusy(true)
    try {
      await api.setStudentFixed(
        student.id,
        rows.map((r) => ({ dow: r.dow, period: r.period, subject: r.subject.trim() })),
      )
      toast('保存しました')
      onSaved()
    } catch (e) {
      toast(errorMessage(e), true)
      setBusy(false)
    }
  }

  return (
    <Modal
      title={`${student.name}（${gradeLabel(student.grade)}）の固定授業`}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>キャンセル</button>
          <button className="btn primary" onClick={save} disabled={busy || dups.size > 0}>{busy ? '保存中…' : '保存'}</button>
        </>
      }
    >
      <datalist id="fixed-subj">{presets.map((s) => <option key={s} value={s} />)}</datalist>
      <div className="fixed-rows">
        {rows.map((r) => (
          <div key={r.key} className={`fixed-row${dups.has(keyOf(r)) ? ' dup' : ''}`}>
            <select value={r.dow} onChange={(e) => set(r.key, { dow: Number(e.target.value) })} aria-label="曜日">
              {DAY_LABELS.map((d, i) => (
                <option key={d} value={i + 1}>{d}曜</option>
              ))}
            </select>
            <select value={r.period} onChange={(e) => set(r.key, { period: Number(e.target.value) })} aria-label="時限">
              {PERIODS.map((p) => (
                <option key={p.no} value={p.no}>{p.no}限</option>
              ))}
            </select>
            <input type="text" list="fixed-subj" value={r.subject} maxLength={SUBJECT_MAX} placeholder="科目" onChange={(e) => set(r.key, { subject: e.target.value })} aria-label="科目" />
            <button type="button" className="x" onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))} aria-label="消す">×</button>
          </div>
        ))}
        <button type="button" className="add-lesson" onClick={() => setRows((rs) => [...rs, { key: ++seq, dow: rs.at(-1)?.dow ?? 1, period: rs.at(-1)?.period ?? 6, subject: '' }])}>
          ＋ 追加
        </button>
      </div>
      {dups.size > 0 && <p className="small" style={{ color: 'var(--red)', marginTop: 8 }}>同じ曜日・時限が2つあります</p>}
    </Modal>
  )
}
