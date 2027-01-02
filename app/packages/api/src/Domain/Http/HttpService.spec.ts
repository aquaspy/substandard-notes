import { Session, SessionToken } from '@standardnotes/domain-core'
import { Environment } from '@standardnotes/models'
import { HttpRequest, HttpResponse, HttpStatusCode } from '@standardnotes/responses'
import { LoggerInterface, joinPaths } from '@standardnotes/utils'
import { ApiVersion } from '../Api'
import { SessionRefreshResponseBody } from '../Response/Auth/SessionRefreshResponseBody'
import { Paths } from '../Server/Auth/Paths'
import { HttpService } from './HttpService'
import { RequestHandlerInterface } from './RequestHandlerInterface'

const host = 'https://app.example.com'
const itemsPath = '/v1/items'
const itemsUrl = joinPaths(host, itemsPath)
const refreshUrl = joinPaths(host, Paths.v1.refreshSession)

type RecordedCall = { url: string; authentication?: string }

function expiredResponse(): HttpResponse {
  return {
    status: HttpStatusCode.ExpiredAccessToken,
    data: { error: { message: 'Access token expired' } },
  }
}

function successResponse(): HttpResponse {
  return { status: HttpStatusCode.Success, data: { ok: true } }
}

function refreshSuccessResponse(): HttpResponse<SessionRefreshResponseBody> {
  return {
    status: HttpStatusCode.Success,
    data: {
      session: {
        access_token: 'access-token-new',
        refresh_token: 'refresh-token-new',
        access_expiration: 9999999999,
        refresh_expiration: 9999999999,
        readonly_access: false,
      },
    },
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/** Drains pending microtasks so parked request continuations can run. */
function flush(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

function createService() {
  const logger: LoggerInterface = {} as jest.Mocked<LoggerInterface>
  const service = new HttpService(Environment.Web, 'appVersion', 'snjsVersion', ApiVersion.v1, logger)
  service.setHost(host)
  service.setCallbacks(jest.fn(), jest.fn())

  const accessToken = SessionToken.create('access-token-old', 9999999999).getValue()
  const refreshToken = SessionToken.create('refresh-token-old', 9999999999).getValue()
  service.setSession(Session.create(accessToken, refreshToken, false).getValue())

  const handleRequest = jest.fn<Promise<HttpResponse>, [HttpRequest]>()
  /* runHttp mutates and reuses the same request object on retries, so the
     authentication value must be snapshotted when the call is made. */
  const recordedCalls: RecordedCall[] = []
  service['requestHandler'] = {
    handleRequest: (httpRequest: HttpRequest) => {
      recordedCalls.push({ url: httpRequest.url, authentication: httpRequest.authentication })
      return handleRequest(httpRequest)
    },
  } as unknown as RequestHandlerInterface

  return { service, handleRequest, recordedCalls }
}

function callsTo(recordedCalls: RecordedCall[], url: string): RecordedCall[] {
  return recordedCalls.filter((call) => call.url === url)
}

describe('HttpService session refresh concurrency', () => {
  it('clears the in-progress refresh when refreshSession() throws, so later requests are not wedged', async () => {
    const { service, handleRequest, recordedCalls } = createService()

    handleRequest.mockImplementation((httpRequest) => {
      if (httpRequest.url === refreshUrl) {
        return Promise.reject(new Error('network down'))
      }
      return Promise.resolve(expiredResponse())
    })

    const response = await service.get(itemsPath)

    /* The failed refresh surfaces as the original failed response, not as a
       thrown error, and the in-progress marker is cleared. */
    expect(response.status).toBe(HttpStatusCode.ExpiredAccessToken)
    expect(service['inProgressRefreshSessionPromise']).toBeUndefined()
    expect(callsTo(recordedCalls, refreshUrl)).toHaveLength(1)

    /* A subsequent request must not stay parked on the failed refresh. */
    handleRequest.mockImplementation(() => Promise.resolve(successResponse()))
    const next = await service.get(itemsPath)
    expect(next.status).toBe(HttpStatusCode.Success)
    expect(next.data).toEqual({ ok: true })
  })

  it('does not retry with the expired token when a concurrent refresh fails', async () => {
    const { service, handleRequest, recordedCalls } = createService()
    const refreshResponse = deferred<HttpResponse<SessionRefreshResponseBody>>()
    const refreshStarted = deferred<void>()

    handleRequest.mockImplementation((httpRequest) => {
      if (httpRequest.url === refreshUrl) {
        refreshStarted.resolve()
        return refreshResponse.promise
      }
      return Promise.resolve(expiredResponse())
    })

    const first = service.get(itemsPath)
    const second = service.get(itemsPath)

    await refreshStarted.promise
    /* Let both requests process their 498 and park on the shared refresh. */
    await flush()

    /* The shared refresh fails, e.g. because the refresh token was revoked. */
    refreshResponse.resolve({
      status: HttpStatusCode.Unauthorized,
      data: { error: { message: 'Invalid refresh token' } },
    })

    const [firstResponse, secondResponse] = await Promise.all([first, second])

    expect(firstResponse.status).toBe(HttpStatusCode.ExpiredAccessToken)
    expect(secondResponse.status).toBe(HttpStatusCode.ExpiredAccessToken)

    /* Exactly the two initial sends hit the resource: the request that
       waited on the failed refresh returned its failed response instead of
       retrying with the expired token, and no second refresh was started. */
    expect(callsTo(recordedCalls, itemsUrl)).toHaveLength(2)
    expect(callsTo(recordedCalls, refreshUrl)).toHaveLength(1)
    expect(service['inProgressRefreshSessionPromise']).toBeUndefined()
  })

  it('retries with the renewed token when the shared refresh succeeds', async () => {
    const { service, handleRequest, recordedCalls } = createService()
    const refreshResponse = deferred<HttpResponse<SessionRefreshResponseBody>>()
    const refreshStarted = deferred<void>()

    handleRequest.mockImplementation((httpRequest) => {
      if (httpRequest.url === refreshUrl) {
        refreshStarted.resolve()
        return refreshResponse.promise
      }
      if (httpRequest.authentication === 'access-token-new') {
        return Promise.resolve(successResponse())
      }
      return Promise.resolve(expiredResponse())
    })

    const first = service.get(itemsPath)
    const second = service.get(itemsPath)

    await refreshStarted.promise
    await flush()

    refreshResponse.resolve(refreshSuccessResponse())

    const [firstResponse, secondResponse] = await Promise.all([first, second])

    expect(firstResponse.status).toBe(HttpStatusCode.Success)
    expect(secondResponse.status).toBe(HttpStatusCode.Success)

    const resourceCalls = callsTo(recordedCalls, itemsUrl)
    expect(resourceCalls).toHaveLength(4)
    expect(resourceCalls.filter((call) => call.authentication === 'access-token-old')).toHaveLength(2)
    expect(resourceCalls.filter((call) => call.authentication === 'access-token-new')).toHaveLength(2)
    expect(callsTo(recordedCalls, refreshUrl)).toHaveLength(1)
    expect((service['session'] as Session).accessToken.value).toBe('access-token-new')
  })

  it('sends requests that arrive during a refresh with the renewed token', async () => {
    const { service, handleRequest, recordedCalls } = createService()
    const refreshResponse = deferred<HttpResponse<SessionRefreshResponseBody>>()
    const refreshStarted = deferred<void>()

    handleRequest.mockImplementation((httpRequest) => {
      if (httpRequest.url === refreshUrl) {
        refreshStarted.resolve()
        return refreshResponse.promise
      }
      if (httpRequest.authentication === 'access-token-new') {
        return Promise.resolve(successResponse())
      }
      return Promise.resolve(expiredResponse())
    })

    const first = service.get(itemsPath)
    await refreshStarted.promise

    /* Arrives while the refresh is in progress and parks on it before
       sending anything. */
    const second = service.get(itemsPath)
    await flush()
    expect(callsTo(recordedCalls, itemsUrl)).toHaveLength(1)

    refreshResponse.resolve(refreshSuccessResponse())

    const [firstResponse, secondResponse] = await Promise.all([first, second])
    expect(firstResponse.status).toBe(HttpStatusCode.Success)
    expect(secondResponse.status).toBe(HttpStatusCode.Success)

    const resourceCalls = callsTo(recordedCalls, itemsUrl)
    expect(resourceCalls).toHaveLength(3)
    expect(resourceCalls.filter((call) => call.authentication === 'access-token-old')).toHaveLength(1)
    expect(resourceCalls.filter((call) => call.authentication === 'access-token-new')).toHaveLength(2)
  })

  it('retries without refreshing when the session was renewed while the request was in flight', async () => {
    const { service, handleRequest, recordedCalls } = createService()
    const resourceResponse = deferred<HttpResponse>()

    handleRequest.mockImplementation((httpRequest) => {
      if (httpRequest.authentication === 'access-token-new') {
        return Promise.resolve(successResponse())
      }
      return resourceResponse.promise
    })

    const pending = service.get(itemsPath)
    await flush()

    /* Another flow renews the session while this request is in flight. */
    const accessToken = SessionToken.create('access-token-new', 9999999999).getValue()
    const refreshToken = SessionToken.create('refresh-token-new', 9999999999).getValue()
    service.setSession(Session.create(accessToken, refreshToken, false).getValue())

    resourceResponse.resolve(expiredResponse())
    const response = await pending

    expect(response.status).toBe(HttpStatusCode.Success)
    expect(callsTo(recordedCalls, refreshUrl)).toHaveLength(0)
    const resourceCalls = callsTo(recordedCalls, itemsUrl)
    expect(resourceCalls).toHaveLength(2)
    expect(resourceCalls[0].authentication).toBe('access-token-old')
    expect(resourceCalls[1].authentication).toBe('access-token-new')
  })
})
