import * as express from 'express'
import * as http from 'http'
import { AddressInfo } from 'net'
import * as zlib from 'zlib'

import { createSqliteRequestSerializer } from './SqliteRequestSerializer'
import { createHomeServerErrorHandler } from './HomeServerErrorHandler'

function deferred() {
  let resolve: () => void = () => {}
  const promise = new Promise<void>((resolvePromise) => {
    resolve = resolvePromise
  })

  return { promise, resolve }
}

const tick = (milliseconds: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, milliseconds)
  })

async function withTimeout<T>(promise: Promise<T>, milliseconds = 5000): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('timed out waiting for request')), milliseconds)
      }),
    ])
  } finally {
    if (timer) {
      clearTimeout(timer)
    }
  }
}

type HttpResult = {
  status: number
  body: string
}

function startRequest(
  baseUrl: string,
  path: string,
  method: string,
  body?: string | Buffer,
  headers?: Record<string, string>,
): { promise: Promise<HttpResult>; abort: () => void } {
  let clientRequest: http.ClientRequest | undefined

  const requestHeaders: Record<string, string> = { ...headers }
  if (body !== undefined && requestHeaders['Content-Length'] === undefined) {
    requestHeaders['Content-Length'] = String(Buffer.byteLength(body))
  }

  const promise = new Promise<HttpResult>((resolve, reject) => {
    clientRequest = http.request(`${baseUrl}${path}`, { method, headers: requestHeaders }, (response) => {
      const chunks: Buffer[] = []
      response.on('data', (chunk: Buffer) => chunks.push(chunk))
      response.on('error', reject)
      response.on('end', () =>
        resolve({ status: response.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }),
      )
    })
    clientRequest.on('error', reject)
    if (body !== undefined) {
      clientRequest.write(body)
    }
    clientRequest.end()
  })

  return {
    promise,
    abort: () => clientRequest?.destroy(),
  }
}

function startJsonRequest(
  baseUrl: string,
  path: string,
  method: string,
  value: unknown,
): { promise: Promise<HttpResult>; abort: () => void } {
  return startRequest(baseUrl, path, method, JSON.stringify(value), { 'Content-Type': 'application/json' })
}

