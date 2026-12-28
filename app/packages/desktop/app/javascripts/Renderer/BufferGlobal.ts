import { Buffer as NodeBuffer } from 'buffer/'

/**
 * Runs before other imports so @electron/remote and the desktop bridge see a
 * Buffer in the preload's isolated world, where the page-level polyfill is not
 * visible.
 */
;(globalThis as unknown as { Buffer: typeof NodeBuffer }).Buffer = NodeBuffer
