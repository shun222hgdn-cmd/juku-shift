// LINE公式アカウントの受け口と、前日通知の送り出し（Supabase Edge Function "line"）
//   LINE → POST（x-line-signature 付き）: 友だち追加・番号の受け取り・ブロック
//   pg_cron → POST（x-cron-secret 付き）: 明日の授業がある講師へ送る
//   急募のトリガー → POST（x-cron-secret 付き, {"kind":"outbox"}）: たまった文面（今日の急募→運営）をすぐ送る
// secrets: LINE_CHANNEL_SECRET, LINE_ACCESS_TOKEN（SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY は自動で入る）
import { createClient } from 'npm:@supabase/supabase-js@2'

const CHANNEL_SECRET = (Deno.env.get('LINE_CHANNEL_SECRET') ?? '').trim()
const ACCESS_TOKEN = (Deno.env.get('LINE_ACCESS_TOKEN') ?? '').trim()
const sb = createClient(Deno.env.get('SUPABASE_URL')!, (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? Deno.env.get('SUPABASE_SECRET_KEY'))!, {
  auth: { persistSession: false },
})

const GUIDE = 'シフトアプリの「LINE通知」に出る6桁の番号を、このトークに送ってください。'
const NOTE = '※このLINEは自動送信です。返信しても誰も見ていません。ご用件はアプリのチャットから運営へ連絡してください。'

async function validSignature(body: string, sig: string): Promise<boolean> {
  if (!CHANNEL_SECRET) return false
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(CHANNEL_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)))
  const expected = btoa(String.fromCharCode(...mac))
  if (expected.length !== sig.length) return false
  let diff = 0
  for (let i = 0; i < sig.length; i++) diff |= expected.charCodeAt(i) ^ sig.charCodeAt(i)
  return diff === 0
}

async function line(path: string, payload: unknown) {
  const res = await fetch(`https://api.line.me/v2/bot/message/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ACCESS_TOKEN}` },
    body: JSON.stringify(payload),
  })
  if (!res.ok) console.error(path, res.status, await res.text())
  return res.ok
}
const reply = (token: string, text: string) => line('reply', { replyToken: token, messages: [{ type: 'text', text }] })

async function displayName(user: string): Promise<string | null> {
  try {
    const res = await fetch(`https://api.line.me/v2/bot/profile/${user}`, { headers: { Authorization: `Bearer ${ACCESS_TOKEN}` } })
    return res.ok ? ((await res.json()).displayName ?? null) : null
  } catch {
    return null
  }
}

// deno-lint-ignore no-explicit-any
async function handleEvent(ev: any) {
  const user: string | undefined = ev.source?.userId
  if (!user) return
  if (ev.type === 'unfollow') {
    await sb.rpc('line_forget', { p_user: user })
    return
  }
  if (ev.type === 'follow') {
    await reply(ev.replyToken, `友だち追加ありがとうございます。\n${GUIDE}`)
    return
  }
  if (ev.type === 'message' && ev.message?.type === 'text') {
    const code = String(ev.message.text).normalize('NFKC').replace(/\s/g, '')
    if (!/^\d{6}$/.test(code)) {
      await reply(ev.replyToken, `${GUIDE}\n\n${NOTE}`)
      return
    }
    const { data, error } = await sb.rpc('line_link_by_code', { p_code: code, p_user: user, p_name: await displayName(user) })
    if (error) {
      console.error(error)
      await reply(ev.replyToken, 'うまくいきませんでした。少し待ってからもう一度送ってください。')
    } else if (!data) {
      await reply(ev.replyToken, '番号が違うか、期限が切れています。アプリで新しい番号を出してください。')
    } else if (data === '#admin') {
      await reply(ev.replyToken, '運営としてつなぎました。\n前日19時から当日までに急募が出たら、すぐにこのLINEでお知らせします。')
    } else {
      await reply(ev.replyToken, `${data}さんのLINEとつなぎました。\n勤務の前日18時ごろに、次の日のシフトをお知らせします。\n\n${NOTE}`)
    }
  }
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('ok')
  const body = await req.text()

  const sig = req.headers.get('x-line-signature')
  if (sig !== null) {
    if (!(await validSignature(body, sig))) {
      return new Response('bad signature', { status: 401 })
    }
    const events = (JSON.parse(body || '{}').events ?? []) as unknown[]
    for (const ev of events) {
      try {
        await handleEvent(ev)
      } catch (e) {
        console.error(e)
      }
    }
    return new Response('ok')
  }

  const secret = req.headers.get('x-cron-secret')
  if (secret) {
    let kind = ''
    try {
      kind = JSON.parse(body || '{}').kind ?? ''
    } catch {
      // 本文なし
    }
    const { data, error } = await sb.rpc(kind === 'outbox' ? 'line_outbox_take' : 'line_tomorrow', { p_secret: secret })
    if (error) return new Response(error.message, { status: 403 })
    let sent = 0
    for (const m of (data ?? []) as { to_user: string; msg: string }[]) {
      if (await line('push', { to: m.to_user, messages: [{ type: 'text', text: m.msg }] })) sent++
    }
    return Response.json({ sent, total: (data ?? []).length })
  }

  return new Response('forbidden', { status: 403 })
})
