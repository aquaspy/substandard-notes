import { ApplicationEvent, InternalEventInterface } from '@standardnotes/snjs'
import { addToast, ToastType } from '@standardnotes/toast'
import { clearPersistedLocale, getPersistedLocale, persistLocale } from '@/Utils/LocalePersistence'
import { LocalizationController } from './LocalizationController'
import { localizationStore } from './LocalizationStore'

const catalog = { en_US: 'English', fr_FR: 'Français' }

const workspaceIdentifier = 'workspace-1'

let mockCurrentLocale = 'en_US'
const mockLocaleService = {
  getCurrentLocale: (): string => mockCurrentLocale,
  getAvailableLocales: jest.fn(),
  loadAndActivateLocale: jest.fn(),
}

jest.mock('./WebLocaleService', () => ({ getWebLocaleService: () => mockLocaleService }))
jest.mock('@/Utils/DateLocale', () => ({ configureDateLocale: jest.fn() }))
jest.mock('@/Application/Device/SyncDesktopMainProcessLocalization', () => ({
  syncDesktopMainProcessLocalization: jest.fn(),
}))
jest.mock('@/Application/Device/SyncMobileNativeLocalization', () => ({ syncMobileNativeLocalization: jest.fn() }))
jest.mock('@standardnotes/toast', () => ({
  addToast: jest.fn(),
  ToastType: { Success: 'success', Error: 'error' },
}))

describe('LocalizationController', () => {
  let reload: jest.Mock

  const featuresController = {
    isLocalizationEnabled: () => true,
  }

  const createController = () =>
    new LocalizationController(
      featuresController as never,
      workspaceIdentifier,
      { addEventHandler: jest.fn() } as never,
      () => reload(),
    )

  const sendEvent = (controller: LocalizationController, type: ApplicationEvent) =>
    controller.handleEvent({ type } as InternalEventInterface)

  const flushPromises = () => new Promise((resolve) => setTimeout(resolve, 0))

  const setBrowserLanguages = (languages: string[]) => {
    jest.spyOn(window.navigator, 'languages', 'get').mockReturnValue(languages)
  }

  const bootWithLocale = async (locale: string) => {
    mockCurrentLocale = locale
    localizationStore.setCurrentLocale(locale)
    const controller = createController()
    await sendEvent(controller, ApplicationEvent.LocalDataLoaded)
    await flushPromises()
    return controller
  }

  beforeEach(() => {
    reload = jest.fn()

    setBrowserLanguages(['en-US'])
    mockCurrentLocale = 'en_US'
    mockLocaleService.getAvailableLocales.mockResolvedValue(catalog)
    mockLocaleService.loadAndActivateLocale.mockImplementation(async (locale: string) => {
      mockCurrentLocale = locale
    })

    clearPersistedLocale(workspaceIdentifier)
    sessionStorage.clear()
    localizationStore.setAvailableLocales({})
    localizationStore.setCurrentLocale('en_US')
  })

  it('shows a toast after the reload when switching languages', async () => {
    const controller = await bootWithLocale('en_US')

    expect(await controller.changeLocaleAndReload('fr_FR')).toBe(true)
    expect(reload).toHaveBeenCalledTimes(1)
    expect(getPersistedLocale(workspaceIdentifier)).toBe('fr_FR')
    expect(addToast).not.toHaveBeenCalled()

    await bootWithLocale('fr_FR')

    expect(addToast).toHaveBeenCalledWith(
      expect.objectContaining({ type: ToastType.Success, message: expect.stringContaining('Français') }),
    )
  })

  it('does not show a toast on a regular reload', async () => {
    persistLocale(workspaceIdentifier, 'fr_FR')

    await bootWithLocale('fr_FR')

    expect(addToast).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()
  })

  it('keeps the boot language when the saved language failed to load at startup', async () => {
    persistLocale(workspaceIdentifier, 'fr_FR')

    const controller = await bootWithLocale('en_US')

    expect(reload).not.toHaveBeenCalled()
    expect(localizationStore.currentLocale).toBe('en_US')
    expect(localizationStore.availableLocales).toEqual(catalog)
    expect(getPersistedLocale(workspaceIdentifier)).toBe('fr_FR')

    expect(await controller.changeLocaleAndReload('en_US')).toBe(true)
    expect(getPersistedLocale(workspaceIdentifier)).toBe('en_US')
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('clears the saved language on sign out', async () => {
    persistLocale(workspaceIdentifier, 'fr_FR')
    const controller = await bootWithLocale('fr_FR')

    await sendEvent(controller, ApplicationEvent.SignedOut)

    expect(getPersistedLocale(workspaceIdentifier)).toBeUndefined()
  })

  it('keeps the saved language and reports an error when the catalog fails to load', async () => {
    persistLocale(workspaceIdentifier, 'fr_FR')
    mockLocaleService.getAvailableLocales.mockRejectedValue(new Error('offline'))
    jest.spyOn(console, 'error').mockImplementation(() => undefined)

    await bootWithLocale('fr_FR')

    expect(getPersistedLocale(workspaceIdentifier)).toBe('fr_FR')
    expect(localizationStore.availableLocalesFailedToLoad).toBe(true)
    expect(reload).not.toHaveBeenCalled()
  })

  it('resolves the browser language on first boot and reloads into it', async () => {
    setBrowserLanguages(['fr-FR'])

    await bootWithLocale('en_US')

    expect(reload).toHaveBeenCalledTimes(1)
    expect(getPersistedLocale(workspaceIdentifier)).toBe('fr_FR')
    expect(sessionStorage.getItem('sn-pending-locale-switch')).toBe('fr_FR')
  })

  it('boots directly into the saved locale without reloading', async () => {
    persistLocale(workspaceIdentifier, 'fr_FR')

    await bootWithLocale('fr_FR')

    expect(reload).not.toHaveBeenCalled()
    expect(localizationStore.currentLocale).toBe('fr_FR')
    expect(localizationStore.availableLocales).toEqual(catalog)
    expect(getPersistedLocale(workspaceIdentifier)).toBe('fr_FR')
  })
})
