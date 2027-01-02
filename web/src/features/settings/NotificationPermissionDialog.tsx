import { useLayoutEffect, useRef } from 'react'
import './NotificationPermissionDialog.css'

export default function NotificationPermissionDialog({ on_decision }: { on_decision: (allow: boolean) => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])

  return <dialog ref={dialog} className="notification-permission-dialog" aria-labelledby="notification-permission-title"
    aria-describedby="notification-permission-description" onCancel={event => {
      event.preventDefault()
      on_decision(false)
    }}>
    <div className="notification-permission-bell" aria-hidden="true"><span /></div>
    <h2 id="notification-permission-title">기록 알림을 받을까요?</h2>
    <p id="notification-permission-description">선택한 기록 알림을 받으려면<br />이 기기의 알림 권한을 허용해 주세요.</p>
    <div className="notification-permission-actions">
      <button type="button" onClick={() => on_decision(false)}>취소</button>
      <button type="button" onClick={() => on_decision(true)}>허용</button>
    </div>
  </dialog>
}
