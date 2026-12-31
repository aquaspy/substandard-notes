import * as express from 'express'
import * as http from 'http'
import { AddressInfo } from 'net'
import * as zlib from 'zlib'

import {
  createResponseCompressionMiddleware,
  isCompressibleRoute,
  negotiateEncoding,
} from './ResponseCompressionMiddleware'

const largePayload = {
  items: Array.from({ length: 40 }, (_, index) => ({
    uuid: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    content: `004:${'a'.repeat(120)}${index}`,
  })),
}
const largeBody = JSON.stringify(largePayload)
const smallBody = JSON.stringify({ ok: true })

type HttpResult = {
  status: number
  headers: http.IncomingHttpHeaders
  body: Buffer
}

function rawRequest(port: number, options: { method?: string; path: string; acceptEncoding?: string }): Promise<HttpResult> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = {}
    if (options.acceptEncoding !== undefined) {
      headers['accept-encoding'] = options.acceptEncoding
    }
    const request = http.request(
      { host: '127.0.0.1', port, path: options.path, method: options.method ?? 'GET', headers },
      (response) => {
        const chunks: Buffer[] = []
        response.on('data', (chunk: Buffer) => chunks.push(chunk))
        response.on('end', () =>
          resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(chunks) }),
        )
      },
    )
    request.on('error', reject)
    request.end()
  })
}

function decodeBody(result: HttpResult): string {
  const encoding = result.headers['content-encoding']
  if (encoding === 'br') {
    return zlib.brotliDecompressSync(result.body).toString()
  }
  if (encoding === 'gzip') {
    return zlib.gunzipSync(result.body).toString()
  }

  return result.body.toString()
}

