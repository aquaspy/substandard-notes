import type { NextFunction, Request, Response } from 'express'

/**
 * Serializes every HTTP request through a single FIFO gate.
 *
 * The home server talks to SQLite through better-sqlite3 with one shared
 * connection per service, so two handlers running at the same time can
 * interleave statements (and transactions) on the shared QueryRunner.
 * Reads are gated too: a GET that runs while a write transaction is open
 * can observe uncommitted rows. This includes the legacy mutating GET
 * routes, which are ordinary GETs as far as Express routing is concerned.
 */
export function createSqliteRequestSerializer(): (request: Request, response: Response, next: NextFunction) => void {
  let locked = false
  const waiters: Waiter[] = []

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

  return (request: Request, response: Response, next: NextFunction) => {
    if (isClientGone(request, response)) {
      return
    }

    let started = false
    let released = false

    function releaseOnce(): void {
      if (released || !started) {
        return
      }
      released = true
      locked = false
      pump()
    }

    function cleanupQueuedListeners(): void {
      request.removeListener('aborted', onClientGoneWhileQueued)
      request.removeListener('close', onClientGoneWhileQueued)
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
      if (!started && isClientGone(request, response)) {
        cancel()
      }
    }

    function onResponseClose(): void {
      // The client disconnected. If the handler already produced its
      // response, its database work has finished and the gate can open.
      // While the handler is still running, keep the gate closed: letting
      // the next request in would enter BEGIN IMMEDIATE on the shared
      // connection while this transaction is still open. The finish and
      // end() handlers release the gate once the handler settles.
      if (response.writableEnded) {
        setImmediate(releaseOnce)
      }
    }

    function start(): void {
      started = true
      cleanupQueuedListeners()

      if (isClientGone(request, response)) {
        releaseOnce()
        return
      }

      response.once('finish', releaseOnce)
      response.once('close', onResponseClose)

      const originalEnd = response.end.bind(response) as unknown as (...args: unknown[]) => Response
      response.end = ((...args: unknown[]) => {
        const result = originalEnd(...args)
        setImmediate(releaseOnce)
        return result
      }) as unknown as Response['end']

      try {
        next()
      } catch (error) {
        releaseOnce()
        next(error)
      }
    }

    const waiter: Waiter = {
      start,
      cancel,
      isGone: () => !started && isClientGone(request, response),
    }

    if (!locked && waiters.length === 0) {
      locked = true
      start()
      return
    }

    waiters.push(waiter)
    request.once('aborted', onClientGoneWhileQueued)
    request.once('close', onClientGoneWhileQueued)
    response.once('close', onClientGoneWhileQueued)
  }
}

type Waiter = {
  start: () => void
  cancel: () => void
  isGone: () => boolean
}

function isClientGone(request: Request, response: Response): boolean {
  return request.aborted || request.destroyed || response.writableEnded || response.destroyed
}
