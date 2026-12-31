/**
 * @jest-environment jsdom
 */
import { FindNativeTheme, NativeFeatureIdentifier } from '@standardnotes/features'
import { UIFeature } from '@standardnotes/models'
import { FeatureStatus } from '@standardnotes/services'
import { ThemeManager } from './ThemeManager'

function createManager() {
  const application = {
    items: { findItem: jest.fn().mockReturnValue(undefined) },
    features: { getFeatureStatus: jest.fn().mockReturnValue(FeatureStatus.Entitled) },
    componentManager: {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      urlForFeature: jest.fn((theme: any) => {
        return `http://localhost/components/assets/${theme.featureIdentifier}/index.css`
      }),
    },
    isNativeMobileWeb: jest.fn().mockReturnValue(false),
    isStarted: jest.fn().mockReturnValue(false),
    addEventObserver: jest.fn().mockReturnValue(() => {}),
    getValue: jest.fn().mockReturnValue(undefined),
  }

  const preferences = {
    getLocalValue: jest.fn((_key: string, fallback: unknown) => fallback),
  }

  const manager = new ThemeManager(
    application as never,
    preferences as never,
    {} as never,
    { publish: jest.fn() } as never,
  )

  return { manager, application }
}

function nativeTheme(identifier: string) {
  return new UIFeature(FindNativeTheme(identifier)!)
}

