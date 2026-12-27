import { Platform } from 'react-native'

// npm으로 설치한 core 패키지에서 SDK 초기화 함수를 가져온다.
import { initializeKakaoSDK } from '@react-native-kakao/core'

// npm으로 설치한 user 패키지에서 카카오톡 지원 확인과 로그인 함수를 가져온다.
import { isKakaoTalkLoginAvailable, login } from '@react-native-kakao/user'

import type { BridgeReply } from '../bridge/handleWebMessage'

// 첫 인증에서 SDK 초기화가 성공하면 true로 바꾼다.
let initialized = false

// 인증 시작 전에 true, 인증이 끝나면 false로 바꾼다.
// 버튼을 연달아 눌러도 로그인 화면이 두 번 열리지 않게 한다.
let loginInProgress = false

export async function handleKakaoLogin(
  message: { id?: unknown; data?: { nonce?: unknown } },
  pathname: string,
  reply?: BridgeReply,
): Promise<void> {
  // 로그인 화면에서 왔고 웹에 결과를 보낼 수 있을 때만 진행한다.
  if (pathname !== '/auth' || !reply) return

  const { id } = message
  const nonceHash = message.data?.nonce

  // id는 웹이 자신이 보낸 요청과 돌아온 응답을 짝짓는 값이다.
  // UUID의 모양인 16진수 8-4-4-4-12자리와 사이의 하이픈을 검사한다.
  if (
    typeof id !== 'string' ||
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)
  ) {
    return
  }

  // 이번 네이티브 로그인은 iOS에서 지원한다.
  // unavailable을 받은 웹은 기존 카카오 OAuth로 진행한다.
  if (Platform.OS !== 'ios') {
    reply(id, { status: 'unavailable' })
    return
  }

  // nonceHash는 이번 요청과 발급된 ID 토큰을 연결하는 검증값이다.
  // ^와 $는 문자열의 시작과 끝이다. [0-9a-f]{64}는 16진수 정확히 64자리다.
  // 여기서는 모양을 확인하고, 실제 토큰과 값이 일치하는지는 Supabase가 검증한다.
  if (typeof nonceHash !== 'string' || !/^[0-9a-f]{64}$/.test(nonceHash)) {
    reply(id, { status: 'failed' })
    return
  }

  if (loginInProgress) {
    reply(id, { status: 'failed' })
    return
  }

  loginInProgress = true

  // 기본 응답은 실패다. 인증에 성공하거나 카카오톡을 쓸 수 없으면 값을 바꾼다.
  let result: Record<string, unknown> = { status: 'failed' }

  try {
    if (!initialized) {
      // 카카오 SDK에 우리 앱의 네이티브 앱 키를 등록한다.
      // Info.plist의 복귀 스킴과 달리 여기에는 kakao 접두사를 붙이지 않는다.
      await initializeKakaoSDK('72cd296a340b4b5553bff15df85f22c5')
      initialized = true
    }

    if (await isKakaoTalkLoginAvailable()) {
      // 카카오 SDK가 인증을 시작하고, 인증이 끝나면 토큰을 반환한다.
      // 여기서 nonce로 전달하는 값은 웹에서 미리 계산한 해시다.
      const { idToken, accessToken } = await login({ nonce: nonceHash })

      if (idToken && accessToken) {
        result = { status: 'ok', idToken, accessToken }
      }
    } else {
      result = { status: 'unavailable' }
    }
  } catch (error) {
    // 카카오 SDK는 사용자가 닫으면 Cancelled, 동의를 거절하면 AccessDenied 코드를 보낸다.
    // 웹이 취소 알림을 띄울 수 있도록 일반 실패와 구분한다.
    const code = (error as { code?: unknown })?.code
    if (code === 'Cancelled' || code === 'AccessDenied') {
      result = { status: 'cancelled' }
    }
  } finally {
    // 성공, 취소, 오류 어느 경우든 다음 인증을 다시 시도할 수 있게 한다.
    loginInProgress = false
  }

  // App.tsx에서 전달한 함수가 요청 ID와 결과를 WebView의 웹으로 보낸다.
  reply(id, result)
}
