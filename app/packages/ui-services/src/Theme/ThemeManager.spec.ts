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
