// 웹 → 앱: 앱에 기능 실행을 요청하는 메시지입니다.
// 햅틱은 type만, 결과를 받을 요청은 id/data도 보냅니다.
type RequestMessage = {
  type: string // 앱에서 실행할 기능 이름입니다. 예: KAKAO_LOGIN
  id?: string // 응답이 필요한 요청에만 붙이는 요청번호입니다.
  data?: Record<string, unknown> // 앱 기능에 전달할 입력값입니다.
}
// 앱 → 웹: 앱에서 실행한 결과를 웹으로 돌려주는 메시지입니다.
// data의 구체적인 내용은 features.ts에서 기능에 맞게 확인합니다.
type ResultMessage = {
  type: string // 요청받은 기능 이름을 그대로 돌려줍니다.
  id: string // 웹이 보낸 요청번호를 그대로 돌려줍니다.
  success: boolean // 앱 기능 실행의 성공 여부입니다.
  data?: unknown // 성공 결과입니다. 기능마다 형태가 달라 여기서는 unknown입니다.
  error?: string // 실패 원인 구분값입니다. 예: CANCELLED
}
type NativeWindow = Window & {
  // RN이 제공하는 웹 → 앱 전송 기능입니다.
  ReactNativeWebView?: { postMessage: (message: string) => void }
  // 우리가 등록하는 앱 → 웹 수신 함수입니다. RN은 이 이름으로 결과를 전달합니다.
  receiveFromApp?: (result: ResultMessage) => void
  __ymoneyPushV1?: boolean
}
type PendingRequest = {
  id: string
  type: string
  resolve: (data: unknown) => void // 수신 성공 시 기다리던 await에 결과를 전달합니다.
  reject: (error: Error) => void // 수신 실패 시 기다리던 await에 오류를 전달합니다.
}

// 결과를 기다리는 요청은 하나만 보관합니다. null이면 대기 중인 요청이 없습니다.
let pending_request: PendingRequest | null = null
let response_timer: ReturnType<typeof setTimeout> | undefined

/** RN WebView 안인지 확인합니다. */
export function isNativeApp(): boolean {
  if (typeof window === 'undefined') return false
  const native_window = window as NativeWindow
  return typeof native_window.ReactNativeWebView?.postMessage === 'function'
}

export function supportsNativePush(): boolean {
  return isNativeApp() && (window as NativeWindow).__ymoneyPushV1 === true
}

export class PushPermissionDeniedError extends Error {}

/** 웹 → 앱: 메시지를 전송합니다. 햅틱은 이 함수만 사용합니다. */
export function sendMessageToApp(message: RequestMessage): void {
  if (!isNativeApp()) return
  const native_window = window as NativeWindow
  native_window.ReactNativeWebView!.postMessage(JSON.stringify(message))
}

/** 응답 대기가 끝나면 타이머·수신 함수·화면 이탈 이벤트를 정리합니다. */
function stopWaitingForAppResult(): void {
  clearTimeout(response_timer)
  response_timer = undefined
  pending_request = null
  delete (window as NativeWindow).receiveFromApp
  window.removeEventListener('pagehide', cancelWaitingForAppResult)
}

/** 전송 실패·취소·시간 초과를 호출한 화면에 오류로 돌려줍니다. */
function rejectAppResult(message: string): void {
  const request = pending_request
  if (!request) return
  stopWaitingForAppResult()
  request.reject(new Error(message))
}

function cancelWaitingForAppResult(): void {
  rejectAppResult('앱 요청이 취소되었습니다.')
}

function handleAppResponseTimeout(): void {
  rejectAppResult('앱의 응답을 받지 못했습니다. 다시 시도해주세요.')
}

/** 앱 → 웹: 현재 요청의 결과를 받아 성공/취소/실패를 명시적으로 구분합니다. */
function receiveMessageFromApp(result: ResultMessage): void {
  const request = pending_request
  if (!request || !result) return
  if (result.type !== request.type || result.id !== request.id) return
  if (typeof result.success !== 'boolean') return

  stopWaitingForAppResult()
  if (result.success) {
    request.resolve(result.data)
    return
  }
  if (result.error === 'CANCELLED') {
    request.reject(new Error('앱 요청이 취소되었습니다.'))
    return
  }
  if ((request.type === 'PUSH_REGISTER' || request.type === 'PUSH_SYNC_TOKEN') && result.error === 'PERMISSION_DENIED') {
    request.reject(new PushPermissionDeniedError('iPhone 설정에서 가계부 톡톡의 알림을 허용한 뒤 다시 시도해주세요.'))
    return
  }
  request.reject(new Error('앱 요청을 완료하지 못했습니다. 다시 시도해주세요.'))
}

/** 앱의 즉시 응답을 놓치지 않도록 전송 전에 수신 함수를 연결합니다. */
function startWaitingForAppResult(timeout_ms: number): void {
  const native_window = window as NativeWindow
  native_window.receiveFromApp = receiveMessageFromApp
  window.addEventListener('pagehide', cancelWaitingForAppResult)
  response_timer = setTimeout(handleAppResponseTimeout, timeout_ms)
}

/** 웹 → 앱 요청 → 앱 결과 반환까지의 순서만 담당합니다. */
export async function sendMessageToAppAndWaitForResult(type: string, data: Record<string, unknown> | undefined, timeout_ms: number): Promise<unknown> {
  // 1. 앱 통신이 가능하고 다른 요청이 대기 중이지 않은지 확인합니다.
  if (!isNativeApp()) throw new Error('앱에서 이용할 수 있는 기능입니다.')
  if (pending_request) throw new Error('진행 중인 앱 요청이 있습니다. 잠시 기다려주세요.')

  // 2. 이번 통신의 요청번호를 만듭니다. 기기 UUID가 아니며 DB에 저장하지 않습니다.
  const id = crypto.randomUUID()
  // resolve는 성공 결과, reject는 오류를 이 Promise의 호출자에게 전달하는 함수입니다.
  const resultPromise = new Promise<unknown>((resolve, reject) => {
    pending_request = { id, type, resolve, reject }
  })

  // 3. 앱이 결과를 보낼 수 있도록 receiveFromApp 수신 함수부터 연결합니다.
  startWaitingForAppResult(timeout_ms)
  
  // 4. 실제 메시지를 전송합니다. 앱은 type으로 기능을 구분합니다.
  try {
    sendMessageToApp({ type, id, data })
  } catch {
    rejectAppResult('앱에 요청을 보내지 못했습니다.')
  }
  // 5. 앱의 결과가 올 때까지 기다리는 Promise를 반환합니다.
  // receiveMessageFromApp에서 resolve(data)를 실행하면 호출자의 await가 끝납니다.
  return resultPromise
}
