import * as fs from 'node:fs'
import * as path from 'node:path'

const themeBootSrc = fs.readFileSync(path.join(__dirname, 'theme-boot.js'), 'utf8')

function runThemeBoot() {
  window.eval(themeBootSrc)
}

describe('theme-boot', () => {
  beforeEach(() => {
    localStorage.clear()
    document.head.innerHTML = ''
    document.documentElement.style.cssText = ''
  })

  afterEach(() => {
    delete (window as unknown as { matchMedia?: unknown }).matchMedia
  })

  it('applies expanded boot colors and preloads the allowlisted native theme', () => {
    localStorage.setItem(
      'sn-theme-boot',
      JSON.stringify({
        backgroundColor: '#0f1011',
        dark: true,
        contrastBackgroundColor: '#000000',
        secondaryBackgroundColor: '#1c1d1e',
        borderColor: '#181a1b',
        identifiers: ['org.standardnotes.theme-focus'],
      }),
    )

    runThemeBoot()

    const rootStyle = document.documentElement.style
    expect(rootStyle.getPropertyValue('--sn-stylekit-background-color')).toBe('#0f1011')
    expect(rootStyle.getPropertyValue('--sn-stylekit-secondary-background-color')).toBe('#1c1d1e')
    expect(rootStyle.getPropertyValue('--sn-stylekit-border-color')).toBe('#181a1b')

    const link = document.getElementById('org.standardnotes.theme-focus') as HTMLLinkElement
    expect(link).not.toBeNull()
    expect(link.href).toBe('http://localhost/components/assets/org.standardnotes.theme-focus/index.css')
    expect(link.getAttribute('blocking')).toBe('render')
    expect(link.getAttribute('data-sn-theme-boot')).toBe('1')
  })

  it('ignores identifiers that are not on the allowlist', () => {
    localStorage.setItem(
      'sn-theme-boot',
      JSON.stringify({
        backgroundColor: '#0f1011',
        dark: true,
        identifiers: ['https://evil.example/x.css', '../../etc/passwd', 'org.standardnotes.theme-focus'],
      }),
    )

    runThemeBoot()

    const bootLinks = [...document.querySelectorAll('link[data-sn-theme-boot]')]
    expect(bootLinks).toHaveLength(1)
    expect((bootLinks[0] as HTMLLinkElement).href).toBe(
      'http://localhost/components/assets/org.standardnotes.theme-focus/index.css',
    )
  })

  it('does not pin white inline styles for the Default theme', () => {
    localStorage.setItem(
      'standardnotes-storage',
      JSON.stringify({ nonwrapped: { cachedThemes: [] } }),
    )

    runThemeBoot()

    expect(document.documentElement.style.getPropertyValue('--sn-stylekit-background-color')).toBe('')
    expect(document.querySelectorAll('link[data-sn-theme-boot]')).toHaveLength(0)
  })

  it('falls back to cachedThemes identifiers and known colors', () => {
    localStorage.setItem(
      'standardnotes-storage',
      JSON.stringify({ nonwrapped: { cachedThemes: [{ identifier: 'org.standardnotes.theme-focus' }] } }),
    )

    runThemeBoot()

    expect(document.documentElement.style.getPropertyValue('--sn-stylekit-background-color')).toBe('#0f1011')
    expect(document.documentElement.style.getPropertyValue('--sn-stylekit-secondary-background-color')).toBe(
      '#1c1d1e',
    )
    expect(document.getElementById('org.standardnotes.theme-focus')).not.toBeNull()
  })

  it('resolves the system color scheme pick over stale boot colors', () => {
    localStorage.setItem(
      'sn-theme-boot',
      JSON.stringify({
        backgroundColor: '#ffffff',
        dark: false,
        identifiers: ['org.standardnotes.theme-dynamic'],
        useSystemColorScheme: true,
        autoLightTheme: 'Default',
        autoDarkTheme: 'org.standardnotes.theme-focus',
      }),
    )
    window.matchMedia = (query: string) =>
      ({ matches: query.includes('dark'), media: query }) as MediaQueryList

    runThemeBoot()

    expect(document.documentElement.style.getPropertyValue('--sn-stylekit-background-color')).toBe('#0f1011')
    expect(document.getElementById('org.standardnotes.theme-focus')).not.toBeNull()
    expect(document.getElementById('org.standardnotes.theme-dynamic')).not.toBeNull()
  })

  it('does not reuse stale dark boot colors when the system scheme picks Default on a light OS', () => {
    localStorage.setItem(
      'sn-theme-boot',
      JSON.stringify({
        backgroundColor: '#0f1011',
        dark: true,
        contrastBackgroundColor: '#000000',
        secondaryBackgroundColor: '#1c1d1e',
        borderColor: '#181a1b',
        identifiers: ['org.standardnotes.theme-focus'],
        useSystemColorScheme: true,
        autoLightTheme: 'Default',
        autoDarkTheme: 'org.standardnotes.theme-focus',
      }),
    )
    window.matchMedia = (() => ({ matches: false })) as unknown as typeof window.matchMedia

    runThemeBoot()

    expect(document.documentElement.style.getPropertyValue('--sn-stylekit-background-color')).toBe('')
    expect(document.documentElement.style.backgroundColor).toBe('')
    expect(document.documentElement.style.colorScheme).toBe('')
    expect(document.getElementById('org.standardnotes.theme-focus')).toBeNull()
  })

  it('reuses cached colors for a third-party system pick already in the boot cache', () => {
    localStorage.setItem(
      'sn-theme-boot',
      JSON.stringify({
        backgroundColor: '#abcabc',
        dark: false,
        secondaryBackgroundColor: '#defdef',
        identifiers: ['com.example.theme-light'],
        useSystemColorScheme: true,
        autoLightTheme: 'com.example.theme-light',
        autoDarkTheme: 'org.standardnotes.theme-focus',
      }),
    )
    window.matchMedia = (() => ({ matches: false })) as unknown as typeof window.matchMedia

    runThemeBoot()

    expect(document.documentElement.style.getPropertyValue('--sn-stylekit-background-color')).toBe('#abcabc')
    expect(document.documentElement.style.getPropertyValue('--sn-stylekit-secondary-background-color')).toBe(
      '#defdef',
    )
  })

  it('does not reuse cached colors for a third-party system pick absent from the boot cache', () => {
    localStorage.setItem(
      'sn-theme-boot',
      JSON.stringify({
        backgroundColor: '#0f1011',
        dark: true,
        identifiers: ['org.standardnotes.theme-focus'],
        useSystemColorScheme: true,
        autoLightTheme: 'com.example.theme-light',
        autoDarkTheme: 'org.standardnotes.theme-focus',
      }),
    )
    window.matchMedia = (() => ({ matches: false })) as unknown as typeof window.matchMedia

    runThemeBoot()

    expect(document.documentElement.style.getPropertyValue('--sn-stylekit-background-color')).toBe('')
    expect(document.documentElement.style.colorScheme).toBe('')
  })
})
