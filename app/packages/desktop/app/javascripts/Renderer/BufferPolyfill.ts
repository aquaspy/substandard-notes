import { Buffer as NodeBuffer } from 'buffer/'

/**
 * Electron 45 no longer exposes a Buffer global in a sandboxed renderer.
 * The web app uses Buffer for base64 helpers, so provide the browser
 * implementation before app.js runs. This keeps nodeIntegration disabled.
 */
;(window as unknown as { Buffer: typeof NodeBuffer }).Buffer = NodeBuffer
