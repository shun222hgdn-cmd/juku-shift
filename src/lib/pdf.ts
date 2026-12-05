// 画面の要素を画像化して A4 横の PDF にする。
// 日本語フォントを PDF に埋め込まなくて済むよう、画像として貼る方式にしている。
export async function exportPdf(el: HTMLElement, filename: string): Promise<void> {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')])
  const canvas = await html2canvas(el, { scale: 2, backgroundColor: '#ffffff', useCORS: true })
  const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' })
  const pageW = pdf.internal.pageSize.getWidth()
  const pageH = pdf.internal.pageSize.getHeight()
  const margin = 8
  const usableW = pageW - margin * 2
  const usableH = pageH - margin * 2
  const ratio = canvas.height / canvas.width
  const fullH = usableW * ratio

  if (fullH <= usableH) {
    pdf.addImage(jpeg(canvas), 'JPEG', margin, margin, usableW, fullH)
  } else if (fullH <= usableH * 1.35) {
    // 少しだけはみ出す程度なら縮小して1ページに収める
    const w = usableH / ratio
    pdf.addImage(jpeg(canvas), 'JPEG', margin + (usableW - w) / 2, margin, w, usableH)
  } else {
    // 長い場合はページを分割
    const sliceH = Math.floor((canvas.width * usableH) / usableW)
    for (let y = 0, page = 0; y < canvas.height; y += sliceH, page++) {
      const part = document.createElement('canvas')
      part.width = canvas.width
      part.height = Math.min(sliceH, canvas.height - y)
      part.getContext('2d')!.drawImage(canvas, 0, y, canvas.width, part.height, 0, 0, canvas.width, part.height)
      if (page > 0) pdf.addPage()
      pdf.addImage(jpeg(part), 'JPEG', margin, margin, usableW, (usableW * part.height) / canvas.width)
    }
  }
  pdf.save(filename)
}

// PNG だと数MBになり LINE で送りにくいので JPEG で圧縮する
function jpeg(c: HTMLCanvasElement): string {
  return c.toDataURL('image/jpeg', 0.85)
}

/** ダウンロードが許可されている環境か（iframe 埋め込みでは不可とみなす） */
export function canDownload(): boolean {
  try {
    return window.self === window.top
  } catch {
    return false
  }
}

/** PDF にする内容を画像としてプレビュー用に返す */
export async function renderPreview(el: HTMLElement): Promise<string> {
  const { default: html2canvas } = await import('html2canvas')
  const canvas = await html2canvas(el, { scale: 1.5, backgroundColor: '#ffffff' })
  return jpeg(canvas)
}
