# 카카오톡 로그인 적용 순서

> 현재 웹 코드의 통신 형식: 웹은 `{ type: 'KAKAO_LOGIN', id, data: { nonce: 해시값 } }`을 보내고, 앱은 `window.receiveFromApp({ type: 'KAKAO_LOGIN', id, success, data 또는 error })`를 호출한다. 아래의 초기 예제보다 실제 `App.tsx`와 `src/bridge/`, `src/native/` 코드가 우선한다.

카카오톡 복귀와 토큰 발급은 실기기에서 확인했다. 개발 중 추가한 진단 팝업과 복귀 URL 로그는 제거했다. 웹의 Supabase 로그인 완료는 사용자가 확인했다.
카카오 SDK가 취소(`Cancelled`) 또는 동의 거절(`AccessDenied`)을 반환하면 앱은 웹에 `error: 'CANCELLED'`를 보내 취소 알림을 띄운다. 다른 오류는 `FAILED`로 보낸다.

인트로에서 카카오로 로그인·가입하는 예제입니다. **오늘 Mac에서 작업한다면 1번만 펼쳐 보세요.**

## 1. Mac에서 앱 코드 적용

1. 기존 웹과 같은 Kakao Developers 앱의 **[앱] → [플랫폼 키] → [네이티브 앱 키] → [iOS 앱 정보]**에 번들 ID `com.honeykitlab.ymoney`를 등록하고 OpenID Connect를 켭니다. `KOE009 / IOS bundleId validation failed`는 여기의 번들 ID 또는 사용 중인 네이티브 앱 키가 맞지 않을 때 확인한다.

2. React Native의 `app/`에서 SDK를 설치합니다.

   ```bash
   npm install @react-native-kakao/core @react-native-kakao/user
   cd ios
   bundle exec pod install
   ```

3. 아래 파일을 순서대로 적용합니다. `NATIVE_APP_KEY` 두 곳에는 같은 네이티브 앱 키를 넣습니다.

<details>
<summary>① Info.plist · 카카오톡 실행 및 복귀 주소 등록</summary>

**앱 `ios/app/Info.plist`**의 루트 dict에 추가한다. `NATIVE_APP_KEY`는 실제 키로 바꾼다. 같은 키가 이미 있으면 배열에 합친다.

```xml
<!-- 카카오톡을 열 수 있는지 iOS에 조회한다. -->
<key>LSApplicationQueriesSchemes</key>
<array>
  <string>kakaokompassauth</string>
</array>
<!-- 인증 후 카카오톡이 실행할 우리 앱의 복귀 주소다. -->
<key>CFBundleURLTypes</key>
<array>
  <dict>
    <key>CFBundleURLSchemes</key>
    <array>
      <string>kakaoNATIVE_APP_KEY</string>
    </array>
  </dict>
</array>
```

</details>

<details>
<summary>② SceneDelegate.swift · 복귀 URL을 Kakao SDK로 전달</summary>

**앱 `ios/app/SceneDelegate.swift`**의 import 목록에 `import RNCKakaoUser`를 추가하고, 기존 `scene(_:openURLContexts:)`를 아래로 교체한다. 설치된 패키지가 제공하는 `RNCKakaoUserUtil`로 인증 복귀 URL을 전달한다.

```swift
func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
  // 카카오 인증 결과는 SDK가 처리하고 나머지는 기존 RN 딥링크로 전달한다.
  let remaining = URLContexts.filter { context in
    if RNCKakaoUserUtil.isKakaoTalkLoginUrl(context.url) {
      _ = RNCKakaoUserUtil.handleOpen(context.url)
      return false
    }
    return true
  }
  if !remaining.isEmpty {
    RCTLinkingManager.scene(scene, openURLContexts: Set(remaining))
  }
}
```

