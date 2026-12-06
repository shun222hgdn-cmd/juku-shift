import { forwardRef } from 'react'
import type { Assignment, Teacher } from '../api/types'
import { DAY_LABELS, PERIODS, formatMD, weekDates, weekLabel, type ISODate } from '../lib/dates'
import { SCHOOL_NAME } from '../api'
import { teacherName } from '../lib/teacherName'

interface Props {
  weekStart: ISODate
  assignments: Assignment[]
  teachers: Teacher[]
  highlightTeacherId?: string | null
  subtitle?: string
}

/** 公開用のシフト表（画面表示と PDF 出力で同じものを使う） */
export const ScheduleTable = forwardRef<HTMLDivElement, Props>(function ScheduleTable(
  { weekStart, assignments, teachers, highlightTeacherId, subtitle },
  ref,
) {
  const names = new Map(teachers.map((t) => [t.id, t.name]))
  const order = new Map(teachers.map((t, i) => [t.id, i]))
  const days = weekDates(weekStart)
  const cell = (date: string, period: number) =>
    assignments
      .filter((a) => a.slot_date === date && a.period === period)
      .sort((a, b) => (order.get(a.teacher_id ?? '') ?? 999) - (order.get(b.teacher_id ?? '') ?? 999))

  return (
    <div className="print-area" ref={ref}>
      <div className="sched-title">
        <h3>{SCHOOL_NAME}　シフト表　{weekLabel(weekStart)}</h3>
        <span className="muted small">{subtitle}</span>
      </div>
      <table className="sched">
        <thead>
          <tr>
            <th className="ph">時限</th>
            {days.map((d, i) => (
              <th key={d}>{formatMD(d).replace(`(${DAY_LABELS[i]})`, '')}（{DAY_LABELS[i]}）</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {PERIODS.map((p) => (
            <tr key={p.no}>
              <th className="ph">
                {p.no}限<span className="t">{p.start}〜{p.end}</span>
              </th>
              {days.map((d) => (
                <td key={d}>
                  {cell(d, p.no).map((a) => (
                    <span key={a.id} className={`entry${a.teacher_id === highlightTeacherId ? ' me' : ''}`}>
                      <b>{teacherName(a, names) ?? '講師未定'}</b>
                      {a.students && <span className="st">：{a.students}</span>}
                      {a.note && <span className="st">（{a.note}）</span>}
                    </span>
                  ))}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
})
