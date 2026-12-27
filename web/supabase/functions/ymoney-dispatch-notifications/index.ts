import { createClient } from 'npm:@supabase/supabase-js@2.95.3'
import { importPKCS8, SignJWT } from 'npm:jose@6.1.3'
import { timingSafeEqual } from 'node:crypto'

type Delivery = {
  user_srno: string
  reminder_kind: string
  local_date: string
  push_token: string
  title: string
  body: string
}

function authorized(request: Request, secret: string): boolean {
  const encoder = new TextEncoder()
  const expected = encoder.encode(secret)
  const supplied = encoder.encode(request.headers.get('x-ymoney-dispatch-secret') ?? '')
  return expected.length === supplied.length && timingSafeEqual(expected, supplied)
}

async function get_fcm_credentials() {
  const credentials = JSON.parse(Deno.env.get('YMONEY_FIREBASE_SERVICE_ACCOUNT') ?? '{}')
  const { client_email, private_key, project_id } = credentials
  if (typeof client_email !== 'string' || typeof private_key !== 'string'
    || typeof project_id !== 'string' || !/^[a-z0-9-]+$/.test(project_id)) throw new Error('FCM credentials missing')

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
  if (!response.ok) throw new Error('FCM authorization failed')
  const { access_token } = await response.json()
  if (typeof access_token !== 'string' || !access_token) throw new Error('FCM access token missing')
  return { access_token, project_id }
}

Deno.serve(async request => {
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } })
  const secret = Deno.env.get('YMONEY_NOTIFICATION_DISPATCH_SECRET')
  if (!secret || !authorized(request, secret)) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    // 먼저 인증을 끝내야 인증 실패가 해당 시각의 예약을 소비하지 않습니다.
    const { access_token, project_id } = await get_fcm_credentials()
    const supabase = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '', {
      auth: { persistSession: false, autoRefreshToken: false },
    })
    const { data, error } = await supabase.rpc('fn_ymoney_claim_due_notifications')
    if (error) throw new Error('Notification claims unavailable')
    const deliveries: Delivery[] = data ?? []
    let sent = 0
    let failed = 0
    let status_write_failures = 0
    // FCM 응답이 불명확해도 같은 날 같은 알림을 자동 재전송하지 않습니다.
    for (let i = 0; i < deliveries.length; i += 10) {
      await Promise.all(deliveries.slice(i, i + 10).map(async delivery => {
        let delivered = false
        try {
          const response = await fetch(`https://fcm.googleapis.com/v1/projects/${project_id}/messages:send`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${access_token}`, 'Content-Type': 'application/json' },
            signal: AbortSignal.timeout(8000),
            body: JSON.stringify({ message: {
              token: delivery.push_token,
              notification: { title: delivery.title, body: delivery.body },
              apns: { payload: { aps: { sound: 'default' } } },
            } }),
          })
          delivered = response.ok
          await response.body?.cancel()
        } catch {
          // FCM 응답이나 기기 토큰을 로그에 출력하지 않습니다.
        }
        if (delivered) sent++
        else failed++
        const { error: status_error } = await supabase.from('ymoney_notification_deliveries')
          .update({ status: delivered ? 'sent' : 'failed' })
          .eq('user_srno', delivery.user_srno).eq('reminder_kind', delivery.reminder_kind)
          .eq('local_date', delivery.local_date)
        if (status_error) status_write_failures++
      }))
    }
    return Response.json({ claimed: deliveries.length, sent, failed, status_write_failures })
  } catch {
    return Response.json({ error: 'Dispatch unavailable' }, { status: 502 })
  }
})
