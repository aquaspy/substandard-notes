/**
 * @jest-environment jsdom
 */
import { ApplicationEvent, ApplicationInterface, InternalEventBusInterface } from '@standardnotes/services'

import { AutolockService } from './AutolockService'

const ONE_MINUTE = 60_000
const POLL_INTERVAL = 50

describe('AutolockService', () => {
  let service: AutolockService
  let lock: jest.Mock
  let hasPasscode: jest.Mock
  let storedInterval: number | undefined
  let documentHasFocus: boolean
  let appLocked: boolean
  let getValueMock: jest.Mock
  let deinitCalled = false
  let appEventObserver: ((event: ApplicationEvent) => Promise<void>) | undefined

  const flush = async () => {
    await jest.advanceTimersByTimeAsync(0)
  }

  const runPollTick = async () => {
    await jest.advanceTimersByTimeAsync(POLL_INTERVAL)
    await flush()
  }

  const setDocumentFocus = async (hasFocus: boolean) => {
    documentHasFocus = hasFocus
    await runPollTick()
  }

  const enableAutolock = async (interval = ONE_MINUTE) => {
    storedInterval = interval
    await service.onAppLaunch()
  }

  const blurAndArm = async () => {
    await setDocumentFocus(true)
    await setDocumentFocus(false)
  }

  beforeEach(async () => {
    deinitCalled = false
    jest.useFakeTimers()
    jest.setSystemTime(new Date('2026-01-01T12:00:00Z'))

    storedInterval = undefined
    documentHasFocus = true
    appLocked = false
    jest.spyOn(document, 'hasFocus').mockImplementation(() => documentHasFocus)

    lock = jest.fn().mockImplementation(async () => {
      appLocked = true
    })
    hasPasscode = jest.fn().mockReturnValue(true)

    const application = {
      isLaunched: jest.fn().mockReturnValue(true),
      addEventObserver: jest.fn().mockImplementation((observer: (event: ApplicationEvent) => Promise<void>) => {
        appEventObserver = observer
        return jest.fn()
      }),
      hasPasscode,
      lock,
      protections: { isLocked: jest.fn().mockImplementation(async () => appLocked) },
      getValue: (getValueMock = jest.fn().mockImplementation(async () => storedInterval)),
      setValue: jest.fn().mockImplementation(async (_key: string, value: number) => {
        storedInterval = value
      }),
      removeValue: jest.fn().mockImplementation(async () => {
        storedInterval = undefined
      }),
    } as unknown as ApplicationInterface

    const internalEventBus = {
      publish: jest.fn(),
      publishSync: jest.fn().mockResolvedValue(undefined),
    } as unknown as InternalEventBusInterface

    service = new AutolockService(application, internalEventBus)
    await flush()
  })

  afterEach(() => {
    if (!deinitCalled) {
      service.deinit()
    }
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  it('runs no timers while autolock is disabled', async () => {
    expect(jest.getTimerCount()).toBe(0)

    await setDocumentFocus(false)
    expect(jest.getTimerCount()).toBe(0)

    await jest.advanceTimersByTimeAsync(10 * ONE_MINUTE)
    expect(lock).not.toHaveBeenCalled()
  })

  it('starts polling on launch when autolock is enabled', async () => {
    expect(jest.getTimerCount()).toBe(0)

    storedInterval = ONE_MINUTE
    await appEventObserver?.(ApplicationEvent.Launched)
    await flush()

    expect(jest.getTimerCount()).toBe(1)
  })

  it('does not start a second poll when launch fires again while already polling', async () => {
    await enableAutolock()
    expect(jest.getTimerCount()).toBe(1)

    await service.onAppLaunch()
    expect(jest.getTimerCount()).toBe(1)
  })

  it('locks at the configured interval after the window loses focus', async () => {
    await enableAutolock()
    await blurAndArm()

    await jest.advanceTimersByTimeAsync(ONE_MINUTE - 1)
    expect(lock).not.toHaveBeenCalled()

    /* The poll checks the deadline strictly (`>`), so the lock lands on the first tick past it. */
    await jest.advanceTimersByTimeAsync(51)
    await flush()
    expect(lock).toHaveBeenCalledTimes(1)
  })

  it('locks immediately for the Immediate interval', async () => {
    await enableAutolock(1)
    await blurAndArm()

    await jest.advanceTimersByTimeAsync(POLL_INTERVAL)
    await flush()
    expect(lock).toHaveBeenCalledTimes(1)
  })

  it('cancels autolock when focus returns before the deadline, and locks on a later blur', async () => {
    await enableAutolock()
    await blurAndArm()

    await jest.advanceTimersByTimeAsync(30_000)
    await setDocumentFocus(true)
    await jest.advanceTimersByTimeAsync(2 * ONE_MINUTE)
    expect(lock).not.toHaveBeenCalled()

    await setDocumentFocus(false)
    await jest.advanceTimersByTimeAsync(ONE_MINUTE + POLL_INTERVAL)
    await flush()
    expect(lock).toHaveBeenCalledTimes(1)
  })

  it('does not postpone the deadline on duplicate focus-loss ticks', async () => {
    await enableAutolock()
    await blurAndArm()

    await jest.advanceTimersByTimeAsync(30_000)
    await setDocumentFocus(false)

    await jest.advanceTimersByTimeAsync(ONE_MINUTE - 30_000 - POLL_INTERVAL - 1)
    expect(lock).not.toHaveBeenCalled()

    await jest.advanceTimersByTimeAsync(51)
    await flush()
    expect(lock).toHaveBeenCalledTimes(1)
  })

  it('locks on the next poll when the deadline passed while the app was suspended', async () => {
    await enableAutolock()
    await blurAndArm()

    jest.setSystemTime(new Date(Date.now() + 5 * ONE_MINUTE))
    await runPollTick()
    await flush()

    expect(lock).toHaveBeenCalledTimes(1)
  })

  it('locks instead of cancelling when focus returns after the deadline passed during suspend', async () => {
    await enableAutolock()
    await blurAndArm()

    jest.setSystemTime(new Date(Date.now() + 5 * ONE_MINUTE))
    documentHasFocus = true
    await runPollTick()
    await flush()

    expect(lock).toHaveBeenCalledTimes(1)

    await jest.advanceTimersByTimeAsync(ONE_MINUTE)
    await flush()
    expect(lock).toHaveBeenCalledTimes(1)
  })

  it('does not lock when the application is already locked', async () => {
    appLocked = true
    await enableAutolock()
    await blurAndArm()

    await jest.advanceTimersByTimeAsync(ONE_MINUTE + 1_000)
    await flush()

    expect(lock).not.toHaveBeenCalled()
  })

  it('stops polling when the interval is set to Off while hidden', async () => {
    await enableAutolock()
    await blurAndArm()

    await jest.advanceTimersByTimeAsync(30_000)
    await service.setAutoLockInterval(0)
    expect(jest.getTimerCount()).toBe(0)

    await jest.advanceTimersByTimeAsync(5 * ONE_MINUTE)
    expect(lock).not.toHaveBeenCalled()
  })

  it('starts polling when an interval is set while the window is unfocused', async () => {
    documentHasFocus = false
    expect(jest.getTimerCount()).toBe(0)

    await service.setAutoLockInterval(ONE_MINUTE)
    expect(jest.getTimerCount()).toBe(1)

    await setDocumentFocus(true)
    await setDocumentFocus(false)
    await jest.advanceTimersByTimeAsync(ONE_MINUTE + POLL_INTERVAL)
    await flush()
    expect(lock).toHaveBeenCalledTimes(1)
  })

  it('keeps the original deadline when the interval changes while hidden', async () => {
    await enableAutolock()
    await blurAndArm()

    await jest.advanceTimersByTimeAsync(10_000)
    await service.setAutoLockInterval(1)

    await jest.advanceTimersByTimeAsync(ONE_MINUTE - 10_000 - 1)
    expect(lock).not.toHaveBeenCalled()

    await jest.advanceTimersByTimeAsync(51)
    await flush()
    expect(lock).toHaveBeenCalledTimes(1)
  })

  it('stops polling when the autolock preference is deleted', async () => {
    await enableAutolock()
    await blurAndArm()

    await service.deleteAutolockPreference()
    expect(jest.getTimerCount()).toBe(0)

    await jest.advanceTimersByTimeAsync(5 * ONE_MINUTE)
    expect(lock).not.toHaveBeenCalled()
  })

  it('stops polling on sign-out and restarts when autolock becomes active again', async () => {
    await enableAutolock()
    await blurAndArm()

    await jest.advanceTimersByTimeAsync(10_000)
    await appEventObserver?.(ApplicationEvent.SignedOut)
    await flush()
    expect(jest.getTimerCount()).toBe(0)

    await jest.advanceTimersByTimeAsync(5 * ONE_MINUTE)
    expect(lock).not.toHaveBeenCalled()

    await service.setAutoLockInterval(ONE_MINUTE)
    expect(jest.getTimerCount()).toBe(1)

    await blurAndArm()
    await jest.advanceTimersByTimeAsync(ONE_MINUTE + POLL_INTERVAL)
    await flush()
    expect(lock).toHaveBeenCalledTimes(1)
  })

  it('does not start polling after deinit when the interval read resolves late', async () => {
    let resolveInterval!: (value: number) => void
    getValueMock.mockImplementationOnce(
      () =>
        new Promise<number>((resolve) => {
          resolveInterval = resolve
        }),
    )

    const launching = service.onAppLaunch()
    service.deinit()
    deinitCalled = true
    resolveInterval(ONE_MINUTE)
    await launching
    await flush()

    expect(jest.getTimerCount()).toBe(0)
    await jest.advanceTimersByTimeAsync(5 * ONE_MINUTE)
    expect(lock).not.toHaveBeenCalled()
  })

  it('stops polling on deinit', async () => {
    await enableAutolock()
    expect(jest.getTimerCount()).toBe(1)

    service.deinit()
    deinitCalled = true
    expect(jest.getTimerCount()).toBe(0)

    await setDocumentFocus(false)
    await jest.advanceTimersByTimeAsync(5 * ONE_MINUTE)
    expect(lock).not.toHaveBeenCalled()
  })
})
