import type { NextFunction, Request, Response } from 'express'
import type { Logger } from 'winston'

export function createHomeServerErrorHandler(logger: Logger) {
  return (error: Record<string, unknown>, request: Request, response: Response, next: NextFunction): void => {
    logger.error(`${error.stack}`, {
      method: request.method,
      url: request.url,
      snjs: request.headers['x-snjs-version'],
      application: request.headers['x-application-version'],
      userId: response.locals.user ? response.locals.user.uuid : undefined,
    })

    if (response.headersSent) {
      return next(error)
    }

    if ('type' in error && error.type === 'entity.too.large') {
      response.status(413).send({
        error: {
          message: 'The request payload is too large.',
        },
      })

      return
    }

    response.status(500).send({
      error: {
        message:
          "Unfortunately, we couldn't handle your request. Please try again or contact our support if the error persists.",
      },
    })
  }
}
