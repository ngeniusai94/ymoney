import { Platform } from 'react-native'
// npm으로 설치할 React Native Firebase Messaging의 iOS 권한·FCM 토큰 함수를 사용한다.
// 이 권한/토큰 API는 최신 SDK에서 폐기 예정이므로 교체 범위를 이 파일에 모았다.
import {
  AuthorizationStatus,
  getMessaging,
  getToken,
  hasPermission,
  requestPermission,
} from '@react-native-firebase/messaging'
import type { BridgeReply } from '../bridge/handleWebMessage'

type PushCommand = 'PUSH_REGISTER' | 'PUSH_SYNC_TOKEN'

// 현재 iOS 알림 권한만 확인한다. PUSH_SYNC_TOKEN에서는 권한 팝업을 띄우지 않는다.
async function checkPushPermission(): Promise<boolean> {
  const status = await hasPermission(getMessaging())
  return status === AuthorizationStatus.AUTHORIZED
}

// 사용자가 알림을 켤 때만 iOS 권한을 요청한다. 이미 허용했다면 다시 묻지 않는다.
async function requestPushPermissionIfNeeded(): Promise<boolean> {
  if (await checkPushPermission()) return true

  const status = await requestPermission(getMessaging(), {
    alert: true,
    badge: true,
    sound: true,
    provisional: false, // 조용한 임시 권한 대신 일반 알림 권한을 요청한다.
  })
  return status === AuthorizationStatus.AUTHORIZED
}

// FCM SDK의 getToken은 캐시된 최신 토큰을 돌려주고, 없으면 발급을 요청한다.
// 이 함수는 강제 재발급이 아니다. 웹은 반환값을 저장된 토큰과 비교해 갱신한다.
async function getLatestPushToken(): Promise<string> {
  const token = await getToken(getMessaging())
  if (!token) throw new Error('FCM token is empty')
  return token
}

export async function handleAppPush(
  type: PushCommand,
  message: { id?: unknown },
  reply?: BridgeReply,
): Promise<void> {
  if (!reply) return

  const { id } = message
  // UUID 모양의 요청 ID만 응답해 웹의 다른 요청과 결과가 뒤섞이지 않게 한다.
  if (typeof id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) return

  if (Platform.OS !== 'ios') {
    reply(id, { status: 'unavailable' }, type)
    return
  }

  try {
    let permitted: boolean
    if (type === 'PUSH_REGISTER') {
      // 알림을 켤 때만 iOS 권한 요청 창을 표시할 수 있다.
      permitted = await requestPushPermissionIfNeeded()
    } else {
      // 토큰 동기화는 현재 권한만 확인하고 요청 창을 띄우지 않는다.
      permitted = await checkPushPermission()
    }

    if (!permitted) {
      reply(id, { status: 'permission_denied', permission: 'denied' }, type)
      return
    }

    const token = await getLatestPushToken()
    // 웹이 로그인 사용자와 ON 상태를 확인한 뒤 DB 등록·갱신을 담당한다.
    reply(id, { status: 'ok', permission: 'granted', token }, type)
  } catch {
    // 설정 누락·네트워크·FCM 오류는 토큰 원문을 로그에 남기지 않고 웹에 실패만 알린다.
    reply(id, { status: 'failed' }, type)
  }
}
