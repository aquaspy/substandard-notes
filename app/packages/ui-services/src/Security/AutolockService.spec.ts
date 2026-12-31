/**
 * @jest-environment jsdom
 */
import { ApplicationInterface, InternalEventBusInterface } from '@standardnotes/services'

import { AutolockService } from './AutolockService'

const ONE_MINUTE = 60_000
const FIVE_MINUTES = 300_000

describe('AutolockService', () => {
  let service: AutolockService
  let lock: jest.Mock
  let isLocked: jest.Mock
  let hasPasscode: jest.Mock
  let storedInterval: number | undefined
  let documentHidden: boolean
  let documentHasFocus: boolean
  let getValueMock: jest.Mock
  let deinitCalled = false

  const flush = async () => {
    await jest.advanceTimersByTimeAsync(0)
  }

  const blurWindow = async () => {
    documentHasFocus = false
    window.dispatchEvent(new window.Event('blur'))
    await flush()
  }

  const focusWindow = async () => {
    documentHasFocus = true
    window.dispatchEvent(new window.Event('focus'))
    await flush()
  }

  const hideTab = async () => {
    documentHasFocus = false
    documentHidden = true
    document.dispatchEvent(new window.Event('visibilitychange'))
    await flush()
  }

  const showTab = async () => {
    documentHasFocus = true
    documentHidden = false
    document.dispatchEvent(new window.Event('visibilitychange'))
    await flush()
  }

  const showTabWhileUnfocused = async () => {
    documentHasFocus = false
    documentHidden = false
    document.dispatchEvent(new window.Event('visibilitychange'))
    await flush()
  }

  beforeEach(async () => {
    deinitCalled = false
    jest.useFakeTimers()
    jest.setSystemTime(new Date('2026-01-01T12:00:00Z'))

    storedInterval = undefined
    documentHidden = false
    documentHasFocus = true
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => documentHidden,
    })
    jest.spyOn(document, 'hasFocus').mockImplementation(() => documentHasFocus)

    lock = jest.fn().mockResolvedValue(undefined)
    isLocked = jest.fn().mockResolvedValue(false)
    hasPasscode = jest.fn().mockReturnValue(true)

    const application = {
      isLaunched: jest.fn().mockReturnValue(true),
      addEventObserver: jest.fn().mockReturnValue(jest.fn()),
      hasPasscode,
      lock,
      protections: { isLocked },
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

    await blurWindow()
    expect(jest.getTimerCount()).toBe(0)

    await jest.advanceTimersByTimeAsync(10 * ONE_MINUTE)
    expect(lock).not.toHaveBeenCalled()
  })

  it('runs no timers while visible even when autolock is enabled', async () => {
    storedInterval = ONE_MINUTE
    expect(jest.getTimerCount()).toBe(0)

    await jest.advanceTimersByTimeAsync(10 * ONE_MINUTE)
    expect(lock).not.toHaveBeenCalled()
  })

  it('locks exactly at the configured interval after window blur', async () => {
    storedInterval = ONE_MINUTE

    await blurWindow()
    await jest.advanceTimersByTimeAsync(ONE_MINUTE - 1)
    expect(lock).not.toHaveBeenCalled()

    await jest.advanceTimersByTimeAsync(1)
    await flush()
    expect(lock).toHaveBeenCalledTimes(1)
  })

  it('locks exactly at the configured interval after the tab is hidden', async () => {
    storedInterval = ONE_MINUTE

    await hideTab()
    await jest.advanceTimersByTimeAsync(ONE_MINUTE - 1)
    expect(lock).not.toHaveBeenCalled()

    await jest.advanceTimersByTimeAsync(1)
    await flush()
    expect(lock).toHaveBeenCalledTimes(1)
  })

  it('locks immediately for the Immediate interval', async () => {
    storedInterval = 1

    await blurWindow()
    await jest.advanceTimersByTimeAsync(1)
    await flush()
    expect(lock).toHaveBeenCalledTimes(1)
  })

  it('cancels the timer when the window regains focus before the deadline', async () => {
    storedInterval = ONE_MINUTE

    await blurWindow()
    await jest.advanceTimersByTimeAsync(30_000)
    await focusWindow()
    await jest.advanceTimersByTimeAsync(2 * ONE_MINUTE)
    expect(lock).not.toHaveBeenCalled()

    await blurWindow()
    await jest.advanceTimersByTimeAsync(ONE_MINUTE)
    await flush()
    expect(lock).toHaveBeenCalledTimes(1)
  })

  it('cancels the timer when the tab becomes visible before the deadline', async () => {
    storedInterval = ONE_MINUTE

    await hideTab()
    await jest.advanceTimersByTimeAsync(30_000)
    await showTab()
    await jest.advanceTimersByTimeAsync(2 * ONE_MINUTE)
    expect(lock).not.toHaveBeenCalled()
  })

  it('keeps the original deadline when an unfocused window becomes visible', async () => {
    storedInterval = ONE_MINUTE

    await blurWindow()
    await jest.advanceTimersByTimeAsync(10_000)
    await hideTab()
    await jest.advanceTimersByTimeAsync(20_000)

    // The covering window goes away: the document becomes visible while
    // another window still has focus. This must neither cancel nor
    // postpone autolock, since no further blur will ever fire.
    await showTabWhileUnfocused()
    expect(jest.getTimerCount()).toBe(1)

    await jest.advanceTimersByTimeAsync(ONE_MINUTE - 30_000 - 1)
    expect(lock).not.toHaveBeenCalled()

    await jest.advanceTimersByTimeAsync(1)
    await flush()
    expect(lock).toHaveBeenCalledTimes(1)
  })

  it('does not cancel autolock on a focus event while the document is still hidden', async () => {
    storedInterval = ONE_MINUTE

    await hideTab()
    await jest.advanceTimersByTimeAsync(30_000)
    await focusWindow()

    await jest.advanceTimersByTimeAsync(30_000)
    await flush()
    expect(lock).toHaveBeenCalledTimes(1)
  })

  it('runs no timers after returning to the focused visible window', async () => {
    storedInterval = ONE_MINUTE

    await blurWindow()
    expect(jest.getTimerCount()).toBe(1)

    await focusWindow()
    expect(jest.getTimerCount()).toBe(0)

    await jest.advanceTimersByTimeAsync(2 * ONE_MINUTE)
    expect(lock).not.toHaveBeenCalled()
  })

  it('does not postpone the deadline on duplicate hidden signals', async () => {
    storedInterval = ONE_MINUTE

    await blurWindow()
    await jest.advanceTimersByTimeAsync(30_000)
    await hideTab()
    await jest.advanceTimersByTimeAsync(30_000)
    await flush()
    expect(lock).toHaveBeenCalledTimes(1)
  })

  it('locks when the timer fires late after sleep/resume', async () => {
    storedInterval = ONE_MINUTE

    await blurWindow()

    jest.setSystemTime(new Date(Date.now() + 5 * ONE_MINUTE))
    jest.runOnlyPendingTimers()
    await flush()

    expect(lock).toHaveBeenCalledTimes(1)
  })

  it('locks within a second of resume after sleep although the monotonic timer did not advance', async () => {
    storedInterval = ONE_MINUTE

    await blurWindow()

    // Simulate OS suspend/resume: the wall clock jumps past the deadline
    // while the monotonic timer does not advance and no focus or
    // visibility event arrives (the window stays unfocused).
    jest.setSystemTime(new Date(Date.now() + 5 * ONE_MINUTE))
    expect(lock).not.toHaveBeenCalled()

    await jest.advanceTimersByTimeAsync(1_000)
    await flush()
    expect(lock).toHaveBeenCalledTimes(1)
  })

  it('locks when focus returns after the deadline already passed during sleep', async () => {
    storedInterval = ONE_MINUTE

    await blurWindow()

    jest.setSystemTime(new Date(Date.now() + 5 * ONE_MINUTE))
    await focusWindow()

    expect(lock).toHaveBeenCalledTimes(1)

    await jest.advanceTimersByTimeAsync(ONE_MINUTE)
    await flush()
    expect(lock).toHaveBeenCalledTimes(1)
  })

  it('does not lock when the application is already locked', async () => {
    storedInterval = ONE_MINUTE
    isLocked.mockResolvedValue(true)

    await blurWindow()
    await jest.advanceTimersByTimeAsync(ONE_MINUTE)
    await flush()

    expect(lock).not.toHaveBeenCalled()
  })

  it('does not lock when there is no passcode', async () => {
    storedInterval = ONE_MINUTE
    hasPasscode.mockReturnValue(false)

    await blurWindow()
    await jest.advanceTimersByTimeAsync(ONE_MINUTE)
    await flush()

    expect(lock).not.toHaveBeenCalled()
  })

  it('stops the mechanism when the interval is set to Off while hidden', async () => {
    storedInterval = ONE_MINUTE

    await blurWindow()
    await jest.advanceTimersByTimeAsync(30_000)
    await service.setAutoLockInterval(0)
    await jest.advanceTimersByTimeAsync(5 * ONE_MINUTE)

    expect(lock).not.toHaveBeenCalled()
  })

  it('starts the mechanism when an interval is set while hidden', async () => {
    await blurWindow()
    expect(jest.getTimerCount()).toBe(0)

    await service.setAutoLockInterval(ONE_MINUTE)
    await jest.advanceTimersByTimeAsync(ONE_MINUTE - 1)
    expect(lock).not.toHaveBeenCalled()

    await jest.advanceTimersByTimeAsync(1)
    await flush()
    expect(lock).toHaveBeenCalledTimes(1)
  })

  it('re-arms with the new interval when the setting changes while hidden', async () => {
    storedInterval = FIVE_MINUTES

    await blurWindow()
    await jest.advanceTimersByTimeAsync(30_000)
    await service.setAutoLockInterval(ONE_MINUTE)

    await jest.advanceTimersByTimeAsync(ONE_MINUTE - 30_000 - 1)
    expect(lock).not.toHaveBeenCalled()

    await jest.advanceTimersByTimeAsync(1)
    await flush()
    expect(lock).toHaveBeenCalledTimes(1)
  })

  it('stops the mechanism when the autolock preference is deleted', async () => {
    storedInterval = ONE_MINUTE

    await blurWindow()
    await service.deleteAutolockPreference()
    await jest.advanceTimersByTimeAsync(5 * ONE_MINUTE)

    expect(lock).not.toHaveBeenCalled()
  })

  it('does not arm a timer when focus returns while the interval is still being read', async () => {
    let resolveInterval!: (value: number) => void
    getValueMock.mockImplementationOnce(
      () =>
        new Promise<number>((resolve) => {
          resolveInterval = resolve
        }),
    )

    await blurWindow()
    await focusWindow()
    resolveInterval(ONE_MINUTE)
    await flush()

    expect(jest.getTimerCount()).toBe(0)
    await jest.advanceTimersByTimeAsync(5 * ONE_MINUTE)
    expect(lock).not.toHaveBeenCalled()
  })

  it('stops monitoring on deinit', async () => {
    storedInterval = ONE_MINUTE

    await blurWindow()
    service.deinit()
    deinitCalled = true

    expect(jest.getTimerCount()).toBe(0)
    await jest.advanceTimersByTimeAsync(5 * ONE_MINUTE)
    expect(lock).not.toHaveBeenCalled()

    await blurWindow()
    await jest.advanceTimersByTimeAsync(5 * ONE_MINUTE)
    expect(lock).not.toHaveBeenCalled()
  })
})
