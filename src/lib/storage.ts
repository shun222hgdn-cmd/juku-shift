// localStorage / sessionStorage が使えない環境（埋め込み表示・プライベートモード等）でも
// 落ちないように、使えなければメモリに保存する。
const memory = new Map<string, string>()

function safe(kind: 'local' | 'session') {
  const get = (): Storage | null => {
    try {
      const s = kind === 'local' ? window.localStorage : window.sessionStorage
      const probe = '__probe__'
      s.setItem(probe, probe)
      s.removeItem(probe)
      return s
    } catch {
      return null
    }
  }
  const s = get()
  const prefix = `${kind}:`
  return {
    getItem(k: string): string | null {
      try {
        return s ? s.getItem(k) : (memory.get(prefix + k) ?? null)
      } catch {
        return memory.get(prefix + k) ?? null
      }
    },
    setItem(k: string, v: string) {
      try {
        if (s) s.setItem(k, v)
        else memory.set(prefix + k, v)
      } catch {
        memory.set(prefix + k, v)
      }
    },
    removeItem(k: string) {
      try {
        s?.removeItem(k)
      } catch {
        /* noop */
      }
      memory.delete(prefix + k)
    },
  }
}

export const local = safe('local')
export const session = safe('session')
