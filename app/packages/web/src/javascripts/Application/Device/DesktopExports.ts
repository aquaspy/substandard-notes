import { Environment } from '@standardnotes/snjs'
import { WebOrDesktopDevice } from './WebOrDesktopDevice'

/**
 * Runtime values the desktop renderer needs from the web bundle.
 *
 * The desktop renderer bundle (renderer.js) must not embed a second copy of
 * snjs/libsodium: web/app.js already carries them, so App.tsx exposes these
 * values on window.__desktopExports when running on desktop, before
 * renderer.js evaluates. DesktopDevice.ts then extends the shared
 * WebOrDesktopDevice class through this interface using only type-only
 * imports, which keeps the renderer bundle small.
 *
 * This module is only ever imported with `import type`, so it emits no
 * runtime code of its own.
 */
export interface DesktopExports {
  WebOrDesktopDevice: typeof WebOrDesktopDevice
  Environment: typeof Environment
}

declare global {
  interface Window {
    __desktopExports?: DesktopExports
  }
}
