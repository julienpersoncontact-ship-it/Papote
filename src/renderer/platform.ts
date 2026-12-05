import type { PapoteApi } from '../shared/ipc'

declare global {
  interface Window {
    papote: PapoteApi & { toastClick(roomId: string): void }
    /** Set by the web version (src/web/install.ts) before anything else runs. */
    papoteWeb?: boolean
  }
}

/** The preload bridge (desktop) or its browser stand-in (web). Conversation windows share the opener's JS context. */
export const papote = window.papote

/** True in the web version (phone, tablet, browser); false in the Windows app. */
export const IS_WEB = window.papoteWeb === true
