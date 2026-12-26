import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { getAuthErrorMessage, sign_in_with_kakao } from './auth.api'
import { isNativeApp } from '../../native/bridge'

/** 인트로의 이동/요청 상태를 UI와 분리합니다. */
export function useIntroPage() {
  const navigate = useNavigate()
  const [notice, set_notice] = useState('')
  const [login_error, set_login_error] = useState('')
  const [login_state, set_login_state] = useState<'idle' | 'redirecting'>('idle')
  const login_pending = useRef(false)
  async function login_kakao() {
    if (login_pending.current) return
    login_pending.current = true
    set_login_state('redirecting')
    set_notice('')
    set_login_error('')
    try {
      const result = await sign_in_with_kakao()
      // 인증 이후 회원 조회·최초 프로필 생성·달력 이동은 기존 콜백 화면을 재사용합니다.
      if (result === 'native') navigate('/auth/callback', { replace: true })
    } catch (error) {
      if (isNativeApp()) {
        const cancelled = error instanceof Error && error.message === '앱 요청이 취소되었습니다.'
        set_login_error(cancelled ? '카카오 로그인이 취소되었습니다.' : '로그인에 실패했습니다. 다시 시도해주세요.')
      } else {
        set_notice(getAuthErrorMessage(error))
      }
      set_login_state('idle')
      login_pending.current = false
    }
  }
  return { notice, login_error, login_state, login_kakao,
    close_login_error: () => set_login_error(''),
    show_login_notice: () => set_notice('Apple 로그인은 이후 단계에서 연결합니다.'),
    show_preview_notice: () => navigate('/preview/calendar'),
    move_to_id_login: () => navigate('/auth/id'),
    show_policy_notice: () => set_notice('약관 문서는 공개 배포 전에 연결합니다.'),
  }
}
