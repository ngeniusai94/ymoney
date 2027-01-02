import { createClient } from 'npm:@supabase/supabase-js@2.95.3'
import { importPKCS8, SignJWT } from 'npm:jose@6.1.3'
import { timingSafeEqual } from 'node:crypto'

type PushMessage = { title: string; body: string }
type PushRecipient = { user_srno: string; push_token: string }
type PushResult = 'sent' | 'unregistered' | 'failed'

type FcmError = {
  error?: { details?: Array<{ '@type'?: string; errorCode?: string }> }
}

const batchSize = 10

// 푸시 문구를 변경할 때는 아래 제목과 본문을 수정합니다.
function getPushMessage(kind: unknown): PushMessage | null {
  if (kind === 'daily') {
    return { title: '매일 기록 알림', body: '오늘의 지출내역을 기록하세요🔥' }
  }
  if (kind === 'weekly') {
    return { title: '매주 기록 알림', body: '이번주 지출내역을 확인하세요' }
  }
  if (kind === 'monthly') {
    return { title: '매월 기록 알림', body: '지난달 지출내역을 정산하세요' }
  }
  return null
}

function authorized(request: Request, secret: string): boolean {
  const encoder = new TextEncoder()
  const expected = encoder.encode(secret)
  const supplied = encoder.encode(request.headers.get('x-ymoney-dispatch-secret') ?? '')
  return expected.length === supplied.length && timingSafeEqual(expected, supplied)
}

async function getFcmCredentials() {
  const credentials = JSON.parse(Deno.env.get('FIREBASE_SERVICE_ACCOUNT_JSON') ?? '{}')
  const { client_email, private_key, project_id } = credentials
  if (typeof client_email !== 'string' || typeof private_key !== 'string'
    || typeof project_id !== 'string' || !/^[a-z0-9-]+$/.test(project_id)) {
    throw new Error('FCM credentials missing')
  }

  const url = 'https://oauth2.googleapis.com/token'
  const key = await importPKCS8(private_key, 'RS256')
  const assertion = await new SignJWT({ scope: 'https://www.googleapis.com/auth/firebase.messaging' })
    .setProtectedHeader({ alg: 'RS256' }).setIssuer(client_email).setAudience(url)
    .setIssuedAt().setExpirationTime('55m').sign(key)
  const response = await fetch(url, {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
    signal: AbortSignal.timeout(8000),
  })
  if (!response.ok) {
    throw new Error('FCM authorization failed')
  }
  const { access_token } = await response.json()
  if (typeof access_token !== 'string' || !access_token) {
    throw new Error('FCM access token missing')
  }
  return { access_token, project_id }
}

async function sendPush(
  credentials: Awaited<ReturnType<typeof getFcmCredentials>>,
  token: string,
  message: PushMessage,
): Promise<PushResult> {
  const { access_token, project_id } = credentials
  try {
    const response = await fetch(`https://fcm.googleapis.com/v1/projects/${project_id}/messages:send`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: {
          token,
          notification: message,
          apns: { payload: { aps: { sound: 'default' } } },
        },
      }),
      signal: AbortSignal.timeout(8000),
    })
    if (response.status === 404) {
      const payload: FcmError | null = await response.json()
      if (Array.isArray(payload?.error?.details) && payload.error.details.some(detail =>
        detail?.['@type'] === 'type.googleapis.com/google.firebase.fcm.v1.FcmError'
        && detail.errorCode === 'UNREGISTERED',
      )) {
        return 'unregistered'
      }
      return 'failed'
    }

    await response.body?.cancel()
    if (response.ok) {
      return 'sent'
    }
    return 'failed'
  } catch {
    // FCM 토큰이나 응답 본문을 로그에 남기지 않습니다.
    return 'failed'
  }
}

Deno.serve(async request => {
  if (request.method !== 'POST') {
    return new Response(null, { status: 405, headers: { Allow: 'POST' } })
  }
  const secret = Deno.env.get('YMONEY_NOTIFICATION_DISPATCH_SECRET')
  if (!secret || !authorized(request, secret)) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const payload = await request.json().catch(() => null)
  const kind = payload?.kind
  const message = getPushMessage(kind)
  if (!message) {
    return Response.json({ error: 'kind must be daily, weekly, or monthly' }, { status: 400 })
  }

  let recipients = 0
  let sent = 0
  let failed = 0
  let cleanup_failed = 0

  try {
    const supabase = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '', {
      auth: { persistSession: false, autoRefreshToken: false },
    })
    let credentials: Awaited<ReturnType<typeof getFcmCredentials>> | undefined

    // Continue after the last user so removing a token cannot shift the next batch.
    let last_user_srno: string | undefined
    while (true) {
      let query = supabase.rpc('fn_ymoney_list_push_recipients', { p_kind: kind })
        .order('user_srno').limit(batchSize)
      if (last_user_srno !== undefined) {
        query = query.gt('user_srno', last_user_srno)
      }
      const { data, error } = await query.abortSignal(AbortSignal.timeout(8000))
      if (error) {
        throw new Error('Recipient lookup failed')
      }

      const batch: PushRecipient[] = data ?? []
      recipients += batch.length
      if (batch.length > 0) {
        credentials ??= await getFcmCredentials()
        const fcmCredentials = credentials
        const results = await Promise.all(batch.map(async recipient => {
          const result = await sendPush(fcmCredentials, recipient.push_token, message)
          if (result === 'unregistered') {
            const { error: cleanup_error } = await supabase.rpc('fn_ymoney_remove_unregistered_push_token', {
              p_user_srno: recipient.user_srno,
              p_token: recipient.push_token,
            }).abortSignal(AbortSignal.timeout(8000))
            if (cleanup_error) {
              cleanup_failed++
            }
          }
          return result
        }))
        sent += results.filter(result => result === 'sent').length
        failed = recipients - sent
      }

      if (batch.length < batchSize) {
        return Response.json({ kind, recipients, sent, failed, cleanup_failed })
      }
      last_user_srno = batch[batch.length - 1].user_srno
    }
  } catch {
    return Response.json({ error: 'Dispatch unavailable', kind, recipients, sent, failed }, { status: 502 })
  }
})
