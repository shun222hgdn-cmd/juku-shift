// 画面の要素を画像化して PDF にする。
// 日本語フォントを PDF に埋め込まなくて済むよう、画像として貼る方式にしている。

/** 1要素＝A4横1ページとして、複数ページの PDF を保存する */
export async function exportPagesPdf(pages: HTMLElement[], filename: string): Promise<void> {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')])
  const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' })
  const w = pdf.internal.pageSize.getWidth()
  const h = pdf.internal.pageSize.getHeight()
  for (let i = 0; i < pages.length; i++) {
    const canvas = await html2canvas(pages[i], { scale: 2.5, backgroundColor: '#ffffff' })
    if (i > 0) pdf.addPage()
    pdf.addImage(jpeg(canvas), 'JPEG', 0, 0, w, h)
  }
  pdf.save(filename)
}

/** PDF の各ページを画像にして返す（ダウンロードできない埋め込み表示でのプレビュー用） */
export async function renderPagesPreview(pages: HTMLElement[]): Promise<string[]> {
  const { default: html2canvas } = await import('html2canvas')
  const out: string[] = []
  for (const el of pages) out.push(jpeg(await html2canvas(el, { scale: 1.5, backgroundColor: '#ffffff' })))
  return out
}

// PNG だと数MBになり LINE で送りにくいので JPEG で圧縮する
function jpeg(c: HTMLCanvasElement): string {
  return c.toDataURL('image/jpeg', 0.9)
}

/** ダウンロードが許可されている環境か（iframe 埋め込みでは不可とみなす） */
export function canDownload(): boolean {
  try {
    return window.self === window.top
  } catch {
    return false
  }
}