describe('SqliteRequestSerializer', () => {
  let server: http.Server
  let baseUrl: string

  afterEach(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
    })
  })

  async function startServer(app: express.Express): Promise<void> {
    server = app.listen(0)
    await new Promise<void>((resolve) => {
      server.once('listening', resolve)
    })
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  }

  function createApp(): express.Express {
    const app = express()
    app.use(express.json())
    app.use(createSqliteRequestSerializer().middleware)

    return app
  }

  function createAppWithErrorHandling(): { app: express.Express; serializer: ReturnType<typeof createSqliteRequestSerializer> } {
    const app = express()
    const serializer = createSqliteRequestSerializer()
    app.use(express.json())
    app.use(serializer.middleware)

    return { app, serializer }
  }

  function mountErrorHandling(app: express.Express, serializer: ReturnType<typeof createSqliteRequestSerializer>): void {
    const logger = { error: jest.fn() } as never
    app.use(createHomeServerErrorHandler(logger))
    app.use(serializer.errorMiddleware)
  }

  it('does not deadlock when a queued client aborts before its turn', async () => {
    const firstStarted = deferred()
    const releaseFirst = deferred()
    let queuedHandlerRuns = 0

    const app = createApp()
    app.get('/first', async (_request, response) => {
      firstStarted.resolve()
      await releaseFirst.promise
      response.json({ ok: true })
    })
    app.get('/queued', (_request, response) => {
      queuedHandlerRuns += 1
      response.json({ ok: true })
    })
    app.get('/third', (_request, response) => {
      response.json({ ok: true })
    })
    await startServer(app)

    const firstRequest = startRequest(baseUrl, '/first', 'GET')
    await withTimeout(firstStarted.promise)

    const queuedRequest = startRequest(baseUrl, '/queued', 'GET')
    const queuedOutcome = queuedRequest.promise.catch(() => undefined)
    await tick(150)
    queuedRequest.abort()
    await tick(150)

    const thirdRequest = startRequest(baseUrl, '/third', 'GET')
    releaseFirst.resolve()

    const firstResult = await withTimeout(firstRequest.promise)
    const thirdResult = await withTimeout(thirdRequest.promise)
    await queuedOutcome

    expect(firstResult.status).toBe(200)
    expect(thirdResult.status).toBe(200)
    expect(queuedHandlerRuns).toBe(0)
  })

  it('does not open the gate on a mid-request disconnect while the handler is still running', async () => {
    const firstStarted = deferred()
    const releaseFirst = deferred()
    const order: string[] = []

    const app = createApp()
    app.get('/first', async (_request, response) => {
      order.push('first-start')
      firstStarted.resolve()
      await releaseFirst.promise
      order.push('first-finish')
      try {
        response.json({ ok: true })
      } catch {
        order.push('first-send-failed')
      }
    })
    app.get('/second', (_request, response) => {
      order.push('second-start')
      response.json({ ok: true })
    })
    await startServer(app)

    const firstRequest = startRequest(baseUrl, '/first', 'GET')
    const firstOutcome = firstRequest.promise.catch(() => undefined)
    await withTimeout(firstStarted.promise)

    const secondRequest = startRequest(baseUrl, '/second', 'GET')
    await tick(150)
    expect(order).toEqual(['first-start'])

    firstRequest.abort()
    await tick(200)
    expect(order).toEqual(['first-start'])

    releaseFirst.resolve()
    const secondResult = await withTimeout(secondRequest.promise)
    await firstOutcome

    expect(secondResult.status).toBe(200)
    expect(order).toEqual(['first-start', 'first-finish', 'second-start'])
  })

  it('serializes GET requests so reads cannot observe uncommitted write state', async () => {
    const writeStarted = deferred()
    const releaseWrite = deferred()
    const state: { uncommitted: string | undefined; committed: string | undefined } = {
      uncommitted: undefined,
      committed: undefined,
    }

    const app = createApp()
    app.post('/write', async (_request, response) => {
      state.uncommitted = 'row-1'
      writeStarted.resolve()
      await releaseWrite.promise
      state.committed = state.uncommitted
      state.uncommitted = undefined
      response.json({ ok: true })
    })
    app.get('/read', (_request, response) => {
      response.json({ uncommitted: state.uncommitted ?? null, committed: state.committed ?? null })
    })
    await startServer(app)

    const writeRequest = startRequest(baseUrl, '/write', 'POST')
    await withTimeout(writeStarted.promise)

    let readCompleted = false
    const readRequest = startRequest(baseUrl, '/read', 'GET')
    const readOutcome = readRequest.promise.then((result) => {
      readCompleted = true
      return result
    })
    await tick(200)
    expect(readCompleted).toBe(false)

    releaseWrite.resolve()
    await withTimeout(writeRequest.promise)
    const readResult = await withTimeout(readOutcome)

    expect(readResult.status).toBe(200)
    expect(JSON.parse(readResult.body)).toEqual({ uncommitted: null, committed: 'row-1' })
  })

  it('serializes concurrent GET handlers', async () => {
    let activeHandlers = 0
    let maxActiveHandlers = 0

    const app = createApp()
    app.get('/slow-read', async (_request, response) => {
      activeHandlers += 1
      maxActiveHandlers = Math.max(maxActiveHandlers, activeHandlers)
      await tick(80)
      activeHandlers -= 1
      response.json({ ok: true })
    })
    await startServer(app)

    const results = await withTimeout(
      Promise.all([
        startRequest(baseUrl, '/slow-read', 'GET').promise,
        startRequest(baseUrl, '/slow-read', 'GET').promise,
        startRequest(baseUrl, '/slow-read', 'GET').promise,
      ]),
    )

    expect(results.map((result) => result.status)).toEqual([200, 200, 200])
    expect(maxActiveHandlers).toBe(1)
  })

  it('releases the gate after a handler error so later requests still run', async () => {
    const app = createApp()
    app.get('/boom', () => {
      throw new Error('boom')
    })
    app.get('/ok', (_request, response) => {
      response.json({ ok: true })
    })
    app.use((_error: Error, _request: express.Request, response: express.Response, _next: express.NextFunction) => {
      response.status(500).json({ error: 'boom' })
    })
    await startServer(app)

    const boomResult = await withTimeout(startRequest(baseUrl, '/boom', 'GET').promise)
    const okResult = await withTimeout(startRequest(baseUrl, '/ok', 'GET').promise)

    expect(boomResult.status).toBe(500)
    expect(okResult.status).toBe(200)
  })

  it('serializes concurrent JSON POSTs and a GET with a JSON body without dropping queued requests', async () => {
    const firstStarted = deferred()
    const releaseFirst = deferred()
    const order: string[] = []

    const app = createApp()
    app.post('/first', async (request, response) => {
      order.push('first-start')
      firstStarted.resolve()
      await releaseFirst.promise
      order.push('first-finish')
      response.json({ echo: request.body })
    })
    app.post('/second', (request, response) => {
      order.push('second-start')
      order.push('second-finish')
      response.json({ echo: request.body })
    })
    app.get('/third', (request, response) => {
      order.push('third-start')
      order.push('third-finish')
      response.json({ echo: request.body })
    })
    await startServer(app)

    const firstRequest = startJsonRequest(baseUrl, '/first', 'POST', { n: 1 })
    await withTimeout(firstStarted.promise)

    const secondRequest = startJsonRequest(baseUrl, '/second', 'POST', { n: 2 })
    await tick(50)
    const thirdRequest = startJsonRequest(baseUrl, '/third', 'GET', { n: 3 })
    await tick(150)

    // Both later requests are still queued behind the first handler;
    // their already-consumed JSON bodies must not look like disconnects.
    expect(order).toEqual(['first-start'])

    releaseFirst.resolve()

    const firstResult = await withTimeout(firstRequest.promise)
    const secondResult = await withTimeout(secondRequest.promise)
    const thirdResult = await withTimeout(thirdRequest.promise)

    expect([firstResult.status, secondResult.status, thirdResult.status]).toEqual([200, 200, 200])
    expect(JSON.parse(firstResult.body)).toEqual({ echo: { n: 1 } })
    expect(JSON.parse(secondResult.body)).toEqual({ echo: { n: 2 } })
    expect(JSON.parse(thirdResult.body)).toEqual({ echo: { n: 3 } })
    expect(order).toEqual([
      'first-start',
      'first-finish',
      'second-start',
      'second-finish',
      'third-start',
      'third-finish',
    ])
  })

  it('lets a solo gzip-compressed JSON POST through express.json() reach the handler', async () => {
    const app = createApp()
    app.post('/echo', (request, response) => {
      response.json({ echo: request.body })
    })
    await startServer(app)

    const result = await withTimeout(
      startRequest(baseUrl, '/echo', 'POST', zlib.gzipSync(JSON.stringify({ hello: 'world' })), {
        'Content-Type': 'application/json',
        'Content-Encoding': 'gzip',
      }).promise,
    )

    expect(result.status).toBe(200)
    expect(JSON.parse(result.body)).toEqual({ echo: { hello: 'world' } })
  })

  it('does not deadlock when a queued JSON POST client aborts before its turn', async () => {
    const firstStarted = deferred()
    const releaseFirst = deferred()
    let queuedHandlerRuns = 0

    const app = createApp()
    app.get('/first', async (_request, response) => {
      firstStarted.resolve()
      await releaseFirst.promise
      response.json({ ok: true })
    })
    app.post('/queued', (_request, response) => {
      queuedHandlerRuns += 1
      response.json({ ok: true })
    })
    app.get('/third', (_request, response) => {
      response.json({ ok: true })
    })
    await startServer(app)

    const firstRequest = startRequest(baseUrl, '/first', 'GET')
    await withTimeout(firstStarted.promise)

    const queuedRequest = startJsonRequest(baseUrl, '/queued', 'POST', { n: 2 })
    const queuedOutcome = queuedRequest.promise.catch(() => undefined)
    await tick(150)
    queuedRequest.abort()
    await tick(150)

    const thirdRequest = startRequest(baseUrl, '/third', 'GET')
    releaseFirst.resolve()

    const firstResult = await withTimeout(firstRequest.promise)
    const thirdResult = await withTimeout(thirdRequest.promise)
    await queuedOutcome

    expect(firstResult.status).toBe(200)
    expect(thirdResult.status).toBe(200)
    expect(queuedHandlerRuns).toBe(0)
  })

  it('releases the gate when a post-headers handler error destroys the socket without ending the response', async () => {
    const order: string[] = []

    const app = createApp()
    app.get('/boom', (_request, response) => {
      order.push('boom')
      response.writeHead(200, { 'Content-Type': 'text/plain' })
      response.write('partial')
      throw new Error('boom after headers')
    })
    app.get('/ok', (_request, response) => {
      order.push('ok')
      response.json({ ok: true })
    })
    await startServer(app)

    const boomRequest = startRequest(baseUrl, '/boom', 'GET')
    const boomOutcome = boomRequest.promise.catch(() => undefined)
    await withTimeout(boomOutcome)

    const okResult = await withTimeout(startRequest(baseUrl, '/ok', 'GET').promise)

    expect(okResult.status).toBe(200)
    expect(order).toEqual(['boom', 'ok'])
  })

  it('releases the gate after an async post-headers error handled by the real error handler', async () => {
    const order: string[] = []

    const { app, serializer } = createAppWithErrorHandling()
    app.get('/boom', async (_request, response, next) => {
      order.push('boom')
      response.writeHead(200, { 'Content-Type': 'text/plain' })
      response.write('partial')
      await tick(10)
      next(new Error('async boom after headers'))
    })
    app.get('/ok', (_request, response) => {
      order.push('ok')
      response.json({ ok: true })
    })
    mountErrorHandling(app, serializer)
    await startServer(app)

    const boomRequest = startRequest(baseUrl, '/boom', 'GET')
    const boomOutcome = boomRequest.promise.catch(() => undefined)
    await withTimeout(boomOutcome)

    const okResult = await withTimeout(startRequest(baseUrl, '/ok', 'GET').promise)

    expect(okResult.status).toBe(200)
    expect(order).toEqual(['boom', 'ok'])
  })

  it('releases the gate after a sync post-headers throw handled by the real error handler', async () => {
    const order: string[] = []

    const { app, serializer } = createAppWithErrorHandling()
    app.get('/boom', (_request, response) => {
      order.push('boom')
      response.writeHead(200, { 'Content-Type': 'text/plain' })
      response.write('partial')
      throw new Error('sync boom after headers')
    })
    app.get('/ok', (_request, response) => {
      order.push('ok')
      response.json({ ok: true })
    })
    mountErrorHandling(app, serializer)
    await startServer(app)

    const boomRequest = startRequest(baseUrl, '/boom', 'GET')
    const boomOutcome = boomRequest.promise.catch(() => undefined)
    await withTimeout(boomOutcome)

    const okResult = await withTimeout(startRequest(baseUrl, '/ok', 'GET').promise)

    expect(okResult.status).toBe(200)
    expect(order).toEqual(['boom', 'ok'])
  })

  it('still holds the gate on a mid-handler abort when error handling is mounted', async () => {
    const firstStarted = deferred()
    const releaseFirst = deferred()
    const order: string[] = []

    const { app, serializer } = createAppWithErrorHandling()
    app.get('/first', async (_request, response) => {
      order.push('first-start')
      firstStarted.resolve()
      await releaseFirst.promise
      order.push('first-finish')
      try {
        response.json({ ok: true })
      } catch {
        order.push('first-send-failed')
      }
    })
    app.get('/second', (_request, response) => {
      order.push('second-start')
      response.json({ ok: true })
    })
    mountErrorHandling(app, serializer)
    await startServer(app)

    const firstRequest = startRequest(baseUrl, '/first', 'GET')
    const firstOutcome = firstRequest.promise.catch(() => undefined)
    await withTimeout(firstStarted.promise)

    const secondRequest = startRequest(baseUrl, '/second', 'GET')
    await tick(150)
    expect(order).toEqual(['first-start'])

    firstRequest.abort()
    await tick(200)
    expect(order).toEqual(['first-start'])

    releaseFirst.resolve()
    const secondResult = await withTimeout(secondRequest.promise)
    await firstOutcome

    expect(secondResult.status).toBe(200)
    expect(order).toEqual(['first-start', 'first-finish', 'second-start'])
  })

  it('releases the gate when a client abort is followed by a handler error', async () => {
    const boomStarted = deferred()
    const releaseBoom = deferred()
    const order: string[] = []

    const { app, serializer } = createAppWithErrorHandling()
    app.get('/boom', async (_request, response, next) => {
      order.push('boom-start')
      response.writeHead(200, { 'Content-Type': 'text/plain' })
      response.write('partial')
      boomStarted.resolve()
      await releaseBoom.promise
      order.push('boom-error')
      next(new Error('boom after abort'))
    })
    app.get('/ok', (_request, response) => {
      order.push('ok')
      response.json({ ok: true })
    })
    mountErrorHandling(app, serializer)
    await startServer(app)

    const boomRequest = startRequest(baseUrl, '/boom', 'GET')
    const boomOutcome = boomRequest.promise.catch(() => undefined)
    await withTimeout(boomStarted.promise)

    const okRequest = startRequest(baseUrl, '/ok', 'GET')
    await tick(150)
    expect(order).toEqual(['boom-start'])

    boomRequest.abort()
    await tick(200)
    // The abort alone must not open the gate while the handler is running.
    expect(order).toEqual(['boom-start'])

    releaseBoom.resolve()
    const okResult = await withTimeout(okRequest.promise)
    await boomOutcome

    expect(okResult.status).toBe(200)
    expect(order).toEqual(['boom-start', 'boom-error', 'ok'])
  })
})

