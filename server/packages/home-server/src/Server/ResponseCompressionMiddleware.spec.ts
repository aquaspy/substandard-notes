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
