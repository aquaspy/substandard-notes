import { NextFunction, Request, Response } from 'express'
import * as zlib from 'zlib'

/**
 * Response compression for sync/item payloads only.
 *
 * This is an ALLOWLIST, not a denylist. Only the routes below are ever
 * compressed:
 *   - POST /v1/items            (sync upload/download payloads)
 *   - GET  /v1/items/:uuid      (single item download)
 *   - POST /v1/items/:subpath   (e.g. check-integrity)
 *
 * Everything else is passed through untouched. In particular, the
 * following routes must NEVER be compressed because their responses carry
 * secrets or tokens, and compressing a secret-bearing response next to
 * attacker-influenced data enables BREACH-style compression oracles:
 *   - POST /v1/users                 (register; returns session + tokens)
 *   - POST /v1/users/sign_in         (sign-in; returns session + tokens)
 *   - /v1/users/* password/profile/session endpoints
 *   - /v1/sessions/*                 (session creation/refresh/revocation)
 *   - any route returning access/refresh tokens, API keys, or credentials
 * Tokens are high-value targets: an attacker who can influence reflected
 * content in the same response could guess token prefixes byte-by-byte
 * from compressed-length differences. Sync item payloads contain only
 * end-to-end-encrypted content and metadata, so they are safe to compress.
 *
 * Additional guards: responses that already carry Content-Encoding,
 * HEAD requests, and 204/304 (and other bodyless) statuses are never
 * compressed. Negotiation honors Accept-Encoding q-values, brotli is
 * preferred on ties, gzip is the fallback, and responses below
 * COMPRESSION_MINIMUM_BYTES stay identity (compression overhead and CPU
 * are not worth it, and small sync polls remain byte-identical).
 */

export const COMPRESSION_MINIMUM_BYTES = 1024

const COMPRESSIBLE_ROUTE = /^\/v1\/items(?:\/[^/]+)?$/
const COMPRESSIBLE_METHODS = new Set(['GET', 'POST'])

export type NegotiatedEncoding = 'br' | 'gzip' | null

export function isCompressibleRoute(method: string, path: string): boolean {
  return COMPRESSIBLE_METHODS.has(method) && COMPRESSIBLE_ROUTE.test(path)
}

function parseAcceptEncoding(header: string | undefined): Map<string, number> {
  const accepted = new Map<string, number>()
  if (!header) {
    return accepted
  }

  for (const part of header.split(',')) {
    const [tokenRaw, ...params] = part.split(';')
    const token = tokenRaw.trim().toLowerCase()
    if (!token) {
      continue
    }
    let q = 1
    for (const param of params) {
      const [keyRaw, valueRaw] = param.split('=')
      if (keyRaw.trim().toLowerCase() === 'q') {
        const parsed = Number.parseFloat(valueRaw)
        q = Number.isNaN(parsed) ? 0 : parsed
      }
    }
    accepted.set(token === 'x-gzip' ? 'gzip' : token, q)
  }

  return accepted
}

/**
 * Picks the response encoding for an Accept-Encoding header. Brotli is
 * preferred when its q-value ties or beats gzip; an explicit q=0 (or a
 * wildcard q=0 without a specific entry) refuses that encoding. Returns
 * null for identity.
 */
export function negotiateEncoding(header: string | undefined): NegotiatedEncoding {
  const accepted = parseAcceptEncoding(header)
  if (accepted.size === 0) {
    return null
  }

  const wildcard = accepted.get('*')
  const qualityOf = (token: string): number => accepted.get(token) ?? wildcard ?? 0
  const brotliQuality = qualityOf('br')
  const gzipQuality = qualityOf('gzip')

  if (brotliQuality > 0 && brotliQuality >= gzipQuality) {
    return 'br'
  }
  if (gzipQuality > 0) {
    return 'gzip'
  }

  return null
}

function appendVaryAcceptEncoding(response: Response): void {
  const existing = response.getHeader('Vary')
  if (existing === undefined) {
    response.setHeader('Vary', 'Accept-Encoding')
    return
  }

  const values = (Array.isArray(existing) ? existing.join(', ') : String(existing)).split(',')
  const tokens = values.map((value) => value.trim().toLowerCase())
  if (tokens.includes('*') || tokens.includes('accept-encoding')) {
    return
  }

  response.setHeader('Vary', [...values.map((value) => value.trim()).filter(Boolean), 'Accept-Encoding'].join(', '))
}

