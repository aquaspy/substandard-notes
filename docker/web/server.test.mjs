import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import zlib from 'node:zlib'
import {
  CONTENT_SECURITY_POLICY,
  SHORT_CACHE_CONTROL,
  cacheControlFor,
  createServer,
  selectEncoding,
  stripHopByHopHeaders,
} from './server.mjs'

const APP_SOURCE = `window.substandardNotes = true\n${'console.log("substandard notes")\n'.repeat(4000)}`
const INDEX_SOURCE = '<!doctype html><html><body><div id="app"></div><script src="/app.js"></script></body></html>'

let root
let upstream
let upstreamPort
let app
let port

function request(pathname, headers = {}, method = 'GET', body) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, path: pathname, method, headers },
      (res) => {
        const chunks = []
        res.on('data', (chunk) => chunks.push(chunk))
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }))
      },
    )
    req.on('error', reject)
    if (body) req.write(body)
    req.end()
  })
}

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)))
}

before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'substandard-notes-web-test-'))
  fs.writeFileSync(path.join(root, 'index.html'), INDEX_SOURCE)
  fs.writeFileSync(path.join(root, 'app.js'), APP_SOURCE)
  fs.writeFileSync(path.join(root, 'config.js'), 'window.defaultSyncServer = "/api"\n')
  fs.writeFileSync(path.join(root, 'app.css'), 'body { color: black; }\n')
  fs.writeFileSync(path.join(root, '393.app.js'), '"use strict";\n')
  fs.writeFileSync(path.join(root, '404.html'), '<!doctype html><title>Not found</title>\n')
  fs.writeFileSync(path.join(root, 'theme-boot.js'), '/* theme boot fixture */\n')
  fs.writeFileSync(path.join(root, 'manifest.webmanifest'), '{"name":"fixture"}\n')
  fs.writeFileSync(path.join(root, 'robots.txt'), 'User-agent: *\nDisallow:\n')
  fs.mkdirSync(path.join(root, 'components/assets/org.standardnotes.theme-focus'), { recursive: true })
  fs.writeFileSync(
    path.join(root, 'components/assets/org.standardnotes.theme-focus/index.css'),
    ':root { --sn-stylekit-background-color: #0f1011; }\n',
  )
  fs.mkdirSync(path.join(root, 'favicon'), { recursive: true })
  fs.writeFileSync(path.join(root, 'favicon/site.webmanifest'), '{"name":"fixture"}\n')
  fs.writeFileSync(path.join(root, 'favicon/favicon-32x32.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  fs.mkdirSync(path.join(root, 'dist'), { recursive: true })
  // Nested static file fixture (the web build no longer ships a dist/ vendor
  // copy; this only exercises nested-path serving and cache headers).
  fs.writeFileSync(path.join(root, 'dist/legacy-vendor.bundle.js'), 'var legacyVendor = {};\n')
  fs.mkdirSync(path.join(root, 'locales'), { recursive: true })
  fs.writeFileSync(path.join(root, 'locales/de_DE.json'), '{"hello":"Hallo"}\n')

  upstream = http.createServer((req, res) => {
    if (req.url === '/healthcheck') {
      res.writeHead(200, { 'content-type': 'application/json', 'x-upstream': 'yes' })
      res.end(JSON.stringify({ ok: true, path: req.url, forwardedFor: req.headers['x-forwarded-for'] ?? null }))
      return
    }
    if (req.url === '/sessions/login') {
      res.writeHead(200, { 'set-cookie': ['refresh_token_x=abc; Path=/v1/sessions/refresh; HttpOnly'] })
      res.end('{"ok":true}')
      return
    }
    if (req.url === '/cors') {
      /* Stands in for the home-server in strict mode: only the exact Android
         WebView origin (WebViewAssetLoader) is reflected in
         Access-Control-Allow-Origin; spoofed origins are rejected. Tests use
         it to verify the /api proxy relays both outcomes without rewriting
         Origin or Access-Control-* headers. */
      const origin = req.headers.origin ?? ''
      if (origin !== 'https://appassets.androidplatform.net') {
        res.writeHead(403, { 'content-type': 'text/plain' })
        res.end('Not allowed by CORS')
        return
      }
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'access-control-allow-origin': origin,
          'access-control-allow-methods': 'GET,POST,OPTIONS',
          'access-control-allow-headers': 'content-type,x-csrf-token',
          'access-control-allow-credentials': 'true',
        })
        res.end()
        return
      }
      res.writeHead(200, {
        'content-type': 'application/json',
        'access-control-allow-origin': origin,
        'access-control-allow-credentials': 'true',
      })
      res.end(JSON.stringify({ method: req.method, origin }))
      return
    }
    if (req.url === '/echo-headers') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ headers: req.headers }))
      return
    }
    if (req.url === '/socket-id') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ socketId: req.socket.upstreamSocketId }))
      return
    }
    if (req.url === '/hop-by-hop-response') {
      /* Answers with RFC 7230 hop-by-hop headers, including one nominated
         via Connection, to verify the proxy strips them on the way back. */
      res.writeHead(200, {
        'content-type': 'application/json',
        connection: 'keep-alive, x-hop-response',
        'keep-alive': 'timeout=1, max=100',
        'x-hop-response': 'secret',
        'x-end-to-end': 'kept',
      })
      res.end('{"ok":true}')
      return
    }
    req.resume()
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ method: req.method, url: req.url }))
    })
  })

  /* Tags each accepted upstream socket with a unique id so tests can tell
     whether the proxy reused a connection. */
  let upstreamSocketCounter = 0
  upstream.on('connection', (socket) => {
    socket.upstreamSocketId = ++upstreamSocketCounter
  })

  upstreamPort = await listen(upstream)

  app = createServer({ root, port: 0, apiHost: '127.0.0.1', apiPort: upstreamPort, maxBodyBytes: 32, log: () => {} })
  port = await app.listen()
})

