/** 講師に送るアプリの URL（連絡文や専用リンクに使う）。デモのビルドでは VITE_APP_URL で本番の URL を入れる */
export const APP_URL: string =
  (import.meta.env.VITE_APP_URL as string | undefined) || `${location.origin}${location.pathname}`

/** 講師ごとの「チャット用の専用リンク」 */
export const chatLink = (token: string) => `${APP_URL}#k=${token}`

/** 開いた URL に専用リンクの token が付いていれば取り出して、URL からは消す */
export function takeChatTokenFromUrl(): string | null {
  const m = /[#&]k=([0-9a-f]{32,})/.exec(location.hash)
  if (!m) return null
  history.replaceState(null, '', location.pathname + location.search)
  return m[1]
}
