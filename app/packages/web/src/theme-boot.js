/*
 * Early theme boot (plain script, no imports).
 *
 * Runs synchronously in <head> before app.css/app.js so the first paint
 * already uses the user's theme background instead of flashing white.
 * It only reads synchronous localStorage state:
 *   1. 'sn-theme-boot' — written by ThemeManager with the exact background
 *      color of the last active theme (see syncThemeColorMetadata).
 *   2. The non-wrapped 'cachedThemes' entry inside the persisted storage
 *      object — fallback for the first load after upgrading, before the
 *      boot cache exists. Native theme identifiers map to the background
 *      colors defined in their theme CSS.
 * If neither is available (first run), nothing is applied and the default
 * light styles paint as before.
 *
 * Loaded as an external script ('self') so no CSP change is needed.
 * Keep BOOT_KEY in sync with ThemeManager in @standardnotes/ui-services.
 */
;(function () {
  var BOOT_KEY = 'sn-theme-boot'

  var KNOWN_THEMES = {
    'org.standardnotes.theme-focus': { backgroundColor: '#0f1011', dark: true },
    'com.standardnotes.theme-proton': { backgroundColor: '#191927', dark: true },
    'org.standardnotes.theme-solarized-dark': { backgroundColor: '#002b36', dark: true },
    'org.standardnotes.theme-futura': { backgroundColor: '#20202b', dark: true },
    'org.standardnotes.theme-midnight': { backgroundColor: '#20202b', dark: true },
    'org.standardnotes.theme-autobiography': { backgroundColor: '#ede4da', dark: false },
  }

  function themeFromBootCache() {
    var raw = localStorage.getItem(BOOT_KEY)
    if (!raw) {
      return undefined
    }
    var parsed = JSON.parse(raw)
    if (parsed && typeof parsed.backgroundColor === 'string' && typeof parsed.dark === 'boolean') {
      return { backgroundColor: parsed.backgroundColor, dark: parsed.dark }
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
      var storage = JSON.parse(raw)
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
