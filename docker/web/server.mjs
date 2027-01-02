import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import zlib from 'node:zlib'

const brotliCompress = promisify(zlib.brotliCompress)
const gzip = promisify(zlib.gzip)

export const CONTENT_SECURITY_POLICY =
  "default-src 'self' blob:; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src * ws: wss: data: blob:; style-src 'self' 'unsafe-hashes' 'sha256-jpJOxTrdc58x4woq2mVygDDIvjIAGNkLZ2yfx4ppdXo=' 'sha256-tbWZ4NP1341cpcrZVDn7B3o9bt/muXgduILAnC0Zbaw='; frame-src * blob:; img-src * data: blob:; font-src 'self' data:; media-src * blob: data:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"

const SECURITY_HEADERS = {
  'content-security-policy': CONTENT_SECURITY_POLICY,
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
}

const DEFAULT_ROOT = '/app/dist'
const DEFAULT_PORT = 8080
const DEFAULT_API_HOST = 'server'
const DEFAULT_API_PORT = 3000
const DEFAULT_MAX_BODY_BYTES = 50 * 1024 * 1024
const MIN_COMPRESS_BYTES = 1024
const MAX_COMPRESS_BYTES = 8 * 1024 * 1024
const COMPRESSION_CACHE_BYTES = 32 * 1024 * 1024

export const SHORT_CACHE_CONTROL = 'public, max-age=300, stale-while-revalidate=86400'

/**
 * Cache policy keyed by the file actually served (never the request path,
 * so an SPA fallback to index.html cannot inherit another route's policy):
 *
 * - config.js is generated at startup and carries deployment URLs: no-store.
 * - HTML documents (index, error pages, and the SPA fallback) must stay
 *   fresh so they always reference the current bundle: no-cache.
 * - theme-boot.js runs synchronously before the bundle on every load and
 *   its filenames are not versioned, so a long-lived cached copy could
 *   paint with a stale boot format after an upgrade: no-cache. (A future
 *   service worker would likewise need no-cache; none is shipped.)
 * - Web manifests are discovery documents checked by browsers/PWAs:
 *   no-cache.
 * - Theme/component stylesheets, locales, and build assets get a short
 *   fresh lifetime plus stale-while-revalidate. Build filenames are NOT
 *   content-hashed (webpack emits ./app.js, ./app.css, and numeric chunk
 *   names such as 393.app.js), so `immutable` would strand clients on a
 *   previous build after a deploy; the short lifetime plus the ETag still
 *   lets revalidation confirm or replace the cached copy quickly.
 * - Everything else (favicons, robots.txt, .well-known, ...) revalidates.
 *
 * ETag/304 handling is unchanged: no-cache still permits a conditional
 * request, and 304 responses carry this same Cache-Control value.
 */
export function cacheControlFor(root, filePath) {
  const basename = path.basename(filePath)
  if (basename === 'config.js') return 'no-store'

  const extension = path.extname(basename).toLowerCase()
  if (
    basename === 'theme-boot.js' ||
    basename === 'sw.js' ||
    basename === 'service-worker.js' ||
    basename === 'manifest.webmanifest' ||
    basename === 'site.webmanifest' ||
    extension === '.html'
  ) {
    return 'no-cache'
  }

  const relativePath = path.relative(root, filePath).split(path.sep).join('/')
  if (
    relativePath.startsWith('components/') ||
    relativePath.startsWith('locales/') ||
    extension === '.js' ||
    extension === '.css' ||
    extension === '.map'
  ) {
    return SHORT_CACHE_CONTROL
  }

  return 'no-cache'
}

const MIME_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
}

const COMPRESSIBLE_TYPES = new Set([
  'text/css; charset=utf-8',
  'text/html; charset=utf-8',
  'text/javascript; charset=utf-8',
  'text/plain; charset=utf-8',
  'application/json; charset=utf-8',
  'application/manifest+json',
  'image/svg+xml',
])

export function runtimeConfigScript() {
  return [
    "window.defaultSyncServer = window.location.origin + '/api'",
    "window.defaultFilesHost = window.location.origin + '/api'",
    'window.enabledUnfinishedFeatures = false',
    "window.websocketUrl = window.location.origin.replace(/^http/, 'ws') + '/api'",
    "window.purchaseUrl = window.location.origin + '/api'",
    "window.plansUrl = window.location.origin + '/api'",
    "window.dashboardUrl = window.location.origin + '/api'",
    '',
  ].join('\n')
}