function weakenETag(response: Response): void {
  const etag = response.getHeader('ETag')
  if (typeof etag !== 'string' || etag.startsWith('W/')) {
    return
  }

  response.setHeader('ETag', `W/${etag}`)
}

function hasNoTransformDirective(response: Response): boolean {
  const cacheControl = response.getHeader('Cache-Control')
  if (cacheControl === undefined) {
    return false
  }

  const values = Array.isArray(cacheControl) ? cacheControl.join(', ') : String(cacheControl)

  return values
    .split(',')
    .map((value) => value.trim().toLowerCase())
    .includes('no-transform')
}

function toBuffer(chunk: unknown, encoding?: BufferEncoding): Buffer {
  if (Buffer.isBuffer(chunk)) {
    return chunk
  }
  if (typeof chunk === 'string') {
    return Buffer.from(chunk, encoding)
  }

  return Buffer.from(chunk as Uint8Array)
}

function isBodylessStatus(statusCode: number): boolean {
  return (statusCode >= 100 && statusCode < 200) || statusCode === 204 || statusCode === 205 || statusCode === 304
}

export function createResponseCompressionMiddleware() {
  return (request: Request, response: Response, next: NextFunction): void => {
    if (!isCompressibleRoute(request.method, request.path)) {
      next()
      return
    }

    const negotiatedEncoding = negotiateEncoding(request.headers['accept-encoding'])
    const chunks: Buffer[] = []
    let headersForced = false

    const originalEnd = response.end.bind(response)
    const originalWriteHead = response.writeHead.bind(response)

    response.writeHead = ((...args: Parameters<typeof response.writeHead>) => {
      headersForced = true

      return originalWriteHead(...args)
    }) as typeof response.writeHead

    response.write = ((
      chunk: unknown,
      encodingOrCallback?: BufferEncoding | ((error?: Error) => void),
      callback?: (error?: Error) => void,
    ) => {
      const cb = typeof encodingOrCallback === 'function' ? encodingOrCallback : callback
      const writeEncoding = typeof encodingOrCallback === 'function' ? undefined : encodingOrCallback
      if (chunk !== undefined && chunk !== null) {
        chunks.push(toBuffer(chunk, writeEncoding))
      }
      cb?.()

      return true
    }) as typeof response.write

    response.end = ((chunk?: unknown, encodingOrCallback?: BufferEncoding | ((error?: Error) => void), callback?: (error?: Error) => void) => {
      const cb: (() => void) | undefined =
        typeof chunk === 'function'
          ? (chunk as () => void)
          : typeof encodingOrCallback === 'function'
            ? (encodingOrCallback as () => void)
            : callback
      let data: unknown = chunk
      const chunkEncoding: BufferEncoding | undefined =
        typeof chunk === 'function' || typeof encodingOrCallback === 'function'
          ? undefined
          : (encodingOrCallback as BufferEncoding | undefined)
      if (typeof chunk === 'function') {
        data = undefined
      }
      if (data !== undefined && data !== null) {
        chunks.push(toBuffer(data, chunkEncoding))
      }

      const body = Buffer.concat(chunks)
      const shouldCompress =
        negotiatedEncoding !== null &&
        body.length >= COMPRESSION_MINIMUM_BYTES &&
        request.method !== 'HEAD' &&
        !isBodylessStatus(response.statusCode) &&
        !headersForced &&
        !response.headersSent &&
        response.getHeader('Content-Encoding') === undefined &&
        !hasNoTransformDirective(response)

      if (!response.headersSent && !headersForced) {
        appendVaryAcceptEncoding(response)
      }

      if (!shouldCompress) {
        return originalEnd(body.length > 0 ? body : undefined, cb)
      }

      let compressed: Buffer
      try {
        compressed =
          negotiatedEncoding === 'br'
            ? zlib.brotliCompressSync(body, {
                params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 },
              })
            : zlib.gzipSync(body, { level: 6 })
      } catch {
        return originalEnd(body, cb)
      }

      response.setHeader('Content-Encoding', negotiatedEncoding)
      response.setHeader('Content-Length', compressed.length)
      weakenETag(response)

      return originalEnd(compressed, cb)
    }) as typeof response.end

    next()
  }
}