after(async () => {
  await app.close()
  await new Promise((resolve) => upstream.close(resolve))
  fs.rmSync(root, { recursive: true, force: true })
})

test('prefers brotli when both brotli and gzip are accepted', async () => {
  const res = await request('/app.js', { 'accept-encoding': 'gzip, deflate, br' })
  assert.equal(res.status, 200)
  assert.equal(res.headers['content-encoding'], 'br')
  assert.equal(res.headers.vary, 'Accept-Encoding')
  assert.equal(res.headers['cache-control'], SHORT_CACHE_CONTROL)
  assert.match(res.headers.etag, /-br"$/)
  assert.equal(Number(res.headers['content-length']), res.body.length)
  assert.equal(zlib.brotliDecompressSync(res.body).toString(), APP_SOURCE)
  assert.ok(res.body.length < APP_SOURCE.length / 2)
})

test('falls back to gzip', async () => {
  const res = await request('/app.js', { 'accept-encoding': 'gzip' })
  assert.equal(res.headers['content-encoding'], 'gzip')
  assert.match(res.headers.etag, /-gzip"$/)
  assert.equal(zlib.gunzipSync(res.body).toString(), APP_SOURCE)
})

test('serves identity when the client asks for it', async () => {
  const res = await request('/app.js')
  assert.equal(res.headers['content-encoding'], undefined)
  assert.match(res.headers.etag, /-identity"$/)
  assert.equal(res.body.toString(), APP_SOURCE)
})

test('returns 304 for a matching ETag with no body', async () => {
  const first = await request('/app.js', { 'accept-encoding': 'br' })
  const second = await request('/app.js', { 'accept-encoding': 'br', 'if-none-match': first.headers.etag })
  assert.equal(second.status, 304)
  assert.equal(second.body.length, 0)
  assert.equal(second.headers.etag, first.headers.etag)
})

test('HEAD reports the compressed length without a body', async () => {
  const get = await request('/app.js', { 'accept-encoding': 'br' })
  const head = await request('/app.js', { 'accept-encoding': 'br' }, 'HEAD')
  assert.equal(head.status, 200)
  assert.equal(head.body.length, 0)
  assert.equal(head.headers['content-length'], get.headers['content-length'])
  assert.equal(head.headers['content-encoding'], 'br')
})

test('config.js is never stored', async () => {
  const res = await request('/config.js')
  assert.equal(res.status, 200)
  assert.equal(res.headers['cache-control'], 'no-store')
  assert.match(res.body.toString(), /defaultSyncServer/)
})

test('unknown routes fall back to index.html, missing assets do not', async () => {
  const route = await request('/notes/123')
  assert.equal(route.status, 200)
  assert.equal(route.body.toString(), INDEX_SOURCE)
  assert.equal(route.headers['cache-control'], 'no-cache')

  const asset = await request('/does-not-exist.js')
  assert.equal(asset.status, 404)
})

test('theme and component assets get a short cache lifetime', async () => {
  const res = await request('/components/assets/org.standardnotes.theme-focus/index.css')
  assert.equal(res.status, 200)
  assert.equal(res.headers['cache-control'], SHORT_CACHE_CONTROL)
  assert.match(res.headers['content-type'], /text\/css/)
  assert.match(res.headers.etag, /"[^"]+"$/)
  assert.match(res.body.toString(), /#0f1011/)
})

test('unversioned build assets get the short lifetime, not immutable', async () => {
  /* Webpack emits fixed names (app.js, app.css, numeric chunk ids) with no
     content hash, so immutable would strand clients on a previous build. */
  for (const pathname of ['/app.js', '/app.css', '/393.app.js', '/dist/legacy-vendor.bundle.js', '/locales/de_DE.json']) {
    const res = await request(pathname)
    assert.equal(res.status, 200, pathname)
    assert.equal(res.headers['cache-control'], SHORT_CACHE_CONTROL, pathname)
  }
})

test('html documents stay no-cache', async () => {
  for (const pathname of ['/', '/index.html', '/404.html']) {
    const res = await request(pathname)
    assert.equal(res.status, 200, pathname)
    assert.equal(res.headers['cache-control'], 'no-cache', pathname)
  }
})

test('theme-boot.js revalidates instead of being stale-cached', async () => {
  const res = await request('/theme-boot.js')
  assert.equal(res.status, 200)
  assert.equal(res.headers['cache-control'], 'no-cache')
})

test('manifests, favicons, and plain text files revalidate', async () => {
  for (const pathname of ['/manifest.webmanifest', '/favicon/site.webmanifest', '/favicon/favicon-32x32.png', '/robots.txt']) {
    const res = await request(pathname)
    assert.equal(res.status, 200, pathname)
    assert.equal(res.headers['cache-control'], 'no-cache', pathname)
  }
})

test('304 responses carry the cache policy of the served file', async () => {
  const cases = [
    ['/components/assets/org.standardnotes.theme-focus/index.css', SHORT_CACHE_CONTROL],
    ['/app.js', SHORT_CACHE_CONTROL],
    ['/index.html', 'no-cache'],
    ['/theme-boot.js', 'no-cache'],
  ]
  for (const [pathname, expected] of cases) {
    const first = await request(pathname)
    assert.equal(first.status, 200, pathname)
    const second = await request(pathname, { 'if-none-match': first.headers.etag })
    assert.equal(second.status, 304, pathname)
    assert.equal(second.body.length, 0, pathname)
    assert.equal(second.headers['cache-control'], expected, pathname)
    assert.equal(second.headers.etag, first.headers.etag, pathname)
  }
})

test('an SPA fallback under an asset prefix does not inherit a long cache lifetime', async () => {
  const fallback = await request('/components/assets/missing-theme')
  assert.equal(fallback.status, 200)
  assert.equal(fallback.body.toString(), INDEX_SOURCE)
  assert.equal(fallback.headers['cache-control'], 'no-cache')

  const missingAsset = await request('/components/assets/org.standardnotes.theme-missing/index.css')
  assert.equal(missingAsset.status, 404)
})

test('cacheControlFor keys off the served file, including service workers', () => {
  const at = (...segments) => path.join(root, ...segments)
  assert.equal(cacheControlFor(root, at('config.js')), 'no-store')
  assert.equal(cacheControlFor(root, at('index.html')), 'no-cache')
  assert.equal(cacheControlFor(root, at('500.html')), 'no-cache')
  assert.equal(cacheControlFor(root, at('theme-boot.js')), 'no-cache')
  assert.equal(cacheControlFor(root, at('sw.js')), 'no-cache')
  assert.equal(cacheControlFor(root, at('service-worker.js')), 'no-cache')
  assert.equal(cacheControlFor(root, at('manifest.webmanifest')), 'no-cache')
  assert.equal(cacheControlFor(root, at('favicon/site.webmanifest')), 'no-cache')
  assert.equal(cacheControlFor(root, at('components/assets/org.standardnotes.theme-focus/index.css')), SHORT_CACHE_CONTROL)
  assert.equal(cacheControlFor(root, at('components/editors/plain-text/index.html')), 'no-cache')
  assert.equal(cacheControlFor(root, at('app.js')), SHORT_CACHE_CONTROL)
  assert.equal(cacheControlFor(root, at('app.css')), SHORT_CACHE_CONTROL)
  assert.equal(cacheControlFor(root, at('393.app.js')), SHORT_CACHE_CONTROL)
  assert.equal(cacheControlFor(root, at('dist/legacy-vendor.bundle.js')), SHORT_CACHE_CONTROL)
  assert.equal(cacheControlFor(root, at('locales/de_DE.json')), SHORT_CACHE_CONTROL)
  assert.equal(cacheControlFor(root, at('.well-known/assetlinks.json')), 'no-cache')
  assert.equal(cacheControlFor(root, at('robots.txt')), 'no-cache')
})

test('rejects path traversal', async () => {
  const res = await request('/%2e%2e%2fsecret.txt')
  assert.equal(res.status, 403)
})

test('proxies /api to the upstream and forwards client headers', async () => {
  const res = await request('/api/healthcheck', { 'x-forwarded-for': '203.0.113.7' })
  assert.equal(res.status, 200)
  const payload = JSON.parse(res.body.toString())
  assert.equal(payload.path, '/healthcheck')
  assert.match(payload.forwardedFor, /^203\.0\.113\.7, /)
  assert.equal(res.headers['x-upstream'], 'yes')
})

test('rewrites proxied cookie paths under /api', async () => {
  const res = await request('/api/sessions/login')
  assert.equal(res.status, 200)
  assert.match(res.headers['set-cookie'][0], /Path=\/api\/v1\/sessions\/refresh/)
})

test('proxy preserves the Android WebView origin and CORS preflight headers (OPTIONS)', async () => {
  const res = await request(
    '/api/cors',
    {
      origin: 'https://appassets.androidplatform.net',
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'content-type',
    },
    'OPTIONS',
  )
  assert.equal(res.status, 204)
  assert.equal(res.headers['access-control-allow-origin'], 'https://appassets.androidplatform.net')
  assert.equal(res.headers['access-control-allow-credentials'], 'true')
  assert.match(res.headers['access-control-allow-methods'], /POST/)
})

test('proxy forwards the Android WebView Origin upstream and returns CORS headers (POST)', async () => {
  const res = await request(
    '/api/cors',
    { origin: 'https://appassets.androidplatform.net', 'content-type': 'application/json' },
    'POST',
    '{}',
  )
  assert.equal(res.status, 200)
  /* The upstream echoes the Origin it received, proving the proxy preserved it. */
  const payload = JSON.parse(res.body.toString())
  assert.equal(payload.origin, 'https://appassets.androidplatform.net')
  assert.equal(payload.method, 'POST')
  assert.equal(res.headers['access-control-allow-origin'], 'https://appassets.androidplatform.net')
  assert.equal(res.headers['access-control-allow-credentials'], 'true')
})

test('proxy relays strict-mode rejection of spoofed Android WebView origins', async () => {
  for (const origin of [
    'https://appassets.androidplatform.net.evil.com',
    'http://appassets.androidplatform.net',
    'https://appassets.androidplatform.net:8443',
  ]) {
    const res = await request('/api/cors', { origin, 'content-type': 'application/json' }, 'POST', '{}')
    assert.equal(res.status, 403, origin)
    assert.equal(res.headers['access-control-allow-origin'], undefined, origin)
  }
})

test('rejects an oversized proxied body', async () => {
  const res = await request('/api/echo', { 'content-length': '100' }, 'POST', 'x'.repeat(100))
  assert.equal(res.status, 413)
})

test('stripHopByHopHeaders removes RFC 7230 hop-by-hop headers', () => {
  const headers = {
    Connection: 'keep-alive',
    'Keep-Alive': 'timeout=5',
    'Proxy-Authenticate': 'Basic realm="x"',
    'Proxy-Authorization': 'Basic abc',
    'Proxy-Connection': 'keep-alive',
    TE: 'trailers',
    Trailer: 'x-checksum',
    Trailers: 'x-checksum',
    'Transfer-Encoding': 'chunked',
    Upgrade: 'websocket',
    'Content-Type': 'application/json',
    Authorization: 'Bearer token',
    Cookie: 'session=abc',
  }
  assert.deepEqual(stripHopByHopHeaders(headers), {
    'Content-Type': 'application/json',
    Authorization: 'Bearer token',
    Cookie: 'session=abc',
  })
})

test('stripHopByHopHeaders removes headers nominated by Connection, case-insensitively', () => {
  const headers = {
    connection: 'keep-alive, X-Hop-One, x-hop-two',
    'x-hop-one': '1',
    'X-Hop-Two': '2',
    'x-end-to-end': 'kept',
  }
  assert.deepEqual(stripHopByHopHeaders(headers), { 'x-end-to-end': 'kept' })
})

test('stripHopByHopHeaders handles array-valued Connection headers without mutating the input', () => {
  const headers = {
    connection: ['keep-alive', 'x-hop'],
    'x-hop': '1',
    accept: 'application/json',
  }
  assert.deepEqual(stripHopByHopHeaders(headers), { accept: 'application/json' })
  assert.equal(headers['x-hop'], '1')
  assert.deepEqual(headers.connection, ['keep-alive', 'x-hop'])
})

test('proxy strips hop-by-hop request headers before forwarding upstream', async () => {
  const res = await request('/api/echo-headers', {
    connection: 'keep-alive, x-hop-request',
    'keep-alive': 'timeout=5',
    'x-hop-request': 'secret',
    te: 'trailers',
    upgrade: 'websocket',
    'proxy-authorization': 'Basic abc',
    authorization: 'Bearer token',
    'x-end-to-end': 'kept',
  })
  assert.equal(res.status, 200)
  const { headers } = JSON.parse(res.body.toString())
  /* Standard and Connection-nominated hop-by-hop headers must not reach the
     upstream... */
  assert.equal(headers['x-hop-request'], undefined)
  assert.equal(headers['keep-alive'], undefined)
  assert.equal(headers.te, undefined)
  assert.equal(headers.upgrade, undefined)
  assert.equal(headers['proxy-authorization'], undefined)
  /* ...end-to-end headers are preserved... */
  assert.equal(headers.authorization, 'Bearer token')
  assert.equal(headers['x-end-to-end'], 'kept')
  /* ...and the proxy negotiates its own upstream leg: the dedicated agent
     disables keep-alive, so the upstream is asked to close the socket
     instead of inheriting the client's Connection header. */
  assert.equal(headers.connection, 'close')
})

test('proxy strips hop-by-hop response headers from upstream responses', async () => {
  const res = await request('/api/hop-by-hop-response')
  assert.equal(res.status, 200)
  assert.equal(res.headers['x-hop-response'], undefined)
  assert.ok(!String(res.headers.connection ?? '').includes('x-hop-response'))
  /* The proxy's own server may add its own Keep-Alive for the client leg;
     the upstream's values must not leak through. */
  const keepAlive = String(res.headers['keep-alive'] ?? '')
  assert.ok(!keepAlive.includes('timeout=1'), keepAlive)
  assert.ok(!keepAlive.includes('max=100'), keepAlive)
  assert.equal(res.headers['x-end-to-end'], 'kept')
  assert.deepEqual(JSON.parse(res.body.toString()), { ok: true })
})

test('proxy does not reuse upstream sockets across requests', async () => {
  /* Regression test for the keep-alive race with the home-server's
     keepAliveTimeout (5 s on both sides): reusing an idle socket that the
     upstream is about to close yields ECONNRESET, surfaced as 502 Bad
     gateway. With keep-alive disabled on the dedicated proxy agent, every
     proxied request gets a fresh upstream socket. */
  const first = await request('/api/socket-id')
  const second = await request('/api/socket-id')
  assert.equal(first.status, 200)
  assert.equal(second.status, 200)
  const firstId = JSON.parse(first.body.toString()).socketId
  const secondId = JSON.parse(second.body.toString()).socketId
  assert.ok(firstId > 0)
  assert.notEqual(secondId, firstId)
})

test('answers 400 for a malformed URL instead of crashing', async () => {
  const res = await request('//[')
  assert.equal(res.status, 400)
  const health = await request('/healthz')
  assert.equal(health.status, 200)
})

test('invalidates the ETag when the file content changes', async () => {
  const first = await request('/app.js', { 'accept-encoding': 'br' })
  await new Promise((resolve) => setTimeout(resolve, 20))
  fs.writeFileSync(path.join(root, 'app.js'), `${APP_SOURCE}\n// rebuilt\n`)
  const second = await request('/app.js', { 'accept-encoding': 'br' })
  assert.notEqual(second.headers.etag, first.headers.etag)
  assert.match(zlib.brotliDecompressSync(second.body).toString(), /rebuilt/)
})

test('sets security headers on index.html', async () => {
  const res = await request('/')
  assert.equal(res.status, 200)
  assert.equal(res.headers['content-security-policy'], CONTENT_SECURITY_POLICY)
  assert.equal(res.headers['x-content-type-options'], 'nosniff')
  assert.equal(res.headers['referrer-policy'], 'no-referrer')
})

test('sets security headers on 304 responses', async () => {
  const first = await request('/app.js', { 'accept-encoding': 'br' })
  const second = await request('/app.js', { 'accept-encoding': 'br', 'if-none-match': first.headers.etag })
  assert.equal(second.status, 304)
  assert.equal(second.headers['content-security-policy'], CONTENT_SECURITY_POLICY)
  assert.equal(second.headers['x-content-type-options'], 'nosniff')
  assert.equal(second.headers['referrer-policy'], 'no-referrer')
})

test('sets security headers on HEAD responses', async () => {
  const res = await request('/app.js', { 'accept-encoding': 'br' }, 'HEAD')
  assert.equal(res.status, 200)
  assert.equal(res.headers['content-security-policy'], CONTENT_SECURITY_POLICY)
  assert.equal(res.headers['x-content-type-options'], 'nosniff')
  assert.equal(res.headers['referrer-policy'], 'no-referrer')
})

test('sets security headers on text error responses', async () => {
  const res = await request('/does-not-exist.js')
  assert.equal(res.status, 404)
  assert.equal(res.headers['content-security-policy'], CONTENT_SECURITY_POLICY)
  assert.equal(res.headers['x-content-type-options'], 'nosniff')
  assert.equal(res.headers['referrer-policy'], 'no-referrer')
})

test('does not add security headers to proxied /api responses', async () => {
  const res = await request('/api/healthcheck')
  assert.equal(res.status, 200)
  assert.equal(res.headers['content-security-policy'], undefined)
  assert.equal(res.headers['x-content-type-options'], undefined)
  assert.equal(res.headers['referrer-policy'], undefined)
})

test('content security policy has no double spaces or trailing semicolon', () => {
  assert.equal(
    CONTENT_SECURITY_POLICY,
    "default-src 'self' blob:; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src * ws: wss: data: blob:; style-src 'self' 'unsafe-hashes' 'sha256-jpJOxTrdc58x4woq2mVygDDIvjIAGNkLZ2yfx4ppdXo=' 'sha256-tbWZ4NP1341cpcrZVDn7B3o9bt/muXgduILAnC0Zbaw='; frame-src * blob:; img-src * data: blob:; font-src 'self' data:; media-src * blob: data:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
  )
  assert.ok(!CONTENT_SECURITY_POLICY.includes('  '))
  assert.ok(!CONTENT_SECURITY_POLICY.endsWith(';'))
})

test('serves theme-boot.js as a script under the site CSP', async () => {
  const source = fs.readFileSync(
    path.join(path.dirname(fileURLToPath(import.meta.url)), '../../app/packages/web/src/theme-boot.js'),
    'utf8',
  )
  fs.writeFileSync(path.join(root, 'theme-boot.js'), source)

  const res = await request('/theme-boot.js')
  assert.equal(res.status, 200)
  assert.match(res.headers['content-type'], /text\/javascript/)
  assert.equal(res.headers['content-security-policy'], CONTENT_SECURITY_POLICY)
  assert.equal(res.body.toString(), source)
})

test('index.html loads theme-boot.js before the app bundle', () => {
  const webSrc = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../app/packages/web/src')
  const index = fs.readFileSync(path.join(webSrc, 'index.html'), 'utf8')
  const bootSource = fs.readFileSync(path.join(webSrc, 'theme-boot.js'), 'utf8')

  const bootTag = index.indexOf('<script src="./theme-boot.js"></script>')
  const appTag = index.indexOf('<script src="./app.js"')
  assert.ok(bootTag !== -1, 'theme-boot.js script tag missing from index.html')
  assert.ok(appTag !== -1 && bootTag < appTag, 'theme-boot.js must load before app.js')
  assert.ok(!bootSource.includes('require('), 'theme-boot.js must not use require()')
  assert.ok(!bootSource.includes('node:'), 'theme-boot.js must not reference node: built-ins')
})

function runThemeBoot(entries) {
  const webSrc = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../app/packages/web/src')
  const source = fs.readFileSync(path.join(webSrc, 'theme-boot.js'), 'utf8')
  const properties = {}
  const style = {
    backgroundColor: '',
    colorScheme: '',
    setProperty(name, value) {
      properties[name] = value
    },
    removeProperty(name) {
      delete properties[name]
    },
  }
  const meta = {
    attributes: {},
    setAttribute(name, value) {
      this.attributes[name] = value
    },
  }
  const document = {
    documentElement: { style },
    querySelector: () => meta,
  }
  const localStorage = {
    getItem: (key) => (key in entries ? entries[key] : null),
  }
  vm.runInNewContext(source, { document, localStorage, console })
  return { properties, style, meta }
}

test('theme-boot.js paints the cached dark theme on the variables body uses', () => {
  const { properties, style, meta } = runThemeBoot({
    'sn-theme-boot': JSON.stringify({
      backgroundColor: '#0f1011',
      dark: true,
      contrastBackgroundColor: '#000000',
      contrastForegroundColor: '#ffffff',
    }),
  })

  assert.equal(style.backgroundColor, '#0f1011')
  assert.equal(style.colorScheme, 'dark')
  /* body paints var(--sn-stylekit-background-color); the html background
     alone is covered by the white body, which caused the white flash. */
  assert.equal(properties['--sn-stylekit-background-color'], '#0f1011')
  assert.equal(properties['--sn-boot-background'], '#0f1011')
  assert.equal(properties['--sn-stylekit-contrast-background-color'], '#000000')
  assert.equal(properties['--sn-stylekit-contrast-foreground-color'], '#ffffff')
  assert.equal(meta.attributes.content, '#0f1011')
})

test('theme-boot.js respects a cached light theme', () => {
  const { properties, style } = runThemeBoot({
    'sn-theme-boot': JSON.stringify({ backgroundColor: '#ede4da', dark: false }),
  })

  assert.equal(style.colorScheme, 'light')
  assert.equal(properties['--sn-stylekit-background-color'], '#ede4da')
  assert.equal(properties['--sn-boot-background'], '#ede4da')
})

test('theme-boot.js falls back to cachedThemes when the boot cache is corrupt', () => {
  const storage = JSON.stringify({
    nonwrapped: { cachedThemes: [{ identifier: 'org.standardnotes.theme-focus' }] },
  })
  const { properties } = runThemeBoot({
    'sn-theme-boot': '{not json',
    'standardnotes-storage': storage,
  })

  assert.equal(properties['--sn-stylekit-background-color'], '#0f1011')
})

test('mobile shell paints the boot background instead of always black', () => {
  const mobileSrc = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../android/app/src/main/assets',
  )
  const index = fs.readFileSync(path.join(mobileSrc, 'mobile-index.html'), 'utf8')

  assert.ok(index.includes('var(--sn-boot-background, black)'), 'mobile body must use the boot background')
  const bootTag = index.indexOf('<script src="theme-boot.js"></script>')
  const cssTag = index.indexOf('<link rel="stylesheet" href="app.css" />')
  assert.ok(
    bootTag !== -1 && cssTag !== -1 && cssTag < bootTag,
    'app.css must load before theme-boot.js so boot theme links cascade after it',
  )
})

test('selectEncoding honors q-values and missing headers', () => {
  assert.equal(selectEncoding(undefined), 'identity')
  assert.equal(selectEncoding('br;q=0, gzip'), 'gzip')
  assert.equal(selectEncoding('br;q=0.5, gzip;q=0.9'), 'br')
  assert.equal(selectEncoding('identity'), 'identity')
})