/**
 * Selects a response encoding from an Accept-Encoding header.
 * Brotli wins over gzip when both are acceptable.
 */
export function selectEncoding(header) {
  if (!header) return 'identity'
  let brotliQuality = 0
  let gzipQuality = 0
  for (const part of String(header).split(',')) {
    const [rawName, ...params] = part.trim().split(';')
    const name = rawName.trim().toLowerCase()
    let quality = 1
    for (const param of params) {
      const match = param.trim().match(/^q=([0-9.]+)$/i)
      if (match) quality = Number(match[1])
    }
    if (name === 'br') brotliQuality = quality
    else if (name === 'gzip' || name === 'x-gzip') gzipQuality = quality
  }
  if (brotliQuality > 0) return 'br'
  if (gzipQuality > 0) return 'gzip'
  return 'identity'
}

function sendText(res, status, text) {
  if (res.headersSent) {
    res.end()
    return
  }
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'content-type': 'text/plain; charset=utf-8',
    'content-length': Buffer.byteLength(text),
    'cache-control': 'no-store',
  })
  res.end(text)
}

function rewriteCookiePath(cookie) {
  return cookie.replace(/(;\s*Path=)(\/[^;]*)/i, (_match, prefix, cookiePath) => {
    return `${prefix}${cookiePath === '/' ? '/' : `/api${cookiePath}`}`
  })
}

/**
 * RFC 7230 section 6.1 hop-by-hop headers. They describe a single transport
 * leg and must never be forwarded by a proxy: the proxy negotiates its own
 * with each peer. Any header nominated by the Connection header is
 * hop-by-hop as well. `proxy-connection` is a non-standard header still sent
 * by some clients and is treated the same way.
 */
const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'trailers',
  'transfer-encoding',
  'upgrade',
])

export function stripHopByHopHeaders(headers) {
  const nominated = new Set()
  for (const [name, value] of Object.entries(headers)) {
    if (name.toLowerCase() !== 'connection' || !value) continue
    for (const entry of Array.isArray(value) ? value : [value]) {
      for (const token of String(entry).split(',')) {
        const trimmed = token.trim().toLowerCase()
        if (trimmed) nominated.add(trimmed)
      }
    }
  }

  const stripped = {}
  for (const [name, value] of Object.entries(headers)) {
    const lower = name.toLowerCase()
    if (HOP_BY_HOP_HEADERS.has(lower) || nominated.has(lower)) continue
    stripped[name] = value
  }
  return stripped
}

function statPath(filePath) {
  try {
    return fs.statSync(filePath)
  } catch {
    return undefined
  }
}

