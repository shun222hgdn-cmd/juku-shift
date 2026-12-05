import { createDemoApi } from './demoApi'
import { createSupabaseApi } from './supabaseApi'
import type { Api } from './types'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const SCHOOL_NAME = (import.meta.env.VITE_SCHOOL_NAME as string | undefined) || '個別指導塾'

// Supabase の接続情報が無いときはデモモード（ブラウザ内だけで動く）
export const api: Api =
  url && key
    ? createSupabaseApi(url, key)
    : createDemoApi()

export * from './types'
