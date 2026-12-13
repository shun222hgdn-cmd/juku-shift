import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Assignment, Teacher } from '../api/types'
import { canDownload, exportPagesPdf, renderPagesPreview } from '../lib/pdf'
import { DAY_LABELS, formatMD, weekDates, type ISODate } from '../lib/dates'
import { Modal, errorMessage, useDialog, useToast } from './ui'
import { SeatChartPage, dateFileLabel } from './SeatChart'

/**
 * 座席表PDFのボタン。押すと「どの日を出すか」を選ぶ。
 * 1日＝A4横1枚。1週間分なら月〜土の6ページ。
 */
export function PdfButton({
  weekStart,
  assignments: all,
  teachers,
  label = '座席表PDF',
}: {
  weekStart: ISODate
  assignments: Assignment[]
  teachers: Teacher[]
  label?: string
}) {
  // 生徒が決まっていない授業（講師だけ）は座席表に出さない
  const assignments = all.filter((a) => (a.student_ids ?? []).length > 0 || (a.guests ?? []).length > 0)
  const toast = useToast()
  const dialog = useDialog()
  const [open, setOpen] = useState(false)
  const [job, setJob] = useState<{ days: ISODate[]; filename: string } | null>(null)
  const refs = useRef<(HTMLDivElement | null)[]>([])
  const days = weekDates(weekStart)

  // 選んだ日のページを画面外に描いてから、画像にして PDF にする
  useEffect(() => {
    if (!job) return
    let alive = true
    ;(async () => {
      // 画面外のページが描かれるのを待つ（requestAnimationFrame は裏にある画面で止まることがあるので使わない）
      await new Promise((r) => setTimeout(r, 60))
      const els = refs.current.slice(0, job.days.length).filter((e): e is HTMLDivElement => !!e)
      try {
        if (canDownload()) {
          await exportPagesPdf(els, job.filename)
        } else {
          const imgs = await renderPagesPreview(els)
          dialog.show(
            'PDFのプレビュー',
            <>
              <p className="hint" style={{ marginBottom: 8 }}>
                このデモではファイルを保存できません。実際のアプリでは、この内容が A4横の PDF（{job.filename}）として保存されます。
              </p>
              <div style={{ display: 'grid', gap: 10 }}>
                {imgs.map((src, i) => (
                  <img key={i} src={src} alt={`${i + 1}ページ目`} style={{ width: '100%', border: '1px solid var(--rule)' }} />
                ))}
              </div>
            </>,
          )
        }
      } catch (e) {
        toast(errorMessage(e), true)
      } finally {
        if (alive) setJob(null)
      }
    })()
    return () => {
      alive = false
    }
  }, [job, dialog, toast])

  function start(sel: ISODate[]) {
    setOpen(false)
    const filename = sel.length === 1 ? `${dateFileLabel(sel[0])}.pdf` : `${dateFileLabel(sel[0])}-${dateFileLabel(sel[sel.length - 1])}.pdf`
    setJob({ days: sel, filename })
  }

  const countOf = (d: ISODate) => assignments.filter((a) => a.slot_date === d).length

  return (
    <>
      <button className="btn" onClick={() => setOpen(true)} disabled={!!job}>
        {job ? '作成中…' : label}
      </button>
      {open && (
        <Modal title="座席表をPDFにする" onClose={() => setOpen(false)}>
          <p className="hint" style={{ marginBottom: 10 }}>
            1日分がA4横1枚になります。
          </p>
          <div className="day-pick">
            {days.map((d, i) => (
              <button key={d} className="btn" onClick={() => start([d])}>
                <b>{DAY_LABELS[i]}</b> {formatMD(d).replace(/\(.\)/, '')}
                <span className="sub">{countOf(d)}コマ</span>
              </button>
            ))}
          </div>
          <button className="btn primary block" style={{ marginTop: 12 }} onClick={() => start(days)}>
            1週間分（月〜土の6ページ）
          </button>
        </Modal>
      )}
      {job &&
        createPortal(
          <div style={{ position: 'fixed', left: -20000, top: 0 }} aria-hidden>
            {job.days.map((d, i) => (
              <SeatChartPage
                key={d}
                ref={(el) => {
                  refs.current[i] = el
                }}
                date={d}
                assignments={assignments}
                teachers={teachers}
                page={i + 1}
              />
            ))}
          </div>,
          document.body,
        )}
    </>
  )
}
