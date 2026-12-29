import * as express from 'express'
import * as http from 'http'
import { AddressInfo } from 'net'

import { createSqliteRequestSerializer } from './SqliteRequestSerializer'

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
): { promise: Promise<HttpResult>; abort: () => void } {
  let clientRequest: http.ClientRequest | undefined

  const promise = new Promise<HttpResult>((resolve, reject) => {
    clientRequest = http.request(`${baseUrl}${path}`, { method }, (response) => {
      const chunks: Buffer[] = []
      response.on('data', (chunk: Buffer) => chunks.push(chunk))
      response.on('end', () =>
        resolve({ status: response.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }),
      )
    })
    clientRequest.on('error', reject)
    clientRequest.end()
  })

  return {
    promise,
    abort: () => clientRequest?.destroy(),
  }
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
    app.use(createSqliteRequestSerializer())

    return app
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
})
