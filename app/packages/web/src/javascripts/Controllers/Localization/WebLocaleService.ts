import { LOCALES_BASE_PATH, LocaleService } from '@standardnotes/i18n'
import { localizationStore } from '@/Controllers/Localization/LocalizationStore'
import { configureDateLocale } from '@/Utils/DateLocale'
import { getPersistedLocale } from '@/Utils/LocalePersistence'
import { isDesktopApplication } from '@/Utils'

let localeService: LocaleService | undefined

type DesktopLocaleBridge = {
  readWebLocaleFile: (relativePath: string) => Promise<string>
}

function isFileProtocol(): boolean {
  return typeof window !== 'undefined' && window.location.protocol === 'file:'
}

/**
 * Pure decision for the locales base path, exported for testing. Desktop serves the
 * web dist from `web/` on every protocol — Electron `file://`, Tauri `tauri://localhost`
 * and Windows `https://tauri.localhost` — so the base is `web/locales` whenever this is
 * a desktop application, independent of protocol. Mobile `file://` shells serve the same
 * dist under `web-src/`; the plain web app uses the absolute `/locales`.
 */
export function resolveWebLocalesBasePath(protocol: string, isDesktop: boolean): string {
  if (isDesktop) {
    return 'web/locales'
  }

  if (protocol !== 'file:') {
    return LOCALES_BASE_PATH
  }

  return 'web-src/locales'
}

function webLocalesBasePath(): string {
  const protocol = typeof window !== 'undefined' ? window.location.protocol : ''
  return resolveWebLocalesBasePath(protocol, isDesktopApplication())
}

async function fetchJsonFromDesktop<T>(resourcePath: string): Promise<T> {
  const bridge = window.electronRemoteBridge as DesktopLocaleBridge
  const relativePath = resourcePath.slice(`${webLocalesBasePath()}/`.length)

  return JSON.parse(await bridge.readWebLocaleFile(relativePath)) as T
}

function fetchJsonFromDocument<T>(resourcePath: string): Promise<T> {
  const url = new URL(resourcePath, window.location.href).href

  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest()
    request.open('GET', url, true)
    request.responseType = 'text'
    request.onload = () => {
      const ok = request.status === 0 || (request.status >= 200 && request.status < 300)
      if (!ok) {
        reject(new Error(`Failed to load ${url}: HTTP ${request.status}`))
        return
      }

      try {
        resolve(JSON.parse(request.responseText) as T)
      } catch (error) {
        reject(error)
      }
    }
    request.onerror = () => reject(new Error(`Failed to load ${url}`))
    request.send()
  })
}

/**
 * Chooses how locale JSON is loaded. Desktop applications always load through the
 * native bridge (`readWebLocaleFile`), which reads the bundled `web/locales` from
 * disk — this works on `file://` (Electron), `tauri://` and `https://tauri.localhost`
 * (Tauri) alike, unlike a plain fetch that would resolve against the wrong root on
 * non-file protocols. The plain web app falls back to the default HTTP fetch; mobile
 * `file://` shells read from the document.
 */
function getLoadJson(): (<T>(url: string) => Promise<T>) | undefined {
  if (isDesktopApplication()) {
    return fetchJsonFromDesktop
  }

  if (!isFileProtocol()) {
    return undefined
  }

  return fetchJsonFromDocument
}

export function getWebLocaleService(): LocaleService {
  if (!localeService) {
    localeService = new LocaleService({
      localesBasePath: webLocalesBasePath(),
      loadJson: getLoadJson(),
    })
  }

  return localeService
}

export async function activatePersistedLocale(workspaceIdentifier: string): Promise<void> {
  const persistedLocale = getPersistedLocale(workspaceIdentifier)
  if (!persistedLocale) {
    return
  }

  try {
    const service = getWebLocaleService()
    await service.loadAndActivateLocale(persistedLocale)
    await configureDateLocale({ appLocale: persistedLocale, localizationEnabled: true })
    localizationStore.setCurrentLocale(persistedLocale)
  } catch (error) {
    console.error('Failed to activate persisted locale', error)
  }
}
