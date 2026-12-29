import type { NextFunction, Request, Response, RequestHandler, ErrorRequestHandler } from 'express'

/**
 * Serializes every HTTP request through a single FIFO gate.
 *
 * The home server talks to SQLite through better-sqlite3 with one shared
 * connection per service, so two handlers running at the same time can
 * interleave statements (and transactions) on the shared QueryRunner.
 * Reads are gated too: a GET that runs while a write transaction is open
 * can observe uncommitted rows. This includes the legacy mutating GET
 * routes, which are ordinary GETs as far as Express routing is concerned.
 *
 * Disconnect detection is response-side only. The body parsers
 * (express.json()/raw()/text()) run before this middleware, so by the
 * time a request arrives here its body may already be fully consumed:
 * on Node >= 16 a consumed request is `destroyed` and emits 'close'
 * without the client having gone anywhere (for a gzip body the request
 * is already `destroyed` on arrival). Treating request state as a
 * disconnect drops live JSON/gzip POSTs. The response, by contrast, is
 * untouched until the handler produces output, so
 * `response.destroyed || response.writableEnded` — plus the response
 * 'close' event — is the only reliable "client is gone" signal here.
 *
 * Mount `middleware` before the routes and `errorMiddleware` after the
 * routes (after the app's own error handler). Express only walks its
 * layer stack forward, so an error layer registered before the routes
 * is never reached by a route error. `errorMiddleware` marks the
 * request settled when an error propagates past the handlers, which
 * lets the response 'close' handler release the gate instead of
 * deadlocking when finalhandler destroys the socket after headers
 * were sent. A plain client abort never reaches `errorMiddleware`, so
 * the gate still stays closed until the running handler settles.
 */
export function createSqliteRequestSerializer(): {
  middleware: RequestHandler
  errorMiddleware: ErrorRequestHandler
} {
  let locked = false
  const waiters: Waiter[] = []
  const stateByRequest = new WeakMap<Request, SerializerRequestState>()

  function pump(): void {
    while (!locked && waiters.length > 0) {
      const waiter = waiters.shift() as Waiter
      if (waiter.isGone()) {
        waiter.cancel()
        continue
      }
      locked = true
      waiter.start()
    }
  }

  const middleware: RequestHandler = (request: Request, response: Response, next: NextFunction) => {
    if (isResponseGone(response)) {
      return
    }

    let started = false
    let released = false
    // True once downstream dispatch has settled the response: end() was
    // called, the response finished, or an error destroyed the socket
    // during synchronous dispatch. A client abort while the handler is
    // still running also closes the response, but does not settle it —
    // in that case the gate must stay closed until the handler settles,
    // because its transaction may still be open on the shared
    // connection. The handler's eventual end() call settles it then.
    const state: SerializerRequestState = {
      settled: false,
      releaseOnce,
    }
    stateByRequest.set(request, state)

    function releaseOnce(): void {
      if (released || !started) {
        return
      }
      released = true
      stateByRequest.delete(request)
      locked = false
      pump()
    }

    function cleanupQueuedListeners(): void {
      response.removeListener('close', onClientGoneWhileQueued)
    }

    function cancel(): void {
      const index = waiters.indexOf(waiter)
      if (index >= 0) {
        waiters.splice(index, 1)
      }
      cleanupQueuedListeners()
    }

    function onClientGoneWhileQueued(): void {
      if (!started && isResponseGone(response)) {
        cancel()
      }
    }

    function onResponseClose(): void {
      // 'close' after a finished response is the normal end of the
      // request. 'close' before that means either the client aborted
      // (handler may still be running — keep the gate closed; the
      // finish/end() handlers release it once the handler settles) or
      // an error destroyed the socket after the handler settled
      // (release so the gate cannot deadlock).
      if (response.writableFinished || state.settled) {
        setImmediate(releaseOnce)
      }
    }

    function start(): void {
      started = true
      cleanupQueuedListeners()

      if (isResponseGone(response)) {
        releaseOnce()
        return
      }

      response.once('finish', () => {
        state.settled = true
        releaseOnce()
      })
      response.once('close', onResponseClose)

      const originalEnd = response.end.bind(response) as unknown as (...args: unknown[]) => Response
      response.end = ((...args: unknown[]) => {
        const result = originalEnd(...args)
        state.settled = true
        setImmediate(releaseOnce)
        return result
      }) as unknown as Response['end']

      try {
        next()
      } catch (error) {
        state.settled = true
        releaseOnce()
        next(error)
        return
      }

      // Express routes synchronous handler throws to error handling
      // inside the next() dispatch above. When headers were already
      // sent, finalhandler destroys the socket instead of ending the
      // response, so neither 'finish' nor end() ever fires; the socket
      // already being destroyed when dispatch returns is how that
      // settled-by-error state is observable. An async handler that is
      // still running when its client aborts leaves the socket intact
      // at this point, so it is not marked settled here. Async
      // post-headers errors are marked settled by errorMiddleware.
      if (response.destroyed || response.socket?.destroyed) {
        state.settled = true
        setImmediate(releaseOnce)
      }
    }

    const waiter: Waiter = {
      start,
      cancel,
      isGone: () => !started && isResponseGone(response),
    }

    if (!locked && waiters.length === 0) {
      locked = true
      start()
      return
    }

    waiters.push(waiter)
    response.once('close', onClientGoneWhileQueued)
  }

  const errorMiddleware: ErrorRequestHandler = (
    error: Error,
    request: Request,
    response: Response,
    next: NextFunction,
  ) => {
    const state = stateByRequest.get(request)
    if (state) {
      state.settled = true
      if (!response.socket || response.socket.destroyed || response.destroyed || response.writableEnded) {
        setImmediate(state.releaseOnce)
      }
    }
    next(error)
  }

  return { middleware, errorMiddleware }
}

type SerializerRequestState = {
  settled: boolean
  releaseOnce: () => void
}

type Waiter = {
  start: () => void
  cancel: () => void
  isGone: () => boolean
}

function isResponseGone(response: Response): boolean {
  return response.destroyed || response.writableEnded
}
