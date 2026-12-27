import { Platform } from 'react-native'
import { trigger } from 'react-native-haptic-feedback'
import type { WebView } from 'react-native-webview'
import { handleKakaoLogin } from '../native/kakaoLogin'
import { handleAppPush } from '../native/appPush'

export const WEB_ORIGIN = 'https://ymoney.vercel.app'

// 웹은 이 표시로 설치된 앱이 해당 브릿지 기능을 지원하는지 확인한다.
export const bridgeInitScript = Platform.OS === 'ios'
  ? `if (location.origin === ${JSON.stringify(WEB_ORIGIN)}) {
       window.__ymoneyKakaoLoginV1 = true;
       window.__ymoneyPushV1 = true;
     } true;`
  : undefined

// App.tsx가 전달하는 응답 함수다. 요청 ID로 웹이 결과를 연결한다.
export type BridgeReply = (
    id: string,
    result: Record<string, unknown>,
    type?: 'KAKAO_LOGIN' | 'PUSH_REGISTER' | 'PUSH_SYNC_TOKEN',
) => void

export function createBridgeReply(webView: WebView<object> | null, requestUrl: string): BridgeReply {
    return (id, result, type = 'KAKAO_LOGIN') => {
        // OS 작업이 끝났을 때 같은 페이지가 같은 요청 ID를 기다리는 경우에만 전달한다.
        // 웹 bridge.ts는 이 함수로 {type, id, success, data/error} 응답을 받는다.
        const response = result.status === 'ok'
            ? { type, id, success: true,
                data: type === 'KAKAO_LOGIN'
                    ? { idToken: result.idToken, accessToken: result.accessToken }
                    : { permission: result.permission, token: result.token } }
            : { type, id, success: false,
                // 권한 거부는 웹이 알림 ON을 보류하고 설정 안내를 보여줄 수 있게 구분한다.
                error: result.status === 'cancelled' ? 'CANCELLED'
                    : result.status === 'permission_denied' ? 'PERMISSION_DENIED'
                    : result.status === 'unavailable' ? 'UNAVAILABLE' : 'FAILED' }
        webView?.injectJavaScript(`
            (() => {
                if (
                    location.origin !== ${JSON.stringify(WEB_ORIGIN)} ||
                    location.href !== ${JSON.stringify(requestUrl)} ||
                    typeof window.receiveFromApp !== 'function'
                ) return;

                window.receiveFromApp(${JSON.stringify(response)});
            })();
            true;
        `)
    }
}

export function handleWebMessage(
    data: string,
    url: string,
    reply: BridgeReply,
    onAppReady?: () => void,
): void {

    try {
        // 현재 운영하는 웹주소와 일치하는 메시지만 처리
        const page = new URL(url)
        if (page.origin !== WEB_ORIGIN || data.length > 1024) {
            return;
        }

        // 웹의 postMessage는 문자열을 보내므로 JSON을 객체로 바꾼다.
        const message = JSON.parse(data);

        if (message?.type === 'WEB_READY') {
            // 웹의 로그인 상태 확인이 끝나면 App.tsx의 스플래시를 숨긴다.
            onAppReady?.()
            return
        }

        // 웹의 callApp.triggerHaptic() 호출에 대한 처리
        if (message?.type === 'HAPTIC_TAP') {
            trigger('impactMedium', {enableVibrateFallback: false})
        }

        if (message?.type === 'KAKAO_LOGIN') {
            // 카카오 전용 검사, SDK 호출, 응답 생성을 native 함수에 맡긴다.
            handleKakaoLogin(message, page.pathname, reply)
        }

        if (message?.type === 'PUSH_REGISTER' || message?.type === 'PUSH_SYNC_TOKEN') {
            // 권한 확인·요청과 FCM 토큰 처리는 native/appPush.ts에 맡긴다.
            handleAppPush(message.type, message, reply)
        }
    } catch {
        // JSON이 잘못됬거나 햅틱 실행에 실패해도 웹 입력은 계속
    }
}
