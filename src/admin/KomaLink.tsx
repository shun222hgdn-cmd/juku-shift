import { useState } from 'react'
import { api } from '../api'
import { ErrorBox, Loading, Modal, errorMessage, useDialog, useLoad, useToast } from '../components/ui'

const linkOf = (key: string) => `${new URL('koma.html', location.href.split(/[?#]/)[0]).href}#${key}`

/** 運営：今日のコマ数だけを記録する専用リンクを出す・作り直す */
export function KomaLink({ onClose }: { onClose: () => void }) {
  const toast = useToast()
  const dialog = useDialog()
  const { data, error, reload } = useLoad(() => api.komaKey(), [])
  const [fresh, setFresh] = useState<string | null>(null)
  const key = fresh ?? data

  async function reset() {
    if (!(await dialog.confirm('リンクを作り直しますか？\n今のリンクは使えなくなるので、新しいリンクを配り直してください。', { ok: '作り直す', danger: true })))
      return
    try {
      setFresh(await api.komaKey(true))
      toast('新しいリンクにしました')
    } catch (e) {
      toast(errorMessage(e), true)
    }
  }

  return (
    <Modal title="コマ記録リンク" onClose={onClose}>
      {error ? (
        <ErrorBox message={error} onRetry={reload} />
      ) : !key ? (
        <Loading />
      ) : (
        <div className="koma-link">
          <p>名前とコマ数を押すだけで、今日の勤怠を記録できるページです。パスワードはいりません。</p>
          <input readOnly value={linkOf(key)} aria-label="コマ記録リンク" onFocus={(e) => e.currentTarget.select()} />
          <div className="row">
            <button
              className="btn primary"
              onClick={() =>
                navigator.clipboard.writeText(linkOf(key)).then(
                  () => toast('リンクをコピーしました'),
                  () => toast('コピーできませんでした。リンクを選んでコピーしてください', true),
                )
              }
            >
              リンクをコピー
            </button>
            <a className="btn" href={linkOf(key)} target="_blank" rel="noreferrer">
              開く
            </a>
          </div>
          <p className="hint">
            リンクを知っている人は誰でも、講師の名前を見て、どの講師の今日のコマ数も記録できます。講師以外には送らないでください。外に漏れたときは作り直すと、前のリンクは使えなくなります。
          </p>
          <button className="link" onClick={reset}>
            リンクを作り直す
          </button>
        </div>
      )}
    </Modal>
  )
}
