import {
  AbstractService,
  ApplicationEvent,
  ApplicationInterface,
  InternalEventBusInterface,
} from '@standardnotes/services'
import { c } from 'ttag'

const MILLISECONDS_PER_SECOND = 1000

const LockInterval = {
  None: 0,
  Immediate: 1,
  OneMinute: 60 * MILLISECONDS_PER_SECOND,
  FiveMinutes: 300 * MILLISECONDS_PER_SECOND,
  TenMinutes: 600 * MILLISECONDS_PER_SECOND,
  OneHour: 3600 * MILLISECONDS_PER_SECOND,
}

const STORAGE_KEY_AUTOLOCK_INTERVAL = 'AutoLockIntervalKey'

/**
 * Event-driven autolock.
 *
 * Previously this ran a permanent 50 ms `setInterval` focus poll (20
 * wakeups/second, forever, even with autolock disabled). It now listens to
 * window `blur`/`focus` and document `visibilitychange` events and arms a
 * single one-shot timeout at the configured deadline (hidden-since +
 * interval). No timer runs while autolock is disabled or while visible.
 *
 * The deadline is absolute, not duration-based: if the timeout fires late
 * (sleep/resume, background-tab throttling) it locks as soon as it runs,
 * and a focus/visible transition that arrives after the deadline locks
 * instead of disarming. Returning before the deadline cancels the timer.
 */
export class AutolockService extends AbstractService {
  private unsubApp!: () => void

  private lockTimeout: ReturnType<typeof setTimeout> | undefined
  private lockAfterDate?: Date
  private hiddenSince?: number
  private isHidden = false
  private monitoringStarted = false

  constructor(
    protected application: ApplicationInterface,
    protected override internalEventBus: InternalEventBusInterface,
  ) {
    super(internalEventBus)
    this.addAppEventObserverAfterSubclassesFinishConstructing()
  }

  onAppLaunch() {
    this.startMonitoring()
  }

  override deinit() {
    this.stopMonitoring()
    this.cancelAutoLockTimer()

    ;(this.application as unknown) = undefined

    this.unsubApp()
    ;(this.unsubApp as unknown) = undefined

    super.deinit()
  }

  addAppEventObserverAfterSubclassesFinishConstructing() {
    setTimeout(() => {
      this.addAppEventObserver()
    }, 0)
  }

  addAppEventObserver() {
    if (this.application.isLaunched()) {
      void this.onAppLaunch()
    }

    this.unsubApp = this.application.addEventObserver(async (event: ApplicationEvent) => {
      if (event === ApplicationEvent.Launched) {
        void this.onAppLaunch()
      }
    })
  }

  private lockApplication() {
    if (!this.application.hasPasscode()) {
      throw Error('Attempting to lock application with no passcode')
    }
    this.application.lock().catch(console.error)
  }

  async setAutoLockInterval(interval: number) {
    await this.application.setValue(STORAGE_KEY_AUTOLOCK_INTERVAL, interval)

    if (interval === LockInterval.None) {
      this.cancelAutoLockTimer()
      return
    }

    if (this.isHidden) {
      await this.beginAutoLockTimer()
    }
  }

  async getAutoLockInterval() {
    const interval = (await this.application.getValue(STORAGE_KEY_AUTOLOCK_INTERVAL)) as number
    if (interval) {
      return interval
    } else {
      return LockInterval.None
    }
  }

  async deleteAutolockPreference() {
    await this.application.removeValue(STORAGE_KEY_AUTOLOCK_INTERVAL)
    this.cancelAutoLockTimer()
  }

  private handleWindowBlur = () => {
    void this.documentVisibilityChanged(false)
  }

  private handleWindowFocus = () => {
    void this.documentVisibilityChanged(true)
  }

  private handleVisibilityChange = () => {
    void this.documentVisibilityChanged(!document.hidden)
  }

  private startMonitoring() {
    if (this.monitoringStarted || typeof window === 'undefined' || typeof document === 'undefined') {
      return
    }
    this.monitoringStarted = true

    window.addEventListener('blur', this.handleWindowBlur)
    window.addEventListener('focus', this.handleWindowFocus)
    document.addEventListener('visibilitychange', this.handleVisibilityChange)

    this.isHidden = document.hidden || !document.hasFocus()
    if (this.isHidden) {
      this.hiddenSince = Date.now()
      void this.beginAutoLockTimer()
    }
  }

  private stopMonitoring() {
    if (!this.monitoringStarted) {
      return
    }
    this.monitoringStarted = false

    window.removeEventListener('blur', this.handleWindowBlur)
    window.removeEventListener('focus', this.handleWindowFocus)
    document.removeEventListener('visibilitychange', this.handleVisibilityChange)
  }

  private async lockIfDue() {
    if (await this.application.protections.isLocked()) {
      return
    }
    if (!this.application.hasPasscode()) {
      return
    }
    this.lockApplication()
  }

  private scheduleLockTimeout() {
    if (this.lockTimeout) {
      clearTimeout(this.lockTimeout)
    }

    const deadline = this.lockAfterDate?.getTime() ?? Date.now()
    const delay = Math.max(0, deadline - Date.now())
    this.lockTimeout = setTimeout(() => {
      this.lockTimeout = undefined
      void this.handleLockDeadline()
    }, delay)
  }

  private async handleLockDeadline() {
    if (!this.isHidden || !this.lockAfterDate) {
      return
    }

    if (Date.now() < this.lockAfterDate.getTime()) {
      this.scheduleLockTimeout()
      return
    }

    await this.lockIfDue()
  }

  getAutoLockIntervalOptions() {
    return [
      {
        value: LockInterval.None,
        label: c('B5.SecuritySync.Autolock.Label').t`Off`,
      },
      {
        value: LockInterval.Immediate,
        label: c('B5.SecuritySync.Autolock.Label').t`Immediately`,
      },
      {
        value: LockInterval.OneMinute,
        label: c('B5.SecuritySync.Autolock.Label').t`1m`,
      },
      {
        value: LockInterval.FiveMinutes,
        label: c('B5.SecuritySync.Autolock.Label').t`5m`,
      },
      {
        value: LockInterval.TenMinutes,
        label: c('B5.SecuritySync.Autolock.Label').t`10m`,
      },
      {
        value: LockInterval.OneHour,
        label: c('B5.SecuritySync.Autolock.Label').t`1h`,
      },
    ]
  }

  async documentVisibilityChanged(visible: boolean) {
    if (visible) {
      const wasHidden = this.isHidden
      this.isHidden = false
      this.hiddenSince = undefined

      const deadlinePassed = wasHidden && this.lockAfterDate !== undefined && Date.now() >= this.lockAfterDate.getTime()
      this.cancelAutoLockTimer()

      if (deadlinePassed) {
        await this.lockIfDue()
      }

      return
    }

    if (this.isHidden) {
      return
    }

    this.isHidden = true
    this.hiddenSince = Date.now()

    await this.beginAutoLockTimer()
  }

  async beginAutoLockTimer() {
    const interval = await this.getAutoLockInterval()
    if (interval === LockInterval.None) {
      this.cancelAutoLockTimer()
      return
    }

    if (this.hiddenSince === undefined) {
      this.hiddenSince = Date.now()
    }

    this.lockAfterDate = new Date(this.hiddenSince + interval)
    this.scheduleLockTimeout()
  }

  cancelAutoLockTimer() {
    if (this.lockTimeout) {
      clearTimeout(this.lockTimeout)
      this.lockTimeout = undefined
    }
    this.lockAfterDate = undefined
  }
}
