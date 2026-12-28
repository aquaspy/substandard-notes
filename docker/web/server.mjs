import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.env.WEB_ROOT || '/app/dist'
const PORT = Number(process.env.PORT || 8080)
const API_HOST = process.env.API_HOST || 'server'
const API_PORT = Number(process.env.API_PORT || 3000)
const MAX_BODY_BYTES = Number(process.env.MAX_BODY_BYTES || 50 * 1024 * 1024)
const INDEX_FILE = path.join(ROOT, 'index.html')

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
}

fs.writeFileSync(
  path.join(ROOT, 'config.js'),
  [
    "window.defaultSyncServer = window.location.origin + '/api'",
    "window.defaultFilesHost = window.location.origin + '/api'",
    'window.enabledUnfinishedFeatures = false',
    "window.websocketUrl = window.location.origin.replace(/^http/, 'ws') + '/api'",
    "window.purchaseUrl = window.location.origin + '/api'",
    "window.plansUrl = window.location.origin + '/api'",
    "window.dashboardUrl = window.location.origin + '/api'",
    '',
  ].join('\n'),
)

function sendText(res, status, text) {
  if (res.headersSent) {
    res.end()
    return
  }
  res.writeHead(status, {
    'content-type': 'text/plain; charset=utf-8',
    'content-length': Buffer.byteLength(text),
  })
  res.end(text)
}

function rewriteCookiePath(cookie) {
  return cookie.replace(/(;\s*Path=)(\/[^;]*)/i, (_match, prefix, cookiePath) => {
    return `${prefix}${cookiePath === '/' ? '/' : `/api${cookiePath}`}`
  })
}

function proxyApi(req, res, url) {
  const contentLength = Number(req.headers['content-length'])
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    req.resume()
    sendText(res, 413, 'Payload too large')
    return
  }

  const targetPath = (url.pathname.slice('/api'.length) || '/') + url.search
  const host = req.headers.host || `localhost:${PORT}`
  const remoteAddress = req.socket.remoteAddress || ''
  const existingForwardedFor = req.headers['x-forwarded-for']
  const headers = {
    ...req.headers,
    host,
    'x-real-ip': remoteAddress,
    'x-forwarded-for': existingForwardedFor ? `${existingForwardedFor}, ${remoteAddress}` : remoteAddress,
    'x-forwarded-host': req.headers['x-forwarded-host'] || host,
    'x-forwarded-proto': req.headers['x-forwarded-proto'] || 'http',
  }

  const proxyReq = http.request(
    {
      host: API_HOST,
      port: API_PORT,
      method: req.method,
      path: targetPath,
      headers,
    },
    (proxyRes) => {
      const responseHeaders = { ...proxyRes.headers }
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
    if (bodyRejected) {
      return
    }
    receivedBytes += chunk.length
    if (receivedBytes > MAX_BODY_BYTES) {
      bodyRejected = true
      req.unpipe(proxyReq)
      proxyReq.destroy()
      sendText(res, 413, 'Payload too large')
      req.resume()
    }
  })

  req.on('aborted', () => proxyReq.destroy())

  proxyReq.on('error', () => {
    if (!bodyRejected) {
      sendText(res, 502, 'Bad gateway')
    }
  })

  if (!bodyRejected) {
    req.pipe(proxyReq)
  }
}

function statPath(filePath) {
  try {
    return fs.statSync(filePath)
  } catch {
    return undefined
  }
}

function serveStatic(req, res, url) {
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

  let filePath = path.resolve(ROOT, `.${pathname}`)
  if (filePath !== ROOT && !filePath.startsWith(`${ROOT}${path.sep}`)) {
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
    filePath = INDEX_FILE
    fileStat = statPath(filePath)
  }

  if (!fileStat?.isFile()) {
    sendText(res, 404, 'Not found')
    return
  }

  const headers = {
    'content-type': MIME_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
    'content-length': fileStat.size,
  }

  if (req.method === 'HEAD') {
    res.writeHead(200, headers)
    res.end()
    return
  }

  const stream = fs.createReadStream(filePath)
  stream.on('error', () => {
    if (!res.headersSent) {
      sendText(res, 500, 'Internal server error')
    } else {
      res.destroy()
    }
  })
  stream.once('open', () => {
    res.writeHead(200, headers)
    stream.pipe(res)
  })
}

function handleRequest(req, res) {
  let url
  try {
    url = new URL(req.url || '/', `http://localhost:${PORT}`)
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

  serveStatic(req, res, url)
}

const server = http.createServer((req, res) => {
  try {
    handleRequest(req, res)
  } catch {
    sendText(res, 500, 'Internal server error')
  }
})

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Retro Notes web listening on port ${PORT}`)
})