describe('ResponseCompressionMiddleware', () => {
  let server: http.Server
  let port: number

  beforeAll(async () => {
    const app = express()
    app.use(createResponseCompressionMiddleware())

    app.post('/v1/items', (_request, response) => {
      response.json(largePayload)
    })
    app.post('/v1/items/check-integrity', (_request, response) => {
      response.json(largePayload)
    })
    app.get('/v1/items/writehead', (_request, response) => {
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end(largeBody)
    })
    app.get('/v1/items/chunked', (_request, response) => {
      response.write(largeBody.slice(0, 100))
      response.write(new TextEncoder().encode(largeBody.slice(100, 200)))
      response.end(largeBody.slice(200), () => undefined)
    })
    app.get('/v1/items/vary-origin', (_request, response) => {
      response.setHeader('Vary', ['Origin', 'Accept-Language'])
      response.json(largePayload)
    })
    app.get('/v1/items/vary-star', (_request, response) => {
      response.setHeader('Vary', '*')
      response.json(largePayload)
    })
    app.get('/v1/items/no-transform', (_request, response) => {
      response.setHeader('Cache-Control', 'no-transform')
      response.json(largePayload)
    })
    app.get('/v1/items/cache-control', (_request, response) => {
      response.setHeader('Cache-Control', ['max-age=60'])
      response.json(largePayload)
    })
    app.get('/v1/items/weak-etag', (_request, response) => {
      response.setHeader('ETag', 'W/"weak-etag"')
      response.json(largePayload)
    })
    app.get('/v1/items/small', (_request, response) => {
      response.send(smallBody)
    })
    app.get('/v1/items/encoded', (_request, response) => {
      const gzipped = zlib.gzipSync(largeBody)
      response.setHeader('Content-Encoding', 'gzip')
      response.setHeader('Content-Length', gzipped.length)
      response.end(gzipped)
    })
    app.get('/v1/items/:uuid', (request, response) => {
      if (request.query.empty !== undefined) {
        response.status(204).end()
        return
      }
      response.setHeader('ETag', '"strong-etag"')
      response.json(largePayload)
    })

    const secretPayload = { access_token: 'secret-token-value', pad: 'x'.repeat(4096) }
    app.post('/v1/users', (_request, response) => {
      response.json(secretPayload)
    })
    app.post('/v1/users/sign_in', (_request, response) => {
      response.json(secretPayload)
    })
    app.post('/v1/sessions', (_request, response) => {
      response.json(secretPayload)
    })
    app.post('/v1/sessions/refresh', (_request, response) => {
      response.json(secretPayload)
    })
    app.post('/v1/auth/token', (_request, response) => {
      response.json(secretPayload)
    })

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', resolve)
    })
    port = (server.address() as AddressInfo).port
  })

  afterAll(async () => {
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
    })
  })

  it('compresses sync items responses with brotli that decode to the same JSON', async () => {
    const result = await rawRequest(port, { method: 'POST', path: '/v1/items', acceptEncoding: 'gzip, deflate, br' })

    expect(result.status).toBe(200)
    expect(result.headers['content-encoding']).toBe('br')
    expect(result.headers['vary']).toContain('Accept-Encoding')
    expect(Number(result.headers['content-length'])).toBe(result.body.length)
    expect(decodeBody(result)).toBe(largeBody)
    expect(result.body.length).toBeLessThan(Buffer.byteLength(largeBody))
  })

  it('compresses single-item downloads and weakens strong ETags', async () => {
    const result = await rawRequest(port, { path: '/v1/items/some-uuid', acceptEncoding: 'br' })

    expect(result.headers['content-encoding']).toBe('br')
    expect(result.headers['etag']).toBe('W/"strong-etag"')
    expect(decodeBody(result)).toBe(largeBody)
  })

  it('falls back to gzip when brotli is refused or not offered', async () => {
    const refused = await rawRequest(port, { method: 'POST', path: '/v1/items', acceptEncoding: 'gzip, br;q=0' })
    expect(refused.headers['content-encoding']).toBe('gzip')
    expect(decodeBody(refused)).toBe(largeBody)

    const gzipOnly = await rawRequest(port, { method: 'POST', path: '/v1/items', acceptEncoding: 'gzip' })
    expect(gzipOnly.headers['content-encoding']).toBe('gzip')
    expect(decodeBody(gzipOnly)).toBe(largeBody)
  })

  it('never compresses auth, session, or token routes', async () => {
    for (const path of ['/v1/users', '/v1/users/sign_in', '/v1/sessions', '/v1/sessions/refresh', '/v1/auth/token']) {
      const result = await rawRequest(port, { method: 'POST', path, acceptEncoding: 'gzip, deflate, br' })
      expect(result.headers['content-encoding']).toBeUndefined()
      expect(decodeBody(result)).toContain('secret-token-value')
    }
  })

  it('does not compress below the minimum size, without Accept-Encoding, or when refused', async () => {
    const small = await rawRequest(port, { path: '/v1/items/small', acceptEncoding: 'br' })
    expect(small.headers['content-encoding']).toBeUndefined()
    expect(small.body.toString()).toBe(smallBody)
    expect(small.headers['vary']).toContain('Accept-Encoding')

    const noHeader = await rawRequest(port, { method: 'POST', path: '/v1/items' })
    expect(noHeader.headers['content-encoding']).toBeUndefined()
    expect(decodeBody(noHeader)).toBe(largeBody)

    const refused = await rawRequest(port, {
      method: 'POST',
      path: '/v1/items',
      acceptEncoding: 'identity, gzip;q=0, br;q=0',
    })
    expect(refused.headers['content-encoding']).toBeUndefined()
    expect(decodeBody(refused)).toBe(largeBody)
  })

  it('does not compress HEAD or 204 responses', async () => {
    const head = await rawRequest(port, { method: 'HEAD', path: '/v1/items/some-uuid', acceptEncoding: 'br' })
    expect(head.status).toBe(200)
    expect(head.headers['content-encoding']).toBeUndefined()

    const noContent = await rawRequest(port, { path: '/v1/items/some-uuid?empty=1', acceptEncoding: 'br' })
    expect(noContent.status).toBe(204)
    expect(noContent.headers['content-encoding']).toBeUndefined()
    expect(noContent.body.length).toBe(0)
  })

  it('leaves already-encoded responses untouched', async () => {
    const result = await rawRequest(port, { path: '/v1/items/encoded', acceptEncoding: 'br' })

    expect(result.headers['content-encoding']).toBe('gzip')
    expect(zlib.gunzipSync(result.body).toString()).toBe(largeBody)
  })

  it('passes through responses whose headers were forced with writeHead', async () => {
    const result = await rawRequest(port, { path: '/v1/items/writehead', acceptEncoding: 'br' })

    expect(result.status).toBe(200)
    expect(result.headers['content-encoding']).toBeUndefined()
    expect(result.body.toString()).toBe(largeBody)
  })

  it('compresses chunked writes of mixed string and byte chunks', async () => {
    const result = await rawRequest(port, { path: '/v1/items/chunked', acceptEncoding: 'br' })

    expect(result.headers['content-encoding']).toBe('br')
    expect(decodeBody(result)).toBe(largeBody)
  })

  it('merges with existing Vary headers and respects Vary star', async () => {
    const merged = await rawRequest(port, { path: '/v1/items/vary-origin', acceptEncoding: 'br' })
    expect(merged.headers['content-encoding']).toBe('br')
    expect(merged.headers['vary']).toContain('Origin')
    expect(merged.headers['vary']).toContain('Accept-Language')
    expect(merged.headers['vary']).toContain('Accept-Encoding')

    const star = await rawRequest(port, { path: '/v1/items/vary-star', acceptEncoding: 'br' })
    expect(star.headers['content-encoding']).toBe('br')
    expect(star.headers['vary']).toBe('*')
  })

  it('respects Cache-Control no-transform', async () => {
    const result = await rawRequest(port, { path: '/v1/items/no-transform', acceptEncoding: 'br' })

    expect(result.headers['content-encoding']).toBeUndefined()
    expect(decodeBody(result)).toBe(largeBody)
  })

  it('compresses with other Cache-Control values and keeps weak ETags unchanged', async () => {
    const cached = await rawRequest(port, { path: '/v1/items/cache-control', acceptEncoding: 'gzip' })
    expect(cached.headers['content-encoding']).toBe('gzip')
    expect(decodeBody(cached)).toBe(largeBody)

    const weak = await rawRequest(port, { path: '/v1/items/weak-etag', acceptEncoding: 'br' })
    expect(weak.headers['content-encoding']).toBe('br')
    expect(weak.headers['etag']).toBe('W/"weak-etag"')
  })

  it('falls back to identity when compression fails', async () => {
    const spy = jest.spyOn(zlib, 'brotliCompressSync').mockImplementation(() => {
      throw new Error('compressor boom')
    })
    try {
      const result = await rawRequest(port, { method: 'POST', path: '/v1/items', acceptEncoding: 'br' })
      expect(result.headers['content-encoding']).toBeUndefined()
      expect(decodeBody(result)).toBe(largeBody)
    } finally {
      spy.mockRestore()
    }
  })

  it('negotiates encodings from q-values', () => {
    expect(negotiateEncoding(undefined)).toBeNull()
    expect(negotiateEncoding('')).toBeNull()
    expect(negotiateEncoding('identity')).toBeNull()
    expect(negotiateEncoding('br')).toBe('br')
    expect(negotiateEncoding('gzip, deflate, br')).toBe('br')
    expect(negotiateEncoding('gzip;q=1.0, br;q=0.5')).toBe('gzip')
    expect(negotiateEncoding('br;q=0')).toBeNull()
    expect(negotiateEncoding('*;q=0.5')).toBe('br')
    expect(negotiateEncoding('br;q=0, *;q=0.5')).toBe('gzip')
    expect(negotiateEncoding('x-gzip')).toBe('gzip')
    expect(negotiateEncoding('br,,gzip;q=abc,')).toBe('br')
    expect(negotiateEncoding(',gzip')).toBe('gzip')
  })

  it('only allowlists sync item routes', () => {
    expect(isCompressibleRoute('POST', '/v1/items')).toBe(true)
    expect(isCompressibleRoute('GET', '/v1/items/abc')).toBe(true)
    expect(isCompressibleRoute('POST', '/v1/items/check-integrity')).toBe(true)
    expect(isCompressibleRoute('POST', '/v1/users')).toBe(false)
    expect(isCompressibleRoute('POST', '/v1/users/sign_in')).toBe(false)
    expect(isCompressibleRoute('POST', '/v1/sessions/refresh')).toBe(false)
    expect(isCompressibleRoute('HEAD', '/v1/items/abc')).toBe(false)
    expect(isCompressibleRoute('DELETE', '/v1/items/abc')).toBe(false)
    expect(isCompressibleRoute('POST', '/v1/items/abc/def')).toBe(false)
    expect(isCompressibleRoute('POST', '/v1/items-fake')).toBe(false)
  })
})
