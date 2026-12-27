import { PushPermissionDeniedError, sendMessageToAppAndWaitForResult, supportsNativePush } from '../../native/bridge'
import { get_supabase_client } from '../../lib/supabase'
import { loadCurrentProfile } from '../auth/auth.api'
import { clear_notification_device, save_notification_device } from './notifications.api'

// 같은 웹뷰에서 로그인 동기화, 토글, 로그아웃이 기기 행을 동시에 변경하지 않도록 합니다.
let device_queue: Promise<unknown> = Promise.resolve()
export function with_notification_device<T>(task: () => Promise<T>): Promise<T> {
  const result = device_queue.then(task)
  device_queue = result.catch(() => undefined)
  return result
}

export async function require_notification_session(user_uuid: string): Promise<void> {
  const { data, error } = await get_supabase_client().auth.getSession()
  if (error || data.session?.user.id !== user_uuid) throw new Error('로그인 상태를 다시 확인해주세요.')
}

async function request_push_token(type: 'PUSH_REGISTER' | 'PUSH_SYNC_TOKEN'): Promise<string> {
  const result = await sendMessageToAppAndWaitForResult(type, undefined, type === 'PUSH_REGISTER' ? 120_000 : 15_000)
  if (!result || typeof result !== 'object' || !('permission' in result) || result.permission !== 'granted'
    || !('token' in result) || typeof result.token !== 'string' || !result.token.trim()) {
    throw new Error('앱에서 알림 기기 정보를 받지 못했어요.')
  }
  return result.token
}

// 호출하는 쪽에서 기기 쓰기 순서를 보호합니다.
export async function register_notification_device(user_uuid: string, user_srno: string): Promise<void> {
  if (!supportsNativePush()) return
  try {
    const token = await request_push_token('PUSH_REGISTER')
    await require_notification_session(user_uuid)
    await save_notification_device(user_srno, token)
  } catch (error) {
    if (error instanceof PushPermissionDeniedError) {
      await require_notification_session(user_uuid)
      await clear_notification_device(user_srno, 'disable')
    }
    throw error
  }
}

export async function sync_notification_device(user_uuid: string, user_srno: string): Promise<void> {
  if (!supportsNativePush()) return
  await with_notification_device(async () => {
    await require_notification_session(user_uuid)
    let token: string
    try {
      // 예약 설정을 조회하기 전에 앱에 요청하며 OS 권한 팝업은 열지 않습니다.
      token = await request_push_token('PUSH_SYNC_TOKEN')
    } catch (error) {
      if (!(error instanceof PushPermissionDeniedError)) return
      await require_notification_session(user_uuid)
      await clear_notification_device(user_srno, 'disable')
      return
    }
    await require_notification_session(user_uuid)
    const { error } = await get_supabase_client().rpc('fn_ymoney_sync_notification_device', { p_token: token })
    if (error) throw new Error('알림 기기를 동기화하지 못했어요.')
  })
}

export async function unlink_notification_device_before_logout(): Promise<void> {
  const { data, error } = await get_supabase_client().auth.getSession()
  if (error) throw new Error('로그인 상태를 확인하지 못했어요.')
  if (!data.session || data.session.user.is_anonymous) return
  const profile = await loadCurrentProfile(data.session.user.id)
  if (profile) await clear_notification_device(profile.user_srno, 'unlink')
}
