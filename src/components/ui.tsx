import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

type ToastFn = (msg: string, isError?: boolean) => void
const ToastCtx = createContext<ToastFn>(() => {})
export const useToast = () => useContext(ToastCtx)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [t, setT] = useState<{ msg: string; err: boolean } | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const show = useCallback<ToastFn>((msg, isError = false) => {
    setT({ msg, err: isError })
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setT(null), isError ? 5000 : 2600)
  }, [])
  return (
    <ToastCtx.Provider value={show}>
      {children}
      {t && (
        <div className={`toast${t.err ? ' err' : ''}`} role="status">
          {t.msg}
        </div>
      )}
    </ToastCtx.Provider>
  )
}

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/** 非同期読み込み（deps が変わるたびに再取得。古い結果は捨てる） */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let alive = true
    setLoading(true)
    fn()
      .then((d) => {
        if (!alive) return
        setData(d)
        setError(null)
      })
      .catch((e) => alive && setError(errorMessage(e)))
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick])
  const reload = useCallback(() => setTick((n) => n + 1), [])
  return { data, error, loading, reload }
}

export function Modal({
  title,
  onClose,
  children,
  footer,
  wide,
  className,
}: {
  title: ReactNode
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  wide?: boolean
  className?: string
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [onClose])
  // 画面のどこから開いても一番手前に出るよう、body の直下に出す
  return createPortal(
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal${wide ? ' wide' : ''}${className ? ` ${className}` : ''}`} role="dialog" aria-modal="true">
        <header>
          <h2>{title}</h2>
          <button className="link" onClick={onClose}>
            閉じる
          </button>
        </header>
        <div className="body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </div>,
    document.body,
  )
}

export function Loading() {
  return (
    <div className="empty loading" role="status">
      読み込み中…
    </div>
  )
}

/** 横に並んだ選択肢（週など）で、選んでいるものが見える位置まで横にずらす */
export function useScrollToActive<T extends HTMLElement>(dep: unknown) {
  const ref = useRef<T>(null)
  useEffect(() => {
    const box = ref.current
    const on = box?.querySelector<HTMLElement>('.on')
    if (!box || !on) return
    const left = box.scrollLeft + on.getBoundingClientRect().left - box.getBoundingClientRect().left - (box.clientWidth - on.offsetWidth) / 2
    box.scrollTo({ left: Math.max(0, left), behavior: 'instant' })
  }, [dep])
  return ref
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="error row between">
      <span>{message}</span>
      {onRetry && (
        <button className="btn small" onClick={onRetry}>
          再読み込み
        </button>
      )}
    </div>
  )
}

export function Tabs<T extends string>({
  value,
  onChange,
  items,
  className = '',
}: {
  value: T
  onChange: (v: T) => void
  items: { id: T; label: ReactNode; icon?: ReactNode; count?: number }[]
  className?: string
}) {
  return (
    <nav className={`tabs ${className}`}>
      {items.map((it) => (
        <button key={it.id} className={value === it.id ? 'on' : ''} onClick={() => onChange(it.id)} aria-current={value === it.id ? 'page' : undefined}>
          {it.icon}
          {it.label}
          {!!it.count && <span className="count tab-count">{it.count}</span>}
        </button>
      ))}
    </nav>
  )
}

// ---------- 画面内の確認ダイアログ ----------
// ブラウザ標準の confirm() は埋め込み表示で使えず、スマホでも見づらいので自前で出す。
interface ConfirmOpts {
  ok?: string
  danger?: boolean
}
interface DialogApi {
  confirm: (message: ReactNode, opts?: ConfirmOpts) => Promise<boolean>
  show: (title: ReactNode, body: ReactNode) => void
}
const DialogCtx = createContext<DialogApi>({ confirm: async () => false, show: () => {} })
export const useDialog = () => useContext(DialogCtx)

type DialogState =
  { kind: 'confirm'; message: ReactNode; opts: ConfirmOpts; resolve: (v: boolean) => void } | { kind: 'show'; title: ReactNode; body: ReactNode }

export function DialogProvider({ children }: { children: ReactNode }) {
  const [d, setD] = useState<DialogState | null>(null)
  const api = useRef<DialogApi>({
    confirm: (message, opts = {}) => new Promise<boolean>((resolve) => setD({ kind: 'confirm', message, opts, resolve })),
    show: (title, body) => setD({ kind: 'show', title, body }),
  })
  const close = useCallback((v: boolean) => {
    setD((cur) => {
      if (cur?.kind === 'confirm') cur.resolve(v)
      return null
    })
  }, [])
  const onClose = useCallback(() => close(false), [close])
  return (
    <DialogCtx.Provider value={api.current}>
      {children}
      {d?.kind === 'confirm' && (
        <Modal
          title="確認"
          onClose={onClose}
          footer={
            <>
              <button className="btn" onClick={() => close(false)}>
                キャンセル
              </button>
              <button className={`btn ${d.opts.danger ? 'danger' : 'primary'}`} onClick={() => close(true)} autoFocus>
                {d.opts.ok ?? 'OK'}
              </button>
            </>
          }
        >
          <div style={{ whiteSpace: 'pre-wrap' }}>{d.message}</div>
        </Modal>
      )}
      {d?.kind === 'show' && (
        <Modal
          title={d.title}
          onClose={onClose}
          footer={
            <button className="btn primary" onClick={onClose}>
              閉じる
            </button>
          }
        >
          {d.body}
        </Modal>
      )}
    </DialogCtx.Provider>
  )
}

/** コピー：CSV はトーストで結果を出す。LINE 用の連絡文は、コピーできないとき手で選んでコピーできるよう出す */
export function useCopy() {
  const toast = useToast()
  const dialog = useDialog()
  return {
    csv(lines: string[]) {
      navigator.clipboard.writeText(lines.join('\n')).then(
        () => toast('CSVをコピーしました'),
        () => toast('コピーできませんでした', true),
      )
    },
    /** そのまま表計算ソフトのマスに貼れる形（タブ区切り） */
    sheet(rows: (string | number)[][]) {
      navigator.clipboard.writeText(rows.map((r) => r.join('\t')).join('\n')).then(
        () => toast('コピーしました。エクセルにそのまま貼れます'),
        () => toast('コピーできませんでした', true),
      )
    },
    async message(text: string, rows: number) {
      try {
        await navigator.clipboard.writeText(text)
        toast('LINE用の連絡文をコピーしました')
      } catch {
        dialog.show('連絡文（選択してコピーしてください）', <textarea readOnly value={text} rows={rows} onFocus={(e) => e.currentTarget.select()} />)
      }
    },
  }
}
