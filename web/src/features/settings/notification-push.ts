import { PushPermissionDeniedError, sendMessageToAppAndWaitForResult, supportsNativePush } from '../../native/bridge'
import { get_supabase_client } from '../../lib/supabase'
import { loadCurrentProfile } from '../auth/auth.api'
import { clear_notification_device, load_notification_device, load_notification_settings, save_notification_device, save_notification_setting } from './notifications.api'
import type { NotificationKind } from './notifications.api'

export type NotificationDeviceContext = {
  check_notifications: (kind?: NotificationKind) => Promise<boolean>
  device_ready: boolean
}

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

/** 로그인·알림 관리 진입·토글 ON이 같은 기기 확인 흐름을 사용합니다. */
export async function prepare_notification_device(
  user_uuid: string,
  user_srno: string,
  confirm_permission: () => Promise<boolean>,
  enable_kind?: NotificationKind,
): Promise<boolean> {
  if (!supportsNativePush()) {
    if (enable_kind) throw new Error('알림은 지원되는 iPhone 앱에서 켤 수 있어요.')
    return false
  }

  const action = await with_notification_device(async () => {
    await require_notification_session(user_uuid)
    const enabled = Object.values(await load_notification_settings(user_srno)).some(Boolean)
    if (!enabled) {
      return enable_kind ? 'confirm' : 'skip'
    }

    const device = await load_notification_device(user_srno)
    if (device?.use_yn !== 'Y' || !device.push_token?.trim() || device.push_cd !== 'fcm') {
      return 'confirm'
    }

    try {
      const token = await request_push_token('PUSH_SYNC_TOKEN')
      await require_notification_session(user_uuid)
      await save_notification_device(user_srno, token)
      if (enable_kind) await save_notification_setting(user_srno, enable_kind, true)
      return 'ready'
    } catch (error) {
      if (!(error instanceof PushPermissionDeniedError)) throw error
      await require_notification_session(user_uuid)
      await clear_notification_device(user_srno, 'disable')
      return 'confirm'
    }
  })

  if (action !== 'confirm') return action === 'ready'
  // 팝업 응답을 기다리는 동안 기기 요청 큐를 잠그지 않습니다.
  if (!await confirm_permission()) return false

  return with_notification_device(async () => {
    await require_notification_session(user_uuid)
    if (!enable_kind && !Object.values(await load_notification_settings(user_srno)).some(Boolean)) {
      return false
    }
    const token = await request_push_token('PUSH_REGISTER')
    await require_notification_session(user_uuid)
    await save_notification_device(user_srno, token)
    if (enable_kind) await save_notification_setting(user_srno, enable_kind, true)
    return true
  })
}

export async function unlink_notification_device_before_logout(): Promise<void> {
  const { data, error } = await get_supabase_client().auth.getSession()
  if (error) throw new Error('로그인 상태를 확인하지 못했어요.')
  if (!data.session || data.session.user.is_anonymous) return
  const profile = await loadCurrentProfile(data.session.user.id)
  if (profile) await clear_notification_device(profile.user_srno, 'unlink')
}
