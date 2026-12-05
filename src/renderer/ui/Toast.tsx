import type { JSX } from 'react'
import type { ToastRequest } from '../../shared/ipc'
import { Logo } from './Logo'

/** Rendered alone in the small bottom-right notification window. */
export function Toast({ req }: { req: ToastRequest }): JSX.Element {
  return (
    <div className="toast" onClick={() => req.roomId && window.papote.toastClick(req.roomId)}>
      <div className="toast-bar"><Logo size={14} /> Papote</div>
      <div className="toast-body">
        <b>{req.title}</b>
        <div>{req.body}</div>
      </div>
    </div>
  )
}
