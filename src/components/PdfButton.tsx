import { useState, type RefObject } from 'react'
import { canDownload, exportPdf, renderPreview } from '../lib/pdf'
import { errorMessage, useDialog, useToast } from './ui'

/** PDF保存ボタン。ダウンロードできない埋め込み表示（デモ公開ページ）ではプレビューを出す */
export function PdfButton({ target, filename, label = 'PDFで保存' }: { target: RefObject<HTMLElement | null>; filename: string; label?: string }) {
  const toast = useToast()
  const dialog = useDialog()
  const [busy, setBusy] = useState(false)

  async function run() {
    if (!target.current) return
    setBusy(true)
    try {
      if (canDownload()) {
        await exportPdf(target.current, filename)
      } else {
        const src = await renderPreview(target.current)
        dialog.show(
          'PDFのプレビュー',
          <>
            <p className="muted small" style={{ marginBottom: 8 }}>
              このデモページではファイルを保存できません。実際のアプリでは、この内容が A4横の PDF（{filename}）として保存されます。
            </p>
            <img src={src} alt="PDFの内容" style={{ width: '100%', border: '1px solid var(--line)' }} />
          </>,
        )
      }
    } catch (e) {
      toast(errorMessage(e), true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <button className="btn" onClick={run} disabled={busy}>
      {busy ? '作成中…' : label}
    </button>
  )
}
