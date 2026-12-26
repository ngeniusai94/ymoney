import { useIntroPage } from './useIntroPage'

/**
 * 로그인 전에 사용할 인증 수단을 선택하는 인트로 화면입니다.
 * 카카오 인증과 아이디 인증, 둘러보기로 이동할 수 있습니다.
 */
function IntroPage() {
  const page = useIntroPage()

  return (
    <main className="intro-page">
      <section className="intro-content" aria-labelledby="service-title">
        <div className="intro-brand">
        <img className="intro-art" src="/app-icon.png" alt="노란색 바탕의 영수증 앱 아이콘" />
        <header className="intro-heading">
          <h1 id="service-title">가계부 톡톡</h1>
          <p>함께 쓰기가 가능한 공유 가계부</p>
        </header>
        </div>

        <div className="intro-actions">
          <button className="social-button kakao-button" type="button" disabled={page.login_state === 'redirecting'} onClick={() => void page.login_kakao()}>
            <svg className="kakao-logo" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 3C6.5 3 2 6.4 2 10.6c0 2.6 1.7 4.9 4.3 6.3L5.2 21l4.7-2.9c.7.1 1.4.2 2.1.2 5.5 0 10-3.4 10-7.7S17.5 3 12 3Z" /></svg>
            <span>카카오로 계속하기</span>
          </button>

          <div className="secondary-actions">
            <button type="button" onClick={page.move_to_id_login}>아이디 로그인</button>
            <span className="secondary-divider" aria-hidden="true" />
            <button type="button" onClick={page.show_preview_notice}>둘러보기</button>
          </div>

          <a className="privacy-link" href="https://honeykitlab.vercel.app/privacy/ymoney" target="_blank" rel="noopener noreferrer">개인정보처리방침</a>
        </div>

        <p className="intro-notice" role="status" aria-live="polite">{page.notice}</p>
      </section>
      {page.login_error && <div className="intro-login-error-backdrop">
        <div className="intro-login-error-dialog" role="alertdialog" aria-modal="true" aria-labelledby="login-error-title" aria-describedby="login-error-description">
          <h2 id="login-error-title">카카오 로그인</h2>
          <p id="login-error-description">{page.login_error}</p>
          <button type="button" autoFocus onClick={page.close_login_error}>확인</button>
        </div>
      </div>}
    </main>
  )
}

export default IntroPage