export function createServer(options = {}) {
  const root = path.resolve(options.root ?? process.env.WEB_ROOT ?? DEFAULT_ROOT)
  const port = Number(options.port ?? process.env.PORT ?? DEFAULT_PORT)
  const apiHost = options.apiHost ?? process.env.API_HOST ?? DEFAULT_API_HOST
  const apiPort = Number(options.apiPort ?? process.env.API_PORT ?? DEFAULT_API_PORT)
  const maxBodyBytes = Number(options.maxBodyBytes ?? process.env.MAX_BODY_BYTES ?? DEFAULT_MAX_BODY_BYTES)
  const log = options.log ?? console.log
  const indexFile = path.join(root, 'index.html')

  /**
   * Dedicated agent for the /api proxy leg, instead of http.globalAgent.
   * Since Node 19 the global agent keeps sockets alive for 5 s, which races
   * the home-server's own keepAliveTimeout (5 s, HTTP_KEEP_ALIVE_TIMEOUT in
   * HomeServer.ts): both sides decide to close/reuse the same idle socket at
   * the same moment and the proxy intermittently gets ECONNRESET, surfaced
   * to clients as 502 Bad gateway. Keep-alive is disabled entirely so a
   * proxied request never reuses a socket the upstream may have already
   * closed (the server timeout is env-configurable, so no fixed proxy-side
   * timeout could fully avoid the race). The agent also sends
   * "Connection: close" upstream, so the home-server closes its side first.
   * Destroyed when this server closes.
   */
  const proxyAgent = new http.Agent({ keepAlive: false })

  /**
   * Per-file cache of content hashes and compressed representations.
   * Entries are dropped when the file's size or mtime changes.
   */
  const metadataCache = new Map()
  const compressionCache = new Map()
  let compressionCacheBytes = 0

  function writeRuntimeConfig() {
    fs.mkdirSync(root, { recursive: true })
    fs.writeFileSync(path.join(root, 'config.js'), runtimeConfigScript())
  }

  function metadataFor(filePath, fileStat) {
    const cached = metadataCache.get(filePath)
    if (cached && cached.size === fileStat.size && cached.mtimeMs === fileStat.mtimeMs && cached.ctimeMs === fileStat.ctimeMs) {
      return cached
    }
    const content = fs.readFileSync(filePath)
    const metadata = {
      size: fileStat.size,
      mtimeMs: fileStat.mtimeMs,
      ctimeMs: fileStat.ctimeMs,
      hash: crypto.createHash('sha256').update(content).digest('hex'),
    }
    metadataCache.set(filePath, metadata)
    return metadata
  }

  function cacheKey(filePath, encoding, metadata) {
    return `${filePath}:${encoding}:${metadata.hash}`
  }

  function readCompressionCache(key) {
    const entry = compressionCache.get(key)
    if (!entry) return undefined
    compressionCache.delete(key)
    compressionCache.set(key, entry)
    return entry.buffer
  }

  function writeCompressionCache(key, buffer) {
    if (buffer.length > MAX_COMPRESS_BYTES) return
    const existing = compressionCache.get(key)
    if (existing) {
      compressionCacheBytes -= existing.buffer.length
      compressionCache.delete(key)
    }
    compressionCache.set(key, { buffer })
    compressionCacheBytes += buffer.length
    while (compressionCacheBytes > COMPRESSION_CACHE_BYTES && compressionCache.size > 1) {
      const oldest = compressionCache.keys().next().value
      const entry = compressionCache.get(oldest)
      compressionCache.delete(oldest)
      compressionCacheBytes -= entry.buffer.length
    }
  }

  async function compressFile(filePath, encoding, metadata) {
    const key = cacheKey(filePath, encoding, metadata)
    const cached = readCompressionCache(key)
    if (cached) return cached
    const source = await fsp.readFile(filePath)
    const compressed =
      encoding === 'br'
        ? await brotliCompress(source, {
            params: {
              [zlib.constants.BROTLI_PARAM_QUALITY]: 5,
              [zlib.constants.BROTLI_PARAM_SIZE_HINT]: source.length,
            },
          })
        : await gzip(source, { level: 6 })
    writeCompressionCache(key, compressed)
    return compressed
  }

  function representationEtag(metadata, encoding) {
    return `"${metadata.hash.slice(0, 32)}-${encoding}"`
  }

  function isCompressible(contentType, fileStat) {
    return COMPRESSIBLE_TYPES.has(contentType) && fileStat.size >= MIN_COMPRESS_BYTES && fileStat.size <= MAX_COMPRESS_BYTES
  }

  async function serveStatic(req, res, url) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendText(res, 405, 'Method not allowed')
      return
    }

    let pathname
    try {
      pathname = decodeURIComponent(url.pathname)
    } catch {
      sendText(res, 400, 'Bad request')
      return
    }

    let filePath = path.resolve(root, `.${pathname}`)
    if (filePath !== root && !filePath.startsWith(`${root}${path.sep}`)) {
      sendText(res, 403, 'Forbidden')
      return
    }

    let fileStat = statPath(filePath)
    if (fileStat?.isDirectory()) {
      filePath = path.join(filePath, 'index.html')
      fileStat = statPath(filePath)
    }

    if (!fileStat) {
      if (path.extname(pathname)) {
        sendText(res, 404, 'Not found')
        return
      }
      filePath = indexFile
      fileStat = statPath(filePath)
    }

    if (!fileStat?.isFile()) {
      sendText(res, 404, 'Not found')
      return
    }

    const contentType = MIME_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream'
    const metadata = metadataFor(filePath, fileStat)
    const compressible = isCompressible(contentType, fileStat)
    const encoding = compressible ? selectEncoding(req.headers['accept-encoding']) : 'identity'
    const etag = representationEtag(metadata, encoding)

    const headers = {
      ...SECURITY_HEADERS,
      'content-type': contentType,
      etag,
      'last-modified': new Date(fileStat.mtimeMs).toUTCString(),
      'cache-control': cacheControlFor(root, filePath),
    }
    if (compressible) headers.vary = 'Accept-Encoding'

    const ifNoneMatch = req.headers['if-none-match']
    if (ifNoneMatch && (ifNoneMatch === '*' || ifNoneMatch.split(',').some((value) => value.trim() === etag))) {
      res.writeHead(304, headers)
      res.end()
      return
    }

    let body
    if (encoding === 'identity') {
      headers['content-length'] = fileStat.size
      if (req.method === 'HEAD') {
        res.writeHead(200, headers)
        res.end()
        return
      }
      const stream = fs.createReadStream(filePath)
      stream.on('error', () => {
        if (!res.headersSent) sendText(res, 500, 'Internal server error')
        else res.destroy()
      })
      stream.once('open', () => {
        res.writeHead(200, headers)
        stream.pipe(res)
      })
      return
    }

    body = await compressFile(filePath, encoding, metadata)
    headers['content-encoding'] = encoding
    headers['content-length'] = body.length

    if (req.method === 'HEAD') {
      res.writeHead(200, headers)
      res.end()
      return
    }

    res.writeHead(200, headers)
    res.end(body)
  }

  function proxyApi(req, res, url) {
    const contentLength = Number(req.headers['content-length'])
    if (Number.isFinite(contentLength) && contentLength > maxBodyBytes) {
      req.resume()
      sendText(res, 413, 'Payload too large')
      return
    }

    const targetPath = (url.pathname.slice('/api'.length) || '/') + url.search
    const host = req.headers.host || `localhost:${port}`
    const remoteAddress = req.socket.remoteAddress || ''
    const existingForwardedFor = req.headers['x-forwarded-for']
    const headers = {
      ...stripHopByHopHeaders(req.headers),
      host,
      'x-real-ip': remoteAddress,
      'x-forwarded-for': existingForwardedFor ? `${existingForwardedFor}, ${remoteAddress}` : remoteAddress,
      'x-forwarded-host': req.headers['x-forwarded-host'] || host,
      'x-forwarded-proto': req.headers['x-forwarded-proto'] || 'http',
    }

    const proxyReq = http.request(
      {
        host: apiHost,
        port: apiPort,
        method: req.method,
        path: targetPath,
        headers,
        agent: proxyAgent,
      },
      (proxyRes) => {
        const responseHeaders = stripHopByHopHeaders(proxyRes.headers)
        if (Array.isArray(responseHeaders['set-cookie'])) {
          responseHeaders['set-cookie'] = responseHeaders['set-cookie'].map(rewriteCookiePath)
        }
        res.writeHead(proxyRes.statusCode ?? 502, responseHeaders)
        proxyRes.on('error', () => res.destroy())
        proxyRes.pipe(res)
      },
    )

    let receivedBytes = 0
    let bodyRejected = false

    req.on('data', (chunk) => {
      if (bodyRejected) return
      receivedBytes += chunk.length
      if (receivedBytes > maxBodyBytes) {
        bodyRejected = true
        req.unpipe(proxyReq)
        proxyReq.destroy()
        sendText(res, 413, 'Payload too large')
        req.resume()
      }
    })

    req.on('aborted', () => proxyReq.destroy())

    proxyReq.on('error', () => {
      if (!bodyRejected) sendText(res, 502, 'Bad gateway')
    })

    if (!bodyRejected) req.pipe(proxyReq)
  }

  async function handleRequest(req, res) {
    let url
    try {
      url = new URL(req.url || '/', `http://localhost:${port}`)
    } catch {
      sendText(res, 400, 'Bad request')
      return
    }

    if (url.pathname === '/healthz') {
      sendText(res, 200, 'ok\n')
      return
    }

    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      proxyApi(req, res, url)
      return
    }

    await serveStatic(req, res, url)
  }

  const server = http.createServer((req, res) => {
    handleRequest(req, res).catch((error) => {
      log('request failed', error)
      if (!res.headersSent) sendText(res, 500, 'Internal server error')
      else res.destroy()
    })
  })

  return {
    server,
    root,
    port,
    writeRuntimeConfig,
    listen() {
      writeRuntimeConfig()
      return new Promise((resolve) => {
        server.listen(port, '0.0.0.0', () => {
          log(`Substandard Notes web listening on port ${server.address().port}`)
          resolve(server.address().port)
        })
      })
    },
    close() {
      return new Promise((resolve, reject) => {
        server.close((error) => {
          proxyAgent.destroy()
          if (error) reject(error)
          else resolve()
        })
      })
    },
  }
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (invokedDirectly) {
  const app = createServer()
  await app.listen()
}
