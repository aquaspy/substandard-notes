/*
 * Early theme boot (plain script, no imports).
 *
 * Runs synchronously in <head> (after app.css) so the first paint already
 * uses the user's theme instead of flashing white. It only reads synchronous
 * localStorage state:
 *   1. 'sn-theme-boot' — written by ThemeManager with the exact colors and
 *      native theme identifiers of the last active theme(s), plus the
 *      system-color-scheme preference (see syncThemeColorMetadata).
 *   2. The non-wrapped 'cachedThemes' entry inside the persisted storage
 *      object — fallback for the first load after upgrading, before the
 *      boot cache exists (web/desktop only; on mobile that entry lives in
 *      AsyncStorage, so mobile relies on the boot cache from its second
 *      cold start on). Native theme identifiers map to the colors defined
 *      in their theme CSS.
 * If neither is available (first run, or the Default theme with no native
 * themes active), nothing is applied and the default light styles paint as
 * before.
 *
 * Applying the html background-color alone is not enough: body, sidebar,
 * borders, selected items and the desktop title bar all paint stylekit
 * variables that default to light values in app.css. So the boot colors are
 * also set as inline custom properties on <html>, which beat those stylesheet
 * defaults until ThemeManager removes them when the real theme loads.
 * --sn-boot-background is only for the mobile shell, whose unlayered
 * `html, body { background-color: ... }` rule would otherwise cover the
 * boot color; ThemeManager keeps it synced to the active theme.
 *
 * Native theme stylesheets for the cached identifiers are also preloaded
 * with blocking="render" links so the real theme CSS is in place before
 * first paint where supported. Identifiers are validated against the
 * allowlist below — localStorage is never trusted to inject arbitrary URLs.
 *
 * Loaded as an external script ('self') so no CSP change is needed.
 * Keep BOOT_KEY in sync with ThemeManager in @standardnotes/ui-services.
 */
