# 웹 → 앱 기능 연동

## 1. 웹 → 앱 호출 방식

현재 앱은 `App.tsx`의 WebView `ref`를 이용해 결과가 필요한 기능에 공통 `reply`를 연결한다. 햅틱은 응답을 기다리지 않는다. 응답은 호출한 페이지와 대기 중인 요청 ID가 일치할 때 전달된다.

응답이 필요한 로그인 예제는 [iOS 카카오톡 로그인 적용 코드](KAKAO_LOGIN_IOS.md)를 참고한다.

응답이 필요한 기능은 공통 `reply(id, result, type)`를 사용한다. 카카오·푸시처럼 SDK 호출과 오류 처리가 있는 기능은 `src/native/`에 두고 브릿지에서는 `type` 분기만 추가한다.

**푸시 예제:** 웹이 `PUSH_REGISTER`(알림 ON, 권한 요청 가능) 또는 `PUSH_SYNC_TOKEN`(로그인 후 동기화, 권한 팝업 없음)을 `{type, id}`로 보낸다. 앱은 `appPush.ts`에서 권한을 확인하고 FCM `getToken()`으로 현재 토큰을 가져온 뒤 `{type, id, success:true, data:{permission:'granted', token}}`을 돌려준다. 권한 거부 시 `error:'PERMISSION_DENIED'`를 반환한다. 웹은 `__ymoneyPushV1`, 브릿지 준비 상태, 로그인 사용자, 알림 ON 상태를 확인한 뒤 토큰을 서버에 저장한다. 일반 브라우저와 구버전 앱에서는 앱 푸시 등록을 건너뛴다. 앱 코드는 서버 DB를 직접 수정하지 않는다.

**앱 설치 준비:** `app/`에서 `npm install @react-native-firebase/app @react-native-firebase/messaging`. iOS는 Firebase에 현재 Bundle ID로 앱을 등록하고 `GoogleService-Info.plist`, `AppDelegate.swift`의 Firebase 초기화, `Podfile`의 동적 프레임워크, Xcode의 Push Notifications/Background Modes, Firebase의 APNs 키가 필요하다. 설정 후 `app/ios/`에서 `bundle exec pod install`. 로컬 iOS 설정은 적용했으며 FCM 토큰과 실제 발송은 실기기 검증 전이다. [React Native Firebase iOS 설정](https://rnfirebase.io/messaging/usage/ios-setup).

현재 Firebase SDK의 `getToken`·`hasPermission`·`requestPermission`은 동작하지만 최신 버전에서 폐기 예정으로 표시된다. 향후 Installation ID 전환 시 이 파일의 토큰 함수와 서버 발송 규약을 함께 바꾼다.

**흐름:** 웹 객체 → JSON 문자열 → WebView `onMessage` → 앱 함수.

**로딩 완료 신호:** 웹의 로그인 상태 확인이 끝나면 `{type:'WEB_READY'}`를 보낸다. 앱은 WebView를 시작부터 GIF 뒤에 띄우고 이 신호가 오면 GIF를 숨긴다. 현재 웹에는 호출이 없어 앱이 임시로 1.5초 뒤 GIF를 숨긴다. 이 임시 타이머를 유지하면 느린 로그인 화면이 보일 수 있으므로 웹 연동 시 제거한다.

**웹 `src/native/postToApp.ts`** — 기존 함수가 있다면 재사용한다. 일반 브라우저에서는 앱 호출만 생략한다.

```ts
type NativeWindow = Window & {
  ReactNativeWebView?: { postMessage: (data: string) => void };
};

export function postToApp(message: { type: string }): void {
  if (typeof window === 'undefined') return;
  const bridge = (window as NativeWindow).ReactNativeWebView;
  if (typeof bridge?.postMessage !== 'function') return;

  try {
    bridge.postMessage(JSON.stringify(message));
  } catch {
    // 앱 호출 실패가 웹의 입력 처리를 막지 않도록 한다.
  }
}
```

**앱 `App.tsx`** — import를 추가하고 기존 WebView에 `onMessage`를 연결한다. 수신 함수는 2번에서 작성한다.

```tsx
import { handleWebMessage } from './src/bridge/handleWebMessage';

// 기존 WebView를 아래 형태로 연결한다. 다른 화면·설정은 유지한다.
<WebView
  source={{ uri: 'https://ymoney.vercel.app/' }}
  style={{ flex: 1 }}
  onMessage={({ nativeEvent }) => {
    handleWebMessage(nativeEvent.data, nativeEvent.url);
  }}
/>
```

`data`는 웹이 보낸 문자열, `url`은 WebView 이벤트의 문서 주소다. `onMessage`를 등록해야 웹의 `ReactNativeWebView.postMessage`가 제공된다.

## 2. 햅틱 기능

**설치** — React Native 프로젝트 루트에서 실행한다. 웹에는 설치하지 않는다.

```bash
npm install react-native-haptic-feedback
cd ios
bundle exec pod install
cd ..
```

Bundler 의존성이 없다면 프로젝트 루트에서 `bundle install`을 먼저 실행한다.

**앱 `src/bridge/handleWebMessage.ts`** — 메시지를 검사하고 가벼운 햅틱을 실행한다. 별도 native 파일은 필요 없다.

```ts
import { trigger } from 'react-native-haptic-feedback';

const WEB_ORIGIN = 'https://ymoney.vercel.app';

export function handleWebMessage(data: string, url: string): void {
  try {
    if (new URL(url).origin !== WEB_ORIGIN || data.length > 1024) return;

    const message: unknown = JSON.parse(data);
    if (typeof message !== 'object' || message === null
        || Array.isArray(message)) return;

    if ('type' in message && message.type === 'HAPTIC_TAP') {
      // 숫자 키를 눌렀을 때 가벼운 햅틱을 요청한다.
      trigger('impactLight', {
        // 일반 진동 대체 옵션이며, 햅틱 자체를 끄는 옵션은 아니다.
        // 설치된 3.0.0의 iOS trigger()에서는 이 값이 실제 동작을 바꾸지 않는다.
        enableVibrateFallback: false,
        // Android: 시스템의 햅틱 끄기 설정을 무시할지 여부. false는 사용자 설정 존중.
        ignoreAndroidSystemSettings: false,
      });
    }
  } catch {
    // 잘못된 메시지나 햅틱 실패로 앱이 중단되지 않도록 한다.
  }
}
```

**웹 호출** — 숫자 키의 기존 입력 처리에서 한 번 호출한다. 숫자 계산은 웹이 계속 담당한다.

```ts
postToApp({ type: 'HAPTIC_TAP' });
```

**다른 서비스 적용:** WebView URL과 `WEB_ORIGIN`을 같은 서비스 주소로 바꾸고, 웹·앱의 `type`을 일치시킨다. 수정한 웹이 해당 URL에 반영되어 있어야 한다.

**확인:** `ios/앱이름.xcworkspace`를 열어 실제 iPhone으로 재빌드한다. 앱에서는 키를 누를 때 햅틱, 일반 브라우저에서는 입력만 동작하면 된다. 전송 성공이 실제 햅틱 발생을 보장하지는 않는다.
