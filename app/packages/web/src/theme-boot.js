/*
 * Early theme boot (plain script, no imports).
 *
 * Runs synchronously in <head> before app.css/app.js so the first paint
 * already uses the user's theme background instead of flashing white.
 * It only reads synchronous localStorage state:
 *   1. 'sn-theme-boot' — written by ThemeManager with the exact colors of
 *      the last active theme (see syncThemeColorMetadata).
 *   2. The non-wrapped 'cachedThemes' entry inside the persisted storage
 *      object — fallback for the first load after upgrading, before the
 *      boot cache exists (web/desktop only; on mobile that entry lives in
 *      AsyncStorage, so mobile relies on the boot cache from its second
 *      cold start on). Native theme identifiers map to the colors defined
 *      in their theme CSS.
 * If neither is available (first run), nothing is applied and the default
 * light styles paint as before.
 *
 * Applying the html background-color alone is not enough: body and
 * .main-ui-view paint var(--sn-stylekit-background-color) and the desktop
 * title bar paints var(--sn-stylekit-contrast-background-color), all of
 * which default to light values in app.css. So the boot colors are also
 * set as inline custom properties on <html>, which beat those stylesheet
 * defaults until ThemeManager removes them when the real theme loads.
 * --sn-boot-background is only for the mobile shell, whose unlayered
 * `html, body { background-color: ... }` rule would otherwise cover the
 * boot color; ThemeManager keeps it synced to the active theme.
 *
 * Loaded as an external script ('self') so no CSP change is needed.
 * Keep BOOT_KEY in sync with ThemeManager in @standardnotes/ui-services.
 */
;(function () {
  var BOOT_KEY = 'sn-theme-boot'

  var KNOWN_THEMES = {
    'org.standardnotes.theme-focus': {
      backgroundColor: '#0f1011',
      contrastBackgroundColor: '#000000',
      foregroundColor: '#eeeeee',
      contrastForegroundColor: '#ffffff',
      dark: true,
    },
    'com.standardnotes.theme-proton': {
      backgroundColor: '#191927',
      contrastBackgroundColor: '#292733',
      foregroundColor: '#ffffff',
      contrastForegroundColor: '#ffffff',
      dark: true,
    },
    'org.standardnotes.theme-solarized-dark': {
      backgroundColor: '#002b36',
      contrastBackgroundColor: '#083642',
      foregroundColor: '#fdf6e3',
      contrastForegroundColor: '#fdf6e3',
      dark: true,
    },
    'org.standardnotes.theme-futura': {
      backgroundColor: '#20202b',
      contrastBackgroundColor: '#272734',
      foregroundColor: '#a9aabe',
      contrastForegroundColor: '#a9aabe',
      dark: true,
    },
    'org.standardnotes.theme-midnight': {
      backgroundColor: '#20202b',
      contrastBackgroundColor: '#313142',
      foregroundColor: '#d8d8d8',
      contrastForegroundColor: '#d8d8d8',
      dark: true,
    },
    'org.standardnotes.theme-autobiography': {
      backgroundColor: '#ede4da',
      contrastBackgroundColor: '#e8d9c8',
      foregroundColor: '#5c3f27',
      contrastForegroundColor: '#5c3f27',
      dark: false,
    },
    'org.standardnotes.theme-titanium': {
      backgroundColor: '#eeeff1',
      contrastBackgroundColor: '#e7e7e7',
      foregroundColor: '#3d3c40',
      contrastForegroundColor: '#3d3c40',
      dark: false,
    },
  }

  function themeFromBootCache() {
    try {
      var raw = localStorage.getItem(BOOT_KEY)
      if (!raw) {
        return undefined
      }
      var parsed = JSON.parse(raw)
      if (parsed && typeof parsed.backgroundColor === 'string' && typeof parsed.dark === 'boolean') {
        var theme = { backgroundColor: parsed.backgroundColor, dark: parsed.dark }
        ;['contrastBackgroundColor', 'foregroundColor', 'contrastForegroundColor'].forEach(function (key) {
          if (typeof parsed[key] === 'string' && parsed[key]) {
            theme[key] = parsed[key]
          }
        })
        return theme
      }
    } catch (e) {
      /* Corrupt boot cache: fall through to the cachedThemes fallback. */
    }
    return undefined
  }

  function storageIdentifiers() {
    var identifiers = []
    try {
      var descriptors = JSON.parse(localStorage.getItem('descriptors') || 'null')
      if (descriptors) {
        Object.keys(descriptors).forEach(function (key) {
          var descriptor = descriptors[key]
          if (descriptor && descriptor.primary && descriptor.identifier) {
            identifiers.push(descriptor.identifier)
          }
        })
      }
    } catch (e) {
      /* fall through to the legacy default below */
    }
    identifiers.push('standardnotes')
    return identifiers
  }

  function themeFromCachedThemes() {
    var identifiers = storageIdentifiers()
    for (var i = 0; i < identifiers.length; i++) {
      var raw = localStorage.getItem(identifiers[i] + '-storage')
      if (!raw) {
        continue
      }
      var storage
      try {
        storage = JSON.parse(raw)
      } catch (e) {
        continue
      }
      var cached =
        storage && storage.nonwrapped ? storage.nonwrapped.cachedThemes : undefined
      if (!Array.isArray(cached)) {
        continue
      }
      if (cached.length === 0) {
        return { backgroundColor: '#ffffff', dark: false }
      }
      var theme
      cached.forEach(function (entry) {
        if (entry && typeof entry.identifier === 'string' && KNOWN_THEMES[entry.identifier]) {
          theme = KNOWN_THEMES[entry.identifier]
        }
      })
      if (theme) {
        return theme
      }
    }
    return undefined
  }

  function apply(theme) {
    var root = document.documentElement
    root.style.backgroundColor = theme.backgroundColor
    root.style.colorScheme = theme.dark ? 'dark' : 'light'
    root.style.setProperty('--sn-stylekit-background-color', theme.backgroundColor)
    root.style.setProperty('--sn-boot-background', theme.backgroundColor)
    root.style.setProperty(
      '--sn-stylekit-contrast-background-color',
      theme.contrastBackgroundColor || theme.backgroundColor,
    )
    if (theme.foregroundColor) {
      root.style.setProperty('--sn-stylekit-foreground-color', theme.foregroundColor)
    }
    if (theme.contrastForegroundColor) {
      root.style.setProperty('--sn-stylekit-contrast-foreground-color', theme.contrastForegroundColor)
    }
    var meta = document.querySelector('meta[name="theme-color"]')
    if (meta) {
      meta.setAttribute('content', theme.backgroundColor)
    }
  }

  try {
    var theme = themeFromBootCache() || themeFromCachedThemes()
    if (theme) {
      apply(theme)
    }
  } catch (e) {
    /* Never block app boot on theme restore. */
  }
})()