;(function () {
  var BOOT_KEY = 'sn-theme-boot'

  var EXPANDED_KEYS = [
    'contrastBackgroundColor',
    'foregroundColor',
    'contrastForegroundColor',
    'secondaryBackgroundColor',
    'borderColor',
    'contrastBorderColor',
    'secondaryBorderColor',
    'secondaryForegroundColor',
    'paragraphTextColor',
    'navigationItemSelectedBackgroundColor',
  ]

  var KNOWN_THEMES = {
    'org.standardnotes.theme-focus': {
      backgroundColor: '#0f1011',
      contrastBackgroundColor: '#000000',
      foregroundColor: '#eeeeee',
      contrastForegroundColor: '#ffffff',
      secondaryBackgroundColor: '#1c1d1e',
      borderColor: '#181a1b',
      contrastBorderColor: '#000000',
      secondaryBorderColor: '#000000',
      secondaryForegroundColor: '#ffffff',
      paragraphTextColor: '#ffffff',
      navigationItemSelectedBackgroundColor: '#0f1011',
      dark: true,
    },
    'com.standardnotes.theme-proton': {
      backgroundColor: '#191927',
      contrastBackgroundColor: '#292733',
      foregroundColor: '#ffffff',
      contrastForegroundColor: '#ffffff',
      secondaryBackgroundColor: '#292733',
      borderColor: '#2a2834',
      contrastBorderColor: '#4a4658',
      secondaryBorderColor: '#e3e3e3',
      secondaryForegroundColor: '#ffffff',
      paragraphTextColor: '#a7a4b5',
      navigationItemSelectedBackgroundColor: '#292733',
      dark: true,
    },
    'org.standardnotes.theme-solarized-dark': {
      backgroundColor: '#002b36',
      contrastBackgroundColor: '#083642',
      foregroundColor: '#fdf6e3',
      contrastForegroundColor: '#fdf6e3',
      secondaryBackgroundColor: '#083642',
      borderColor: '#00252e',
      contrastBorderColor: '#00252e',
      secondaryBorderColor: '#00252e',
      secondaryForegroundColor: '#fdf6e3',
      paragraphTextColor: '#fdf6e3',
      navigationItemSelectedBackgroundColor: '#002b36',
      dark: true,
    },
    'org.standardnotes.theme-futura': {
      backgroundColor: '#20202b',
      contrastBackgroundColor: '#272734',
      foregroundColor: '#a9aabe',
      contrastForegroundColor: '#a9aabe',
      secondaryBackgroundColor: '#2c2c39',
      borderColor: '#0f1116',
      contrastBorderColor: '#0f1116',
      secondaryBorderColor: '#20222c',
      secondaryForegroundColor: '#a9aabe',
      paragraphTextColor: '#a9aabe',
      navigationItemSelectedBackgroundColor: '#20202b',
      dark: true,
    },
    'org.standardnotes.theme-midnight': {
      backgroundColor: '#20202b',
      contrastBackgroundColor: '#313142',
      foregroundColor: '#d8d8d8',
      contrastForegroundColor: '#d8d8d8',
      secondaryBackgroundColor: '#313142',
      borderColor: '#13131a',
      contrastBorderColor: '#13131a',
      secondaryBorderColor: '#13131a',
      secondaryForegroundColor: '#d8d8d8',
      paragraphTextColor: '#d8d8d8',
      navigationItemSelectedBackgroundColor: '#20202b',
      dark: true,
    },
    'org.standardnotes.theme-autobiography': {
      backgroundColor: '#ede4da',
      contrastBackgroundColor: '#e8d9c8',
      foregroundColor: '#5c3f27',
      contrastForegroundColor: '#5c3f27',
      secondaryBackgroundColor: '#e3d5c4',
      borderColor: '#d9c6b1',
      contrastBorderColor: '#d9c6b1',
      secondaryBorderColor: '#d9c6b1',
      secondaryForegroundColor: '#5c3f27',
      paragraphTextColor: '#5c3f27',
      navigationItemSelectedBackgroundColor: '#ede4da',
      dark: false,
    },
    'org.standardnotes.theme-titanium': {
      backgroundColor: '#eeeff1',
      contrastBackgroundColor: '#e7e7e7',
      foregroundColor: '#3d3c40',
      contrastForegroundColor: '#3d3c40',
      secondaryBackgroundColor: '#d9dbde',
      borderColor: '#c9cccf',
      contrastBorderColor: '#c9cccf',
      secondaryBorderColor: '#c9cccf',
      secondaryForegroundColor: '#3d3c40',
      paragraphTextColor: '#3d3c40',
      navigationItemSelectedBackgroundColor: '#eeeff1',
      dark: false,
    },
    'org.standardnotes.theme-dynamic': {
      layerable: true,
      dark: false,
    },
  }

  function parseBootCache() {
    try {
      var raw = localStorage.getItem(BOOT_KEY)
      if (!raw) {
        return undefined
      }
      var parsed = JSON.parse(raw)
      return parsed && typeof parsed === 'object' ? parsed : undefined
    } catch (e) {
      /* Corrupt boot cache: fall through to the cachedThemes fallback. */
      return undefined
    }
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

  function cachedThemeEntries() {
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
      var cached = storage && storage.nonwrapped ? storage.nonwrapped.cachedThemes : undefined
      if (Array.isArray(cached)) {
        return cached
      }
    }
    return undefined
  }

  function allowlisted(id) {
    return typeof id === 'string' && Object.prototype.hasOwnProperty.call(KNOWN_THEMES, id)
  }

  function layerableIds(ids) {
    return ids.filter(function (id) {
      return allowlisted(id) && KNOWN_THEMES[id].layerable
    })
  }

  function resolveIdentifiers(bootCache, cachedEntries) {
    if (bootCache && bootCache.useSystemColorScheme === true) {
      var prefersDark = false
      try {
        prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches
      } catch (e) {
        /* fall through with light */
      }
      var picked = prefersDark ? bootCache.autoDarkTheme : bootCache.autoLightTheme
      var persisted = Array.isArray(bootCache.identifiers) ? bootCache.identifiers : []
      var resolved = layerableIds(persisted)
      if (allowlisted(picked) && !KNOWN_THEMES[picked].layerable && resolved.indexOf(picked) === -1) {
        resolved.unshift(picked)
      }
      return resolved
    }

    if (bootCache && Array.isArray(bootCache.identifiers)) {
      return bootCache.identifiers.filter(allowlisted)
    }

    if (cachedEntries) {
      var fromCache = []
      cachedEntries.forEach(function (entry) {
        if (entry && allowlisted(entry.identifier) && fromCache.indexOf(entry.identifier) === -1) {
          fromCache.push(entry.identifier)
        }
      })
      return fromCache
    }

    return []
  }

  function themeFromBootCache(bootCache) {
    if (!bootCache || typeof bootCache.backgroundColor !== 'string' || typeof bootCache.dark !== 'boolean') {
      return undefined
    }
    var theme = { backgroundColor: bootCache.backgroundColor, dark: bootCache.dark }
    EXPANDED_KEYS.forEach(function (key) {
      if (typeof bootCache[key] === 'string' && bootCache[key]) {
        theme[key] = bootCache[key]
      }
    })
    return theme
  }

  function themeForIdentifiers(identifiers) {
    for (var i = 0; i < identifiers.length; i++) {
      var known = KNOWN_THEMES[identifiers[i]]
      if (known && !known.layerable && known.backgroundColor) {
        return known
      }
    }
    return undefined
  }

  function preloadThemeLinks(identifiers) {
    if (!identifiers.length || !document.head) {
      return
    }
    var baseSrc = (document.currentScript && document.currentScript.src) || window.location.href
    identifiers.forEach(function (id) {
      if (document.getElementById(id)) {
        return
      }
      var href
      try {
        href = new URL('components/assets/' + id + '/index.css', baseSrc).href
      } catch (e) {
        return
      }
      var link = document.createElement('link')
      link.id = id
      link.rel = 'stylesheet'
      link.type = 'text/css'
      link.media = 'screen,print'
      link.href = href
      link.setAttribute('blocking', 'render')
      link.setAttribute('data-sn-theme-boot', '1')
      link.onerror = function () {
        /* ThemeManager may activate this link later, after the error event
           has already fired. Mark the failure so it can still clear boot styles. */
        link.setAttribute('data-sn-theme-failed', '1')
      }
      document.head.appendChild(link)
    })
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
    if (theme.secondaryBackgroundColor) {
      root.style.setProperty('--sn-stylekit-secondary-background-color', theme.secondaryBackgroundColor)
    }
    if (theme.borderColor) {
      root.style.setProperty('--sn-stylekit-border-color', theme.borderColor)
    }
    if (theme.contrastBorderColor) {
      root.style.setProperty('--sn-stylekit-contrast-border-color', theme.contrastBorderColor)
    }
    if (theme.secondaryBorderColor) {
      root.style.setProperty('--sn-stylekit-secondary-border-color', theme.secondaryBorderColor)
    }
    if (theme.secondaryForegroundColor) {
      root.style.setProperty('--sn-stylekit-secondary-foreground-color', theme.secondaryForegroundColor)
    }
    if (theme.paragraphTextColor) {
      root.style.setProperty('--sn-stylekit-paragraph-text-color', theme.paragraphTextColor)
    }
    if (theme.navigationItemSelectedBackgroundColor) {
      root.style.setProperty(
        '--navigation-item-selected-background-color',
        theme.navigationItemSelectedBackgroundColor,
      )
    }
    var meta = document.querySelector('meta[name="theme-color"]')
    if (meta) {
      meta.setAttribute('content', theme.backgroundColor)
    }
  }

  try {
    var bootCache = parseBootCache()
    var cachedEntries = cachedThemeEntries()
    var identifiers = resolveIdentifiers(bootCache, cachedEntries)
    preloadThemeLinks(identifiers)
    var theme
    if (bootCache && bootCache.useSystemColorScheme === true) {
      theme = themeForIdentifiers(identifiers)
      if (!theme) {
        /* The system pick is Default or a third-party theme with no known
           colors. Reuse the cached colors only when they belong to the
           picked theme; otherwise they are the previous scheme's stale
           colors (e.g. dark paint on a light OS picking Default). */
        var prefersDark = false
        try {
          prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches
        } catch (e) {
          /* fall through with light */
        }
        var picked = prefersDark ? bootCache.autoDarkTheme : bootCache.autoLightTheme
        var persistedIds = Array.isArray(bootCache.identifiers) ? bootCache.identifiers : []
        if (picked && picked !== 'Default' && persistedIds.indexOf(picked) !== -1) {
          theme = themeFromBootCache(bootCache)
        }
      }
    } else {
      theme = themeFromBootCache(bootCache) || themeForIdentifiers(identifiers)
    }
    if (theme) {
      apply(theme)
    }
  } catch (e) {
    /* Never block app boot on theme restore. */
  }
})()