describe('ThemeManager boot stylesheet handoff', () => {
  beforeEach(() => {
    localStorage.clear()
    document.head.innerHTML = ''
    document.documentElement.style.cssText = ''
  })

  it('does not clear boot styles when a layerable theme loads before the color theme', () => {
    const { manager } = createManager()
    const activate = manager as unknown as { activateTheme: (theme: UIFeature<never>) => void }

    document.documentElement.style.setProperty('--sn-stylekit-background-color', '#0f1011')

    activate.activateTheme(nativeTheme(NativeFeatureIdentifier.TYPES.DarkTheme) as never)
    activate.activateTheme(nativeTheme(NativeFeatureIdentifier.TYPES.DynamicTheme) as never)

    const dynamicLink = document.getElementById('org.standardnotes.theme-dynamic') as HTMLLinkElement
    dynamicLink.onload?.(new Event('load'))

    expect(localStorage.getItem('sn-theme-boot')).toBeNull()
    expect(document.documentElement.style.getPropertyValue('--sn-stylekit-background-color')).toBe('#0f1011')

    const darkLink = document.getElementById('org.standardnotes.theme-focus') as HTMLLinkElement
    darkLink.onload?.(new Event('load'))

    expect(document.documentElement.style.getPropertyValue('--sn-stylekit-background-color')).toBe('')
    const bootCache = JSON.parse(localStorage.getItem('sn-theme-boot')!)
    expect(bootCache.identifiers).toEqual(
      expect.arrayContaining(['org.standardnotes.theme-focus', 'org.standardnotes.theme-dynamic']),
    )
  })

  it('reuses a preloaded boot link instead of appending a duplicate', () => {
    const { manager } = createManager()
    const activate = manager as unknown as { activateTheme: (theme: UIFeature<never>) => void }

    const bootLink = document.createElement('link')
    bootLink.id = 'org.standardnotes.theme-focus'
    bootLink.rel = 'stylesheet'
    bootLink.setAttribute('data-sn-theme-boot', '1')
    bootLink.href = 'http://localhost/components/assets/org.standardnotes.theme-focus/index.css'
    document.head.appendChild(bootLink)

    activate.activateTheme(nativeTheme(NativeFeatureIdentifier.TYPES.DarkTheme) as never)

    expect(document.querySelectorAll('#org\\.standardnotes\\.theme-focus')).toHaveLength(1)
    expect(bootLink.getAttribute('data-sn-theme-boot')).toBeNull()
  })

  it('removes stale boot links and clears boot styles when no themes are cached', async () => {
    const { manager } = createManager()

    const bootLink = document.createElement('link')
    bootLink.id = 'org.standardnotes.theme-focus'
    bootLink.rel = 'stylesheet'
    bootLink.setAttribute('data-sn-theme-boot', '1')
    document.head.appendChild(bootLink)

    document.documentElement.style.setProperty('--sn-stylekit-background-color', '#0f1011')
    document.documentElement.style.setProperty('background-color', '#0f1011')
    document.documentElement.style.colorScheme = 'dark'

    const meta = document.createElement('meta')
    meta.setAttribute('name', 'theme-color')
    meta.setAttribute('content', '#0f1011')
    document.head.appendChild(meta)

    await (manager as unknown as { activateCachedThemes: () => Promise<void> }).activateCachedThemes()

    expect(document.getElementById('org.standardnotes.theme-focus')).toBeNull()
    expect(document.documentElement.style.getPropertyValue('--sn-stylekit-background-color')).toBe('')
    expect(document.documentElement.style.getPropertyValue('background-color')).toBe('')
    expect(document.documentElement.style.colorScheme).toBe('light')
    expect(meta.getAttribute('content')).toBe('#ffffff')
  })

  function addLoadedBootLink(id: string) {
    const link = document.createElement('link')
    link.id = id
    link.rel = 'stylesheet'
    link.setAttribute('data-sn-theme-boot', '1')
    link.href = `http://localhost/components/assets/${id}/index.css`
    Object.defineProperty(link, 'sheet', { value: {}, configurable: true })
    document.head.appendChild(link)
    return link
  }

  it('keeps boot styles when a cached layerable theme precedes a pending color theme', async () => {
    const { manager, application } = createManager()
    ;(application.getValue as jest.Mock).mockReturnValue([
      { identifier: NativeFeatureIdentifier.TYPES.DynamicTheme },
      { identifier: NativeFeatureIdentifier.TYPES.DarkTheme },
    ])

    document.documentElement.style.setProperty('--sn-stylekit-background-color', '#0f1011')
    addLoadedBootLink('org.standardnotes.theme-dynamic')

    await (manager as unknown as { activateCachedThemes: () => Promise<void> }).activateCachedThemes()

    expect(document.documentElement.style.getPropertyValue('--sn-stylekit-background-color')).toBe('#0f1011')
    expect(localStorage.getItem('sn-theme-boot')).toBeNull()

    const darkLink = document.getElementById('org.standardnotes.theme-focus') as HTMLLinkElement
    darkLink.onload?.(new Event('load'))

    expect(document.documentElement.style.getPropertyValue('--sn-stylekit-background-color')).toBe('')
    const bootCache = JSON.parse(localStorage.getItem('sn-theme-boot')!)
    expect(bootCache.identifiers).toEqual(
      expect.arrayContaining(['org.standardnotes.theme-focus', 'org.standardnotes.theme-dynamic']),
    )
  })

  it('does not leave a skipped color theme pending when a layerable theme loads', async () => {
    const { manager, application } = createManager()
    ;(application.getValue as jest.Mock).mockReturnValue([
      { identifier: NativeFeatureIdentifier.TYPES.DynamicTheme },
      { identifier: NativeFeatureIdentifier.TYPES.DarkTheme },
    ])
    ;(application.componentManager.urlForFeature as jest.Mock).mockImplementation(
      (theme: { featureIdentifier: string }) =>
        theme.featureIdentifier === NativeFeatureIdentifier.TYPES.DarkTheme
          ? undefined
          : `http://localhost/components/assets/${theme.featureIdentifier}/index.css`,
    )

    document.documentElement.style.setProperty('--sn-stylekit-background-color', '#0f1011')
    addLoadedBootLink('org.standardnotes.theme-dynamic')

    await (manager as unknown as { activateCachedThemes: () => Promise<void> }).activateCachedThemes()

    expect(document.documentElement.style.getPropertyValue('--sn-stylekit-background-color')).toBe('')
    expect(JSON.parse(localStorage.getItem('sn-theme-boot')!).identifiers).toEqual([
      'org.standardnotes.theme-dynamic',
    ])
  })

  it('resyncs boot metadata when the color theme is deactivated leaving only a layerable theme', () => {
    const { manager } = createManager()
    const internal = manager as unknown as {
      activateTheme: (theme: UIFeature<never>) => void
      deactivateThemeInTheUI: (id: UIFeature<never>['uniqueIdentifier']) => void
    }

    const dark = nativeTheme(NativeFeatureIdentifier.TYPES.DarkTheme)
    internal.activateTheme(dark as never)
    internal.activateTheme(nativeTheme(NativeFeatureIdentifier.TYPES.DynamicTheme) as never)
    ;(document.getElementById('org.standardnotes.theme-dynamic') as HTMLLinkElement).onload?.(new Event('load'))
    ;(document.getElementById('org.standardnotes.theme-focus') as HTMLLinkElement).onload?.(new Event('load'))
    expect(JSON.parse(localStorage.getItem('sn-theme-boot')!).identifiers).toEqual(
      expect.arrayContaining(['org.standardnotes.theme-focus', 'org.standardnotes.theme-dynamic']),
    )

    internal.deactivateThemeInTheUI(dark.uniqueIdentifier)

    const bootCache = JSON.parse(localStorage.getItem('sn-theme-boot')!)
    expect(bootCache.dark).toBe(false)
    expect(bootCache.identifiers).toEqual(['org.standardnotes.theme-dynamic'])
    expect(document.documentElement.style.colorScheme).toBe('light')
  })

  it('clears boot styles when a theme stylesheet fails to load', () => {
    const { manager } = createManager()
    const activate = manager as unknown as { activateTheme: (theme: UIFeature<never>) => void }

    document.documentElement.style.setProperty('--sn-stylekit-background-color', '#0f1011')
    activate.activateTheme(nativeTheme(NativeFeatureIdentifier.TYPES.DarkTheme) as never)

    const link = document.getElementById('org.standardnotes.theme-focus') as HTMLLinkElement
    link.onerror?.(new Event('error'))

    expect(document.documentElement.style.getPropertyValue('--sn-stylekit-background-color')).toBe('')
    expect(document.getElementById('org.standardnotes.theme-focus')).toBeNull()
  })

  it('holds the loaded outgoing color link until the incoming theme loads', () => {
    const { manager } = createManager()
    const internal = manager as unknown as {
      activateTheme: (theme: UIFeature<never>) => void
      deactivateThemeInTheUI: (id: UIFeature<never>['uniqueIdentifier']) => void
    }

    const dark = nativeTheme(NativeFeatureIdentifier.TYPES.DarkTheme)
    internal.activateTheme(dark as never)
    ;(document.getElementById(dark.featureIdentifier) as HTMLLinkElement).onload?.(new Event('load'))

    const midnight = nativeTheme(NativeFeatureIdentifier.TYPES.MidnightTheme)
    internal.activateTheme(midnight as never)
    internal.deactivateThemeInTheUI(dark.uniqueIdentifier)

    const darkLink = document.getElementById(dark.featureIdentifier) as HTMLLinkElement
    expect(darkLink).not.toBeNull()
    expect(darkLink.disabled).toBeFalsy()
    expect(JSON.parse(localStorage.getItem('sn-theme-boot')!).identifiers).toEqual([dark.featureIdentifier])

    ;(document.getElementById(midnight.featureIdentifier) as HTMLLinkElement).onload?.(new Event('load'))

    expect(document.getElementById(dark.featureIdentifier)).toBeNull()
    expect(document.getElementById(midnight.featureIdentifier)).not.toBeNull()
    expect(JSON.parse(localStorage.getItem('sn-theme-boot')!).identifiers).toEqual([midnight.featureIdentifier])
  })

  it('removes the outgoing color link immediately when switching to Default', () => {
    const { manager } = createManager()
    const internal = manager as unknown as {
      activateTheme: (theme: UIFeature<never>) => void
      deactivateThemeInTheUI: (id: UIFeature<never>['uniqueIdentifier']) => void
    }

    const dark = nativeTheme(NativeFeatureIdentifier.TYPES.DarkTheme)
    internal.activateTheme(dark as never)
    ;(document.getElementById(dark.featureIdentifier) as HTMLLinkElement).onload?.(new Event('load'))

    const meta = document.createElement('meta')
    meta.setAttribute('name', 'theme-color')
    document.head.appendChild(meta)

    internal.deactivateThemeInTheUI(dark.uniqueIdentifier)

    expect(document.getElementById(dark.featureIdentifier)).toBeNull()
    expect(document.documentElement.style.colorScheme).toBe('light')
    expect(meta.getAttribute('content')).toBe('#ffffff')
  })

  it('flushes a held link when a pending switch is abandoned for Default', () => {
    const { manager } = createManager()
    const internal = manager as unknown as {
      activateTheme: (theme: UIFeature<never>) => void
      deactivateThemeInTheUI: (id: UIFeature<never>['uniqueIdentifier']) => void
    }

    const dark = nativeTheme(NativeFeatureIdentifier.TYPES.DarkTheme)
    internal.activateTheme(dark as never)
    ;(document.getElementById(dark.featureIdentifier) as HTMLLinkElement).onload?.(new Event('load'))

    const midnight = nativeTheme(NativeFeatureIdentifier.TYPES.MidnightTheme)
    internal.activateTheme(midnight as never)
    internal.deactivateThemeInTheUI(dark.uniqueIdentifier)
    expect(document.getElementById(dark.featureIdentifier)).not.toBeNull()

    internal.deactivateThemeInTheUI(midnight.uniqueIdentifier)

    expect(document.getElementById(dark.featureIdentifier)).toBeNull()
    expect(document.getElementById(midnight.featureIdentifier)).toBeNull()
    expect(document.documentElement.style.colorScheme).toBe('light')
  })

  it('cancels a still-pending theme immediately during a rapid switch', () => {
    const { manager } = createManager()
    const internal = manager as unknown as {
      activateTheme: (theme: UIFeature<never>) => void
      deactivateThemeInTheUI: (id: UIFeature<never>['uniqueIdentifier']) => void
    }

    const dark = nativeTheme(NativeFeatureIdentifier.TYPES.DarkTheme)
    internal.activateTheme(dark as never)
    ;(document.getElementById(dark.featureIdentifier) as HTMLLinkElement).onload?.(new Event('load'))

    const midnight = nativeTheme(NativeFeatureIdentifier.TYPES.MidnightTheme)
    internal.activateTheme(midnight as never)
    internal.deactivateThemeInTheUI(dark.uniqueIdentifier)

    const solarized = nativeTheme(NativeFeatureIdentifier.TYPES.SolarizedDarkTheme)
    internal.activateTheme(solarized as never)

    const midnightLink = document.getElementById(midnight.featureIdentifier) as HTMLLinkElement
    internal.deactivateThemeInTheUI(midnight.uniqueIdentifier)

    expect(document.getElementById(midnight.featureIdentifier)).toBeNull()
    expect(midnightLink.onload).toBeNull()
    expect(document.getElementById(dark.featureIdentifier)).not.toBeNull()

    ;(document.getElementById(solarized.featureIdentifier) as HTMLLinkElement).onload?.(new Event('load'))

    expect(document.getElementById(dark.featureIdentifier)).toBeNull()
    expect(document.getElementById(solarized.featureIdentifier)).not.toBeNull()
    expect(JSON.parse(localStorage.getItem('sn-theme-boot')!).identifiers).toEqual([solarized.featureIdentifier])
  })

  it('rescues the held link when switching back to the original theme', () => {
    const { manager } = createManager()
    const internal = manager as unknown as {
      activateTheme: (theme: UIFeature<never>) => void
      deactivateThemeInTheUI: (id: UIFeature<never>['uniqueIdentifier']) => void
    }

    const dark = nativeTheme(NativeFeatureIdentifier.TYPES.DarkTheme)
    internal.activateTheme(dark as never)
    ;(document.getElementById(dark.featureIdentifier) as HTMLLinkElement).onload?.(new Event('load'))
    const darkLink = document.getElementById(dark.featureIdentifier) as HTMLLinkElement

    const midnight = nativeTheme(NativeFeatureIdentifier.TYPES.MidnightTheme)
    internal.activateTheme(midnight as never)
    internal.deactivateThemeInTheUI(dark.uniqueIdentifier)

    internal.activateTheme(dark as never)
    internal.deactivateThemeInTheUI(midnight.uniqueIdentifier)

    expect(document.querySelectorAll('#org\\.standardnotes\\.theme-focus')).toHaveLength(1)
    expect(document.getElementById(dark.featureIdentifier)).toBe(darkLink)
    expect(document.getElementById(midnight.featureIdentifier)).toBeNull()
    expect(JSON.parse(localStorage.getItem('sn-theme-boot')!).identifiers).toEqual([dark.featureIdentifier])
  })

  it('does not defer a layerable theme while a color theme is pending', () => {
    const { manager } = createManager()
    const internal = manager as unknown as {
      activateTheme: (theme: UIFeature<never>) => void
      deactivateThemeInTheUI: (id: UIFeature<never>['uniqueIdentifier']) => void
    }

    const dark = nativeTheme(NativeFeatureIdentifier.TYPES.DarkTheme)
    const dynamic = nativeTheme(NativeFeatureIdentifier.TYPES.DynamicTheme)
    internal.activateTheme(dark as never)
    internal.activateTheme(dynamic as never)
    ;(document.getElementById(dark.featureIdentifier) as HTMLLinkElement).onload?.(new Event('load'))
    ;(document.getElementById(dynamic.featureIdentifier) as HTMLLinkElement).onload?.(new Event('load'))

    const midnight = nativeTheme(NativeFeatureIdentifier.TYPES.MidnightTheme)
    internal.activateTheme(midnight as never)
    internal.deactivateThemeInTheUI(dark.uniqueIdentifier)
    internal.deactivateThemeInTheUI(dynamic.uniqueIdentifier)

    expect(document.getElementById(dynamic.featureIdentifier)).toBeNull()
    expect(document.getElementById(dark.featureIdentifier)).not.toBeNull()

    ;(document.getElementById(midnight.featureIdentifier) as HTMLLinkElement).onload?.(new Event('load'))

    expect(document.getElementById(dark.featureIdentifier)).toBeNull()
    expect(JSON.parse(localStorage.getItem('sn-theme-boot')!).identifiers).toEqual([midnight.featureIdentifier])
  })

  it('falls back cleanly when the incoming theme fails to load and can be retried', () => {
    const { manager } = createManager()
    const internal = manager as unknown as {
      activateTheme: (theme: UIFeature<never>) => void
      deactivateThemeInTheUI: (id: UIFeature<never>['uniqueIdentifier']) => void
    }

    const dark = nativeTheme(NativeFeatureIdentifier.TYPES.DarkTheme)
    internal.activateTheme(dark as never)
    ;(document.getElementById(dark.featureIdentifier) as HTMLLinkElement).onload?.(new Event('load'))

    const meta = document.createElement('meta')
    meta.setAttribute('name', 'theme-color')
    document.head.appendChild(meta)

    const midnight = nativeTheme(NativeFeatureIdentifier.TYPES.MidnightTheme)
    internal.activateTheme(midnight as never)
    internal.deactivateThemeInTheUI(dark.uniqueIdentifier)
    ;(document.getElementById(midnight.featureIdentifier) as HTMLLinkElement).onerror?.(new Event('error'))

    expect(document.getElementById(midnight.featureIdentifier)).toBeNull()
    expect(document.getElementById(dark.featureIdentifier)).toBeNull()
    expect(document.documentElement.style.colorScheme).toBe('light')
    expect(meta.getAttribute('content')).toBe('#ffffff')

    internal.activateTheme(midnight as never)
    expect(document.getElementById(midnight.featureIdentifier)).not.toBeNull()
  })

  it('activates the incoming theme before deactivating the outgoing one', () => {
    const { manager, application } = createManager()
    ;(application as unknown as { setValue: unknown }).setValue = jest.fn().mockResolvedValue(undefined)

    const internal = manager as unknown as {
      components: unknown
      activateTheme: (theme: UIFeature<never>) => void
      handleThemeStateChange: () => void
    }

    const dark = nativeTheme(NativeFeatureIdentifier.TYPES.DarkTheme)
    internal.activateTheme(dark as never)
    ;(document.getElementById(dark.featureIdentifier) as HTMLLinkElement).onload?.(new Event('load'))

    const midnightIdentifier = NativeFeatureIdentifier.create(NativeFeatureIdentifier.TYPES.MidnightTheme).getValue()
    internal.components = {
      getActiveThemesIdentifiers: () => ({ features: [midnightIdentifier], uuids: [] }),
    }

    internal.handleThemeStateChange()

    expect(document.getElementById(dark.featureIdentifier)).not.toBeNull()
    expect(document.getElementById('org.standardnotes.theme-midnight')).not.toBeNull()

    ;(document.getElementById('org.standardnotes.theme-midnight') as HTMLLinkElement).onload?.(new Event('load'))

    expect(document.getElementById(dark.featureIdentifier)).toBeNull()
    expect(JSON.parse(localStorage.getItem('sn-theme-boot')!).identifiers).toEqual([
      'org.standardnotes.theme-midnight',
    ])
  })

  it('does not throw when a pending theme load fires after deinit', async () => {
    const { manager } = createManager()
    const internal = manager as unknown as {
      activateTheme: (theme: UIFeature<never>) => void
      deactivateThemeInTheUI: (id: UIFeature<never>['uniqueIdentifier']) => void
    }

    window.matchMedia = jest.fn().mockReturnValue({
      matches: false,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      addListener: jest.fn(),
      removeListener: jest.fn(),
    }) as never

    const dark = nativeTheme(NativeFeatureIdentifier.TYPES.DarkTheme)
    internal.activateTheme(dark as never)
    ;(document.getElementById(dark.featureIdentifier) as HTMLLinkElement).onload?.(new Event('load'))

    const midnight = nativeTheme(NativeFeatureIdentifier.TYPES.MidnightTheme)
    internal.activateTheme(midnight as never)
    internal.deactivateThemeInTheUI(dark.uniqueIdentifier)

    const midnightLink = document.getElementById(midnight.featureIdentifier) as HTMLLinkElement

    /* Let the constructor's deferred app-event observer registration run,
       as it would long before a real teardown. */
    await new Promise((resolve) => setTimeout(resolve, 0))

    manager.deinit()

    expect(document.getElementById(dark.featureIdentifier)).toBeNull()
    expect(() => midnightLink.onload?.call(midnightLink, new Event('load'))).not.toThrow()
    expect(() => midnightLink.onerror?.call(midnightLink, new Event('error'))).not.toThrow()
  })

  it('clears boot styles when a preloaded boot link already failed before activation', () => {
    const { manager } = createManager()
    const activate = manager as unknown as { activateTheme: (theme: UIFeature<never>) => void }

    document.documentElement.style.setProperty('--sn-stylekit-background-color', '#0f1011')

    const bootLink = document.createElement('link')
    bootLink.id = 'org.standardnotes.theme-focus'
    bootLink.rel = 'stylesheet'
    bootLink.setAttribute('data-sn-theme-boot', '1')
    bootLink.setAttribute('data-sn-theme-failed', '1')
    bootLink.href = 'http://localhost/components/assets/org.standardnotes.theme-focus/index.css'
    document.head.appendChild(bootLink)

    activate.activateTheme(nativeTheme(NativeFeatureIdentifier.TYPES.DarkTheme) as never)

    expect(document.documentElement.style.getPropertyValue('--sn-stylekit-background-color')).toBe('')
    expect(document.getElementById('org.standardnotes.theme-focus')).toBeNull()
  })
})
