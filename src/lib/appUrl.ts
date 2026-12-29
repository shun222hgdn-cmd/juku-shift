/** 講師に送るアプリの URL（未提出者への連絡文に使う）。デモのビルドでは VITE_APP_URL で本番の URL を入れる */
export const APP_URL: string = (import.meta.env.VITE_APP_URL as string | undefined) || `${location.origin}${location.pathname.replace(/index\.html$/, '')}`