[React Native Kakao iOS 설정](https://rnkakao.mjstudio.net/en/docs/install-ios) · [Kakao 공식 SceneDelegate 예제](https://developers.kakao.com/docs/en/kakaologin/ios)

</details>

<details>
<summary>③ src/native/kakaoLogin.ts · 카카오 SDK 호출</summary>

**앱 `src/native/kakaoLogin.ts` 신규 생성.** 지원 플랫폼과 카카오 인증 값의 형식을 확인한 뒤 SDK를 호출한다.

```ts
import { Platform } from 'react-native'
import { initializeKakaoSDK } from '@react-native-kakao/core'
import { isKakaoTalkLoginAvailable, login } from '@react-native-kakao/user'

type KakaoResult =
  | { status: 'ok'; idToken: string; accessToken: string }
  | { status: 'unavailable' | 'failed' }

let initialized = false
let busy = false

export async function loginWithKakaoTalk(nonceHash: unknown): Promise<KakaoResult> {
  if (Platform.OS !== 'ios') return { status: 'unavailable' }

  // SHA-256 해시는 16진수 64자리다. 형식이 다르면 SDK를 호출하지 않는다.
  if (typeof nonceHash !== 'string' || !/^[0-9a-f]{64}$/.test(nonceHash)) {
    return { status: 'failed' }
  }

  if (busy) return { status: 'failed' }
  busy = true
  try {
    if (!initialized) {
      await initializeKakaoSDK('NATIVE_APP_KEY')
      initialized = true
    }
    if (!(await isKakaoTalkLoginAvailable())) return { status: 'unavailable' }

    // 카카오톡을 우선 열고 검증용 해시를 ID 토큰의 nonce에 담는다.
    const { idToken, accessToken } = await login({ nonce: nonceHash })
    return idToken && accessToken
      ? { status: 'ok', idToken, accessToken }
      : { status: 'failed' }
  } catch {
    // 취소나 실패는 자동으로 다른 인증을 시작하지 않고 화면에 알린다.
    return { status: 'failed' }
  } finally {
    busy = false
  }
}
```

</details>

<details>
<summary>④ handleWebMessage.ts · 기존 햅틱 옆에 KAKAO_LOGIN 추가</summary>

**앱 `src/bridge/handleWebMessage.ts` 전체 교체.** 메시지의 출처와 형식을 확인한 뒤 기능 함수에 전달한다. `reply`는 앱에서 결과를 보내는 공통 인자다. 응답이 필요한 기능을 나중에 추가할 때 같은 인자를 재사용한다.

```ts
import { trigger } from 'react-native-haptic-feedback'
import { loginWithKakaoTalk } from '../native/kakaoLogin'

export const WEB_ORIGIN = 'https://ymoney.vercel.app'

// 인증처럼 결과가 필요한 명령이 함께 사용하는 응답 함수다.
type BridgeReply = (id: string, result: Record<string, unknown>) => void

export function handleWebMessage(
  data: string,
  url: string,
  reply?: BridgeReply,
): void {
  try {
    const page = new URL(url)
    if (page.origin !== WEB_ORIGIN || data.length > 1024) return
    const message = JSON.parse(data)
    if (message?.type === 'HAPTIC_TAP') {
      trigger('impactMedium', { enableVibrateFallback: false })
      return
    }
    // 이전 App.tsx에서도 햅틱은 동작한다. 로그인은 응답 연결 후 시작한다.
    if (message?.type !== 'KAKAO_LOGIN' || page.pathname !== '/auth' || !reply) return
    const { id, nonceHash } = message
    // 웹이 어떤 요청의 응답인지 찾는 데 쓰는 ID다.
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)) return

    void loginWithKakaoTalk(nonceHash).then(result => reply(id, result))
  } catch {
    // 잘못된 URL 또는 JSON은 무시한다.
  }
}
```

</details>

<details>
<summary>⑤ App.tsx · WebView에서 요청을 받고 결과를 돌려주기</summary>

**앱 `App.tsx` 부분 수정.** React import에 `useRef`, React Native import에 `Platform`을 추가한다. 기존 브릿지 import에 `WEB_ORIGIN`도 추가한다. `App()` 안에서 스플래시 조건문보다 앞에 아래를 넣는다.

```tsx
const webViewRef = useRef<WebView>(null)
```

기존 WebView 태그를 아래로 교체한다.

```tsx
<WebView
  ref={webViewRef}
  source={{ uri: WEB_ORIGIN + '/' }}
  style={{ flex: 1 }}
  injectedJavaScriptBeforeContentLoaded={
    Platform.OS === 'ios'
      ? 'window.__ymoneyKakaoLoginV1 = true; true;'
      : undefined
  }
  injectedJavaScriptBeforeContentLoadedForMainFrameOnly
  onMessage={({ nativeEvent }) => {
    handleWebMessage(nativeEvent.data, nativeEvent.url, (id, result) => {
      // 요청을 보낸 페이지에서 같은 ID를 기다릴 때만 응답을 전달한다.
      const payload = JSON.stringify({ id, ...result })
      webViewRef.current?.injectJavaScript(
        `(() => {
          if (location.origin !== ${JSON.stringify(WEB_ORIGIN)}
            || location.href !== ${JSON.stringify(nativeEvent.url)}
            || window.__ymoneyPendingBridgeId !== ${JSON.stringify(id)}) return;
          window.dispatchEvent(new CustomEvent('ymoney:bridge-result', {
            detail: ${payload}
          }));
        })(); true;`,
      )
    })
  }}
/>
```

</details>

## 2. Windows에서 웹 코드 적용

지원하는 앱에서만 `KAKAO_LOGIN`을 보내고 응답으로 Supabase 세션을 만듭니다. 웹 브라우저·구버전 앱·카카오톡 미설치 기기는 기존 웹 OAuth를 사용합니다.

<details>
<summary>웹 파일 3개 · 전송 함수, 앱 응답 처리, 기존 로그인 함수</summary>

**웹 `web/src/native/bridge.ts`**의 기존 전송 함수 선언 한 줄만 바꾼다. 제네릭으로 기존 햅틱 메시지와 새 요청의 추가 필드를 모두 받는다.

```ts
export function postToApp<T extends { type: string }>(message: T): void {
```

**웹 `web/src/native/kakaoLogin.ts` 신규 생성.**

```ts
import { postToApp } from './bridge'

type NativeWindow = Window & {
  ReactNativeWebView?: { postMessage: (message: string) => void }
  __ymoneyKakaoLoginV1?: boolean
  __ymoneyPendingBridgeId?: string
}

export async function requestNativeKakaoLogin() {
  const page = window as NativeWindow
  // 브릿지와 iOS 앱의 기능 표시가 모두 있으면 네이티브 경로를 사용한다.
  if (typeof page.ReactNativeWebView?.postMessage !== 'function'
    || page.__ymoneyKakaoLoginV1 !== true) return null

  const id = crypto.randomUUID()
  const nonce = crypto.randomUUID()
  // Kakao에는 SHA-256 해시를 보내고 Supabase에는 검증용 원문을 보낸다.
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(nonce))
  const nonceHash = Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('')

  type Credentials = { token: string; access_token: string; nonce: string }
  return new Promise<Credentials | null>((resolve, reject) => {
    function cleanup() {
      window.clearTimeout(timer)
      window.removeEventListener('ymoney:bridge-result', onResult)
      if (page.__ymoneyPendingBridgeId === id) delete page.__ymoneyPendingBridgeId
    }

    function onResult(event: Event) {
      const result = (event as CustomEvent).detail
      if (result?.id !== id) return
      cleanup()
      if (result.status === 'unavailable') return resolve(null)
      if (result.status === 'ok' && typeof result.idToken === 'string'
        && typeof result.accessToken === 'string') {
        resolve({ token: result.idToken, access_token: result.accessToken, nonce })
        return
      }
      reject(new Error('카카오 인증이 취소되었거나 완료되지 않았습니다. 다시 시도해주세요.'))
    }

    const timer = window.setTimeout(() => {
      cleanup()
      reject(new Error('카카오 인증 응답 시간이 초과됐습니다. 다시 시도해주세요.'))
    }, 120_000)

    // 응답 리스너를 먼저 등록하고 요청 ID로 같은 문서의 응답만 받는다.
    page.__ymoneyPendingBridgeId = id
    window.addEventListener('ymoney:bridge-result', onResult)
    try {
      postToApp({ type: 'KAKAO_LOGIN', id, nonceHash })
    } catch {
      cleanup()
      reject(new Error('앱에 카카오 로그인 요청을 보내지 못했습니다.'))
    }
  })
}
```

**웹 `web/src/features/auth/auth.api.ts`**의 import에 아래를 추가한다.

```ts
import { requestNativeKakaoLogin } from '../../native/kakaoLogin'
```

같은 파일의 `sign_in_with_kakao()`에서 `clear_withdrawal_intent()` 바로 다음에 아래를 추가한다. 그 아래 기존 `signInWithOAuth` 블록은 웹·구버전 앱·카카오톡 미설치 시 사용한다.

```ts
const native = await requestNativeKakaoLogin()
if (native) {
  // 기존 웹 클라이언트로 세션을 만들어 WebView의 로그인 상태를 이어간다.
  const { error } = await get_supabase_client().auth.signInWithIdToken({
    provider: 'kakao',
    ...native,
  })
  if (error) throw error

  // 기존 AuthCallback 화면이 세션, 사용자 프로필, 이동을 처리한다.
  window.location.assign('/auth/callback')
  return
}
```

[네이티브 SDK 로그인 옵션](https://rnkakao.mjstudio.net/en/docs/user/login) · [Supabase Kakao ID 토큰 로그인](https://supabase.com/docs/guides/auth/social-sign-in/auth-kakao#using-kakao-login-js-sdk)

</details>

## 3. 테스트 후 배포

테스트 Supabase에서 네이티브 앱 키도 허용되는지 먼저 확인합니다. 기존 웹용 REST API 키는 유지합니다.

그다음 실제 iPhone에서 **키패드 햅틱 → 카카오 로그인 → 앱 복귀 → 달력**을 확인합니다. 일반 브라우저의 기존 로그인도 확인합니다.

<details>
<summary>Supabase 키 설정과 상세 확인 항목</summary>

- 기존 웹과 **같은 Kakao Developers 앱**의 Native App Key에 iOS Bundle ID를 등록한다. 현재 Xcode 값은 `com.honeykitlab.ymoney`다. OpenID Connect를 켜고 이메일 동의 항목을 확인한다. 현재 YMoney는 신규 회원 프로필에 이메일이 필요하다.
- Supabase는 ID 토큰의 `aud`를 Kakao 공급자의 Client ID 목록과 비교한다. 테스트 환경에서 웹용 REST API 키를 첫 번째로 유지하고, 네이티브 토큰의 audience인 Native App Key도 허용되는지 확인한다. 목록을 받는 설정이라면 `REST_API_KEY,NATIVE_APP_KEY` 순서다. GoTrue의 웹 Kakao OAuth는 첫 항목을 사용한다. 호스팅 설정 화면에서 목록을 받을 수 있는지 이 작업에서 확인하지 않았다. 단일 값만 받거나 네이티브 인증이 `Unacceptable audience`로 실패하면 운영 키를 교체하기 전에 테스트 프로젝트에서 해결한다.
- 기존 REST Client Secret과 웹 콜백은 그대로 사용한다. RN 초기화에는 Native App Key만 넣는다.

[Kakao 앱 설정](https://developers.kakao.com/docs/en/app-setting/app) · [Supabase Kakao 설정](https://supabase.com/docs/guides/auth/social-sign-in/auth-kakao) · [GoTrue Kakao OAuth](https://github.com/supabase/auth/blob/master/internal/api/provider/kakao.go) · [GoTrue ID 토큰 검증](https://github.com/supabase/auth/blob/master/internal/api/token_oidc.go)

Xcode에서 `app.xcworkspace`로 실제 iPhone을 빌드하고, WebView가 여는 HTTPS 주소에 수정한 웹을 제공한다. 검증용 주소를 쓸 때는 `WEB_ORIGIN`도 같은 origin으로 맞춘다.

- 일반 브라우저와 구버전 앱에서 기존 OAuth를 확인한다.
- 실기기에서 카카오톡 실행 → 동의 → 앱 복귀 → 달력 진입을 확인한다. 기존 웹 카카오 계정과 같은 Supabase 사용자 ID인지 검증한다.
- 취소·미설치·응답 시간 초과를 확인한다. 인증 도중 앱이 종료되면 재실행 후 다시 시도한다.
- 승인한 로그인 문서에서만 메시지를 처리한다. ID 토큰·액세스 토큰을 URL, 로그, 별도 브릿지 저장소에 넣지 않는다. WebView 로그인 문서에 외부 프레임을 두거나 임의 문서 이동을 허용한다면 프레임·탐색 정책도 출시 전 검증한다.

위 예제는 적용 순서 참고용이다. 현재 동작은 실제 `App.tsx`, `src/bridge/`, `src/native/` 코드를 기준으로 확인한다.

</details>

<details>
<summary>로그인된 계정에 카카오를 추가하는 경우</summary>

이 경우 `signInWithIdToken()`을 호출하면 다른 사용자 세션으로 전환될 수 있다. 기존 사용자의 세션에서 Supabase 수동 연결을 사용한다. 웹은 `linkIdentity({ provider: 'kakao' })`, 앱 인증 결과는 `linkIdentity({ provider: 'kakao', token, access_token, nonce })` 경로다. 별도의 설정 화면과 로그인 유지·중복 연결 검증이 필요하다. 현재 저장소에서 확인한 작업 대상은 인트로 로그인이다. [Supabase Identity Linking](https://supabase.com/docs/guides/auth/auth-identity-linking)

</details>