describe('createHomeServerErrorHandler', () => {
  function createMocks(headersSent: boolean) {
    const logger = { error: jest.fn() }
    const error = new Error('boom') as Error & { type?: string }
    const request = { method: 'GET', url: '/boom', headers: {} }
    const response = {
      headersSent,
      locals: {},
      status: jest.fn(),
      send: jest.fn(),
    }
    response.status.mockReturnValue(response)
    const next = jest.fn()

    return { logger, error, request, response, next }
  }

  it('delegates to next when headers were already sent', () => {
    const { logger, error, request, response, next } = createMocks(true)
    const handler = createHomeServerErrorHandler(logger as never)

    handler(error as never, request as never, response as never, next)

    expect(logger.error).toHaveBeenCalled()
    expect(next).toHaveBeenCalledWith(error)
    expect(response.status).not.toHaveBeenCalled()
    expect(response.send).not.toHaveBeenCalled()
  })

  it('sends 413 for entity-too-large errors', () => {
    const { logger, error, request, response, next } = createMocks(false)
    error.type = 'entity.too.large'
    const handler = createHomeServerErrorHandler(logger as never)

    handler(error as never, request as never, response as never, next)

    expect(response.status).toHaveBeenCalledWith(413)
    expect(response.send).toHaveBeenCalledWith(expect.objectContaining({ error: expect.anything() }))
    expect(next).not.toHaveBeenCalled()
  })

  it('sends 500 for other errors', () => {
    const { logger, error, request, response, next } = createMocks(false)
    const handler = createHomeServerErrorHandler(logger as never)

    handler(error as never, request as never, response as never, next)

    expect(response.status).toHaveBeenCalledWith(500)
    expect(response.send).toHaveBeenCalledWith(expect.objectContaining({ error: expect.anything() }))
    expect(next).not.toHaveBeenCalled()
  })
})
