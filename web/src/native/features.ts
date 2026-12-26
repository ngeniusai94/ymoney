import { sendMessageToApp, sendMessageToAppAndWaitForResult } from './bridge.ts'

/** 카카오 refreshToken은 전달하지 않습니다. 웹 세션 갱신은 Supabase가 담당합니다. */
type KakaoLoginResult = { idToken: string; accessToken: string; nonce: string }

/** 카카오 인증 요청과 돌아온 ID 토큰이 같은 요청인지 확인할 검증값을 준비합니다. */
async function createKakaoLoginNonce() {
  // 원본은 Supabase에, 해시한 값은 앱을 통해 카카오 SDK에 전달합니다.
  const nonce = crypto.randomUUID()
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(nonce))
  const hashed_nonce = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
  return { nonce, hashed_nonce }
}

/**
 * 화면에서 호출하는 앱 기능의 진입점입니다.
 * 키패드는 callApp.triggerHaptic()처럼 사용하고,
 * 어떤 메시지를 보낼지는 여기서, 어떻게 보낼지는 bridge.ts에서 관리합니다.
 */
export const callApp = {
  /** 카카오톡 실행·SDK 인증은 RN이, 반환된 토큰의 최종 검증은 Supabase가 수행합니다. */
  async loginKakao(): Promise<KakaoLoginResult> {

    // 1. 카카오 인증에 필요한 검증값을 준비합니다. 통신 처리는 하지 않습니다.
    const { nonce, hashed_nonce } = await createKakaoLoginNonce()

    // 2. 앱에 인증을 요청하고 결과를 받습니다. 실제 통신은 bridge.ts가 담당합니다.
    const result = await sendMessageToAppAndWaitForResult(
      'KAKAO_LOGIN', 
      { nonce: hashed_nonce }, 
      120000
    ) as Record<string, unknown> | null

    // 3. 앱이 반환한 인증 결과를 확인합니다. 최종 토큰 검증은 Supabase가 수행합니다.
    if (!result) {
      throw new Error('앱의 카카오 로그인 응답이 없습니다.')
    }

    if (typeof result.idToken !== 'string' || !result.idToken || result.idToken.length > 32768) {
      throw new Error('앱의 카카오 ID 토큰을 확인하지 못했습니다.')
    }

    if (typeof result.accessToken !== 'string' || !result.accessToken || result.accessToken.length > 16384) {
      throw new Error('앱의 카카오 로그인 응답을 확인하지 못했습니다.')
    }
    
    // 4. 웹의 auth.api.ts가 Supabase 로그인에 사용할 값만 반환합니다.
    return { idToken: result.idToken, accessToken: result.accessToken, nonce }
  },

  /** 앱에 짧은 햅틱을 요청합니다. 이 호출에는 앱 응답을 기다리는 단계가 없습니다. */
  triggerHaptic(): void {
    try {
      // 앱의 onMessage가 이 문자열을 확인하고 실제 햅틱을 실행합니다.
      sendMessageToApp({ type: 'HAPTIC_TAP' })
    } catch {
      // 햅틱 전송에 실패해도 금액 입력은 계속합니다.
    }
  },
}
