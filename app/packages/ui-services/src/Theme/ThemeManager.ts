import {
  UIFeature,
  CreateDecryptedLocalStorageContextPayload,
  LocalStorageDecryptedContextualPayload,
  PrefDefaults,
  ComponentInterface,
} from '@standardnotes/models'
import {
  InternalEventBusInterface,
  ApplicationEvent,
  StorageValueModes,
  FeatureStatus,
  PreferenceServiceInterface,
  ComponentManagerInterface,
  LocalPrefKey,
} from '@standardnotes/services'
import { NativeFeatureIdentifier, FindNativeTheme, ThemeFeatureDescription } from '@standardnotes/features'
import { WebApplicationInterface } from '../WebApplication/WebApplicationInterface'
import { AbstractUIService } from '../Abstract/AbstractUIService'
import { GetAllThemesUseCase } from './GetAllThemesUseCase'
import { Uuid } from '@standardnotes/domain-core'
import { ActiveThemeList } from './ActiveThemeList'
import { Color } from './Color'

const CachedThemesKey = 'cachedThemes'
/** Written for theme-boot.js, which runs before this bundle loads. Keep in sync. */
const BootThemeKey = 'sn-theme-boot'
const DefaultThemeIdentifier = 'Default'

export class ThemeManager extends AbstractUIService {
  private themesActiveInTheUI: ActiveThemeList
  private pendingNonLayerableLoads = new Set<string>()
  /* Loaded outgoing color-theme links held in <head> until the incoming
     color theme has loaded, so a switch never paints with zero themes. */
  private deferredRemovalLinks = new Map<string, HTMLLinkElement>()
  private lastUseDeviceThemeSettings: boolean | undefined
  private lastAutoLightTheme: string | undefined
  private lastAutoDarkTheme: string | undefined

  constructor(
    application: WebApplicationInterface,
    private preferences: PreferenceServiceInterface,
    private components: ComponentManagerInterface,
    internalEventBus: InternalEventBusInterface,
  ) {
    super(application, internalEventBus)
    this.colorSchemeEventHandler = this.colorSchemeEventHandler.bind(this)
    this.themesActiveInTheUI = new ActiveThemeList(application.items)
  }

  override deinit() {
    this.flushDeferredRemovalLinks()
    this.pendingNonLayerableLoads.clear()
    this.themesActiveInTheUI.clear()
    ;(this.themesActiveInTheUI as unknown) = undefined
    ;(this.preferences as unknown) = undefined
    ;(this.components as unknown) = undefined

    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    if (mq.removeEventListener != undefined) {
      mq.removeEventListener('change', this.colorSchemeEventHandler)
    } else {
      mq.removeListener(this.colorSchemeEventHandler)
    }

    super.deinit()
  }

  override async onAppStart() {
    const desktopService = this.application.desktopManager
    if (desktopService) {
      this.eventDisposers.push(
        desktopService.registerUpdateObserver((component) => {
          const uiFeature = new UIFeature<ThemeFeatureDescription>(component)
          if (uiFeature.isThemeComponent) {
            if (this.components.isThemeActive(uiFeature)) {
              this.deactivateThemeInTheUI(uiFeature.uniqueIdentifier)
              setTimeout(() => {
                if (!this.themesActiveInTheUI) {
                  return
                }
                this.activateTheme(uiFeature)
                this.cacheThemeState().catch(console.error)
              }, 10)
            }
          }
        }),
      )
    }
  }

  override async onAppEvent(event: ApplicationEvent) {
    switch (event) {
      case ApplicationEvent.SignedOut: {
        this.deactivateAllThemes()
        this.themesActiveInTheUI.clear()
        this.removeBootTheme()
        this.application?.removeValue(CachedThemesKey, StorageValueModes.Nonwrapped).catch(console.error)
        break
      }
      case ApplicationEvent.StorageReady: {
        await this.activateCachedThemes()
        break
      }
      case ApplicationEvent.FeaturesAvailabilityChanged: {
        this.handleFeaturesAvailabilityChanged().catch(console.error)
        break
      }
      case ApplicationEvent.Launched: {
        if (!this.application.isNativeMobileWeb()) {
          const mq = window.matchMedia('(prefers-color-scheme: dark)')
          if (mq.addEventListener != undefined) {
            mq.addEventListener('change', this.colorSchemeEventHandler)
          } else {
            mq.addListener(this.colorSchemeEventHandler)
          }
        }
        break
      }
      case ApplicationEvent.LocalPreferencesChanged: {
        void this.handleLocalPreferencesChangeEvent()
        break
      }
    }
  }

  async handleMobileColorSchemeChangeEvent() {
    const useDeviceThemeSettings = this.preferences.getLocalValue(LocalPrefKey.UseSystemColorScheme, false)

    if (useDeviceThemeSettings) {
      const prefersDarkColorScheme = (await this.application.mobileDevice.getColorScheme()) === 'dark'
      this.setThemeAsPerColorScheme(prefersDarkColorScheme)
    }
  }

  private handleThemeStateChange() {
    let hasChange = false

    const { features, uuids } = this.components.getActiveThemesIdentifiers()

    const featuresList = new ActiveThemeList(this.application.items, features)
    const uuidsList = new ActiveThemeList(this.application.items, uuids)

    const toDeactivate = this.themesActiveInTheUI
      .getList()
      .filter((active) => !featuresList.has(active) && !uuidsList.has(active))

    const themesToActivate: UIFeature<ThemeFeatureDescription>[] = []

    for (const feature of features) {
      if (!this.themesActiveInTheUI.has(feature)) {
        const theme = FindNativeTheme(feature.value)
        if (theme) {
          themesToActivate.push(new UIFeature<ThemeFeatureDescription>(theme))
        }
      }
    }

    for (const uuid of uuids) {
      if (!this.themesActiveInTheUI.has(uuid)) {
        const theme = this.application.items.findItem<ComponentInterface>(uuid.value)
        if (theme) {
          themesToActivate.push(new UIFeature<ThemeFeatureDescription>(theme))
        }
      }
    }

    /* Activate incoming themes first so a pending color theme is registered
       before the outgoing one is deactivated; deactivation can then hold the
       loaded outgoing link until the incoming stylesheet has loaded. */
    if (themesToActivate.length > 0) {
      this.activateThemes(themesToActivate)
      hasChange = true
    }

    for (const active of toDeactivate) {
      this.deactivateThemeInTheUI(active)
      hasChange = true
    }

    if (hasChange) {
      this.removeStaleBootThemeLinks()
      this.cacheThemeState().catch(console.error)
    }
  }

  private async handleLocalPreferencesChangeEvent() {
    this.handleThemeStateChange()

    this.toggleTranslucentUIColors()

    const useSystemColorScheme = this.preferences.getLocalValue(LocalPrefKey.UseSystemColorScheme, false)
    const autoLightTheme = this.preferences.getLocalValue(LocalPrefKey.AutoLightThemeIdentifier, DefaultThemeIdentifier)
    const autoDarkTheme = this.preferences.getLocalValue(
      LocalPrefKey.AutoDarkThemeIdentifier,
      NativeFeatureIdentifier.TYPES.DarkTheme,
    )

    const hasPreferenceChanged =
      useSystemColorScheme !== this.lastUseDeviceThemeSettings ||
      autoLightTheme !== this.lastAutoLightTheme ||
      autoDarkTheme !== this.lastAutoDarkTheme

    if (hasPreferenceChanged) {
      this.lastUseDeviceThemeSettings = useSystemColorScheme
      this.lastAutoLightTheme = autoLightTheme
      this.lastAutoDarkTheme = autoDarkTheme
    }

    if (hasPreferenceChanged && useSystemColorScheme) {
      let prefersDarkColorScheme = window.matchMedia('(prefers-color-scheme: dark)').matches

      if (this.application.isNativeMobileWeb()) {
        prefersDarkColorScheme = (await this.application.mobileDevice.getColorScheme()) === 'dark'
      }

      this.setThemeAsPerColorScheme(prefersDarkColorScheme)
    }
  }

  private async handleFeaturesAvailabilityChanged() {
    let hasChange = false

    /* Activate before deactivating, as in handleThemeStateChange, so a
       replacement color theme is pending before the outgoing link is held. */
    const activeThemes = this.components
      .getActiveThemes()
      .filter((theme) => !this.themesActiveInTheUI.has(theme.uniqueIdentifier))

    if (activeThemes.length > 0) {
      this.activateThemes(activeThemes)
      hasChange = true
    }

    for (const theme of this.themesActiveInTheUI.asThemes()) {
      const status = this.application.features.getFeatureStatus(theme.uniqueIdentifier)
      if (status !== FeatureStatus.Entitled) {
        this.deactivateThemeInTheUI(theme.uniqueIdentifier)
        hasChange = true
      }
    }

    const shouldSetThemeAsPerColorScheme = this.preferences.getLocalValue(LocalPrefKey.UseSystemColorScheme, false)
    if (shouldSetThemeAsPerColorScheme) {
      let prefersDarkColorScheme = window.matchMedia('(prefers-color-scheme: dark)').matches
      if (this.application.isNativeMobileWeb()) {
        prefersDarkColorScheme = (await this.application.mobileDevice.getColorScheme()) === 'dark'
      }
      hasChange = this.setThemeAsPerColorScheme(prefersDarkColorScheme)
    }

    if (hasChange) {
      void this.cacheThemeState()
    }
  }

  private colorSchemeEventHandler(event: MediaQueryListEvent) {
    const shouldChangeTheme = this.preferences.getLocalValue(LocalPrefKey.UseSystemColorScheme, false)

    if (shouldChangeTheme) {
      this.setThemeAsPerColorScheme(event.matches)
    }
  }

  private setThemeAsPerColorScheme(prefersDarkColorScheme: boolean): boolean {
    let didChangeTheme = false

    const preference = prefersDarkColorScheme
      ? LocalPrefKey.AutoDarkThemeIdentifier
      : LocalPrefKey.AutoLightThemeIdentifier

    const preferenceDefault =
      preference === LocalPrefKey.AutoDarkThemeIdentifier
        ? NativeFeatureIdentifier.TYPES.DarkTheme
        : DefaultThemeIdentifier

    const usecase = new GetAllThemesUseCase(this.application.items)
    const { thirdParty, native } = usecase.execute({ excludeLayerable: false })
    const themes = [...thirdParty, ...native]

    const activeTheme = themes.find((theme) => this.components.isThemeActive(theme) && !theme.layerable)

    const themeIdentifier = this.preferences.getLocalValue(preference, preferenceDefault)

    const toggleActiveTheme = () => {
      if (activeTheme) {
        void this.components.toggleTheme(activeTheme)
        didChangeTheme = true
      }
    }

    if (themeIdentifier === DefaultThemeIdentifier) {
      toggleActiveTheme()
    } else {
      const theme = themes.find((theme) => theme.featureIdentifier === themeIdentifier)
      if (theme) {
        if (!this.components.isThemeActive(theme)) {
          this.components.toggleTheme(theme, true).catch(console.error)
        } else {
          this.components.toggleOtherNonLayerableThemes(theme)
        }
        didChangeTheme = true
      }
    }

    return didChangeTheme
  }

  private async activateCachedThemes() {
    this.activateThemes(this.getCachedThemes(), true)
    this.removeStaleBootThemeLinks()
    if (this.themesActiveInTheUI.isEmpty()) {
      this.clearBootThemeStyles()
      document.documentElement.style.colorScheme = 'light'
      const themeColorMetaElement = document.querySelector('meta[name="theme-color"]')
      if (themeColorMetaElement) {
        themeColorMetaElement.setAttribute('content', this.getBackgroundColor())
      }
      this.toggleTranslucentUIColors()
    }
  }

  /**
   * Activates themes with non-layerable (color) themes first. A layerable
   * theme whose preloaded link already loaded calls its load handler
   * synchronously during activation; if it ran before a pending color theme
   * was registered, that handler would clear the boot styles and persist
   * the default light background. Registering the color theme first keeps
   * its load pending in `pendingNonLayerableLoads` until it actually loads.
   * Skipped themes (not entitled, no URL, already active) are filtered by
   * `activateTheme` before anything is registered as pending.
   */
  private activateThemes(themes: UIFeature<ThemeFeatureDescription>[], skipEntitlementCheck = false) {
    const ordered = [...themes].sort((a, b) => Number(Boolean(a.layerable)) - Number(Boolean(b.layerable)))
    for (const theme of ordered) {
      this.activateTheme(theme, skipEntitlementCheck)
    }
  }

  private removeStaleBootThemeLinks() {
    const activeIds = new Set(this.themesActiveInTheUI.getList().map((entry) => entry.value))
    for (const id of this.deferredRemovalLinks.keys()) {
      activeIds.add(id)
    }
    document.querySelectorAll('link[data-sn-theme-boot]').forEach((link) => {
      if (!activeIds.has(link.id)) {
        link.remove()
      }
    })
  }

  private deactivateAllThemes() {
    const activeThemes = this.themesActiveInTheUI.getList()
    for (const uuid of activeThemes) {
      this.deactivateThemeInTheUI(uuid)
    }
    this.flushDeferredRemovalLinks()
    this.pendingNonLayerableLoads.clear()
  }

  private isLayerableThemeId(id: NativeFeatureIdentifier | Uuid): boolean {
    if (id instanceof Uuid) {
      const item = this.application.items.findItem<ComponentInterface>(id.value)
      return item ? new UIFeature<ThemeFeatureDescription>(item).layerable : false
    }
    return FindNativeTheme(id.value)?.layerable ?? false
  }

  private removeLinkElement(element: HTMLLinkElement) {
    element.onload = null
    element.onerror = null
    element.disabled = true
    element.parentNode?.removeChild(element)
  }

  /* Removes held outgoing links in the same synchronous step as the
     incoming theme's load (or a teardown/fallback path), so the browser
     paints old theme -> new theme in one frame with no zero-theme gap. */
  private flushDeferredRemovalLinks() {
    for (const link of this.deferredRemovalLinks.values()) {
      this.removeLinkElement(link)
    }
    this.deferredRemovalLinks.clear()
  }

  private activateTheme(theme: UIFeature<ThemeFeatureDescription>, skipEntitlementCheck = false) {
    if (this.themesActiveInTheUI.has(theme.uniqueIdentifier)) {
      return
    }

    if (
      !skipEntitlementCheck &&
      this.application.features.getFeatureStatus(theme.uniqueIdentifier) !== FeatureStatus.Entitled
    ) {
      return
    }

    const url = this.application.componentManager.urlForFeature(theme)
    if (!url) {
      return
    }

    this.themesActiveInTheUI.add(theme.uniqueIdentifier)

    const handleLoad = () => {
      if (!this.themesActiveInTheUI || !this.themesActiveInTheUI.has(theme.uniqueIdentifier)) {
        return
      }

      this.pendingNonLayerableLoads.delete(theme.uniqueIdentifier.value)

      if (this.pendingNonLayerableLoads.size === 0) {
        this.flushDeferredRemovalLinks()
        this.syncThemeColorMetadata()
      }

      if (this.application.isNativeMobileWeb()) {
        setTimeout(() => {
          if (!this.themesActiveInTheUI) {
            return
          }
          const backgroundColorString = this.getBackgroundColor()
          const backgroundColor = new Color(backgroundColorString)
          this.application.mobileDevice.handleThemeSchemeChange(backgroundColor.isDark(), backgroundColorString)
        })
      }

      this.toggleTranslucentUIColors()
    }

    const handleError = (link: HTMLLinkElement) => {
      if (!this.themesActiveInTheUI || !this.themesActiveInTheUI.has(theme.uniqueIdentifier)) {
        return
      }

      this.pendingNonLayerableLoads.delete(theme.uniqueIdentifier.value)
      this.themesActiveInTheUI.remove(theme.uniqueIdentifier)
      this.removeLinkElement(link)

      if (this.pendingNonLayerableLoads.size === 0) {
        /* Fall back to whatever stylesheet remains (usually Default): drop
           the held outgoing link so <head> matches the UI state and the
           failed theme can be activated again, and resync the painted
           colors instead of leaving the outgoing theme's scheme stale. */
        this.flushDeferredRemovalLinks()
        this.clearBootThemeStyles()
        const backgroundColor = this.getBackgroundColor()
        try {
          document.documentElement.style.colorScheme = new Color(backgroundColor).isDark() ? 'dark' : 'light'
          document.documentElement.style.setProperty('--sn-boot-background', backgroundColor)
        } catch (error) {
          console.error(error)
        }
        const themeColorMetaElement = document.querySelector('meta[name="theme-color"]')
        if (themeColorMetaElement) {
          themeColorMetaElement.setAttribute('content', backgroundColor)
        }
        this.toggleTranslucentUIColors()
      }
    }

    if (!theme.layerable) {
      this.pendingNonLayerableLoads.add(theme.uniqueIdentifier.value)
    }

    const existingLink = document.getElementById(theme.uniqueIdentifier.value) as HTMLLinkElement | null
    if (existingLink && existingLink.href === url) {
      /* Rescue a held outgoing link when switching back to its theme with
         no new request; it is no longer deferred once re-activated. */
      this.deferredRemovalLinks.delete(theme.uniqueIdentifier.value)
      existingLink.removeAttribute('data-sn-theme-boot')
      if (existingLink.getAttribute('data-sn-theme-failed') === '1') {
        handleError(existingLink)
      } else if (existingLink.sheet) {
        handleLoad()
      } else {
        existingLink.onload = handleLoad
        existingLink.onerror = () => handleError(existingLink)
      }
      return
    }

    if (existingLink) {
      this.deferredRemovalLinks.delete(theme.uniqueIdentifier.value)
      this.removeLinkElement(existingLink)
    }

    const link = document.createElement('link')
    link.href = url
    link.type = 'text/css'
    link.rel = 'stylesheet'
    link.media = 'screen,print'
    link.id = theme.uniqueIdentifier.value
    link.onload = handleLoad
    link.onerror = () => handleError(link)
    document.getElementsByTagName('head')[0].appendChild(link)
  }

  private deactivateThemeInTheUI(id: NativeFeatureIdentifier | Uuid) {
    if (!this.themesActiveInTheUI.has(id)) {
      return
    }

    /* A theme absent from the pending set has already loaded, so its link
       can be held while a replacement color theme loads. A still-pending
       (or layerable) theme is removed immediately. */
    const wasPending = this.pendingNonLayerableLoads.delete(id.value)
    this.themesActiveInTheUI.remove(id)

    const element = document.getElementById(id.value) as HTMLLinkElement | null
    if (element) {
      if (!wasPending && !this.isLayerableThemeId(id) && this.pendingNonLayerableLoads.size > 0) {
        this.deferredRemovalLinks.set(id.value, element)
      } else {
        this.deferredRemovalLinks.delete(id.value)
        this.removeLinkElement(element)
      }
    }

    if (this.themesActiveInTheUI.isEmpty()) {
      if (this.application.isNativeMobileWeb()) {
        this.application.mobileDevice.handleThemeSchemeChange(false, '#ffffff')
      }
      this.flushDeferredRemovalLinks()
      this.removeBootTheme()
      this.clearBootThemeStyles()
      document.documentElement.style.colorScheme = 'light'
      const themeColorMetaElement = document.querySelector('meta[name="theme-color"]')
      if (themeColorMetaElement) {
        themeColorMetaElement.setAttribute('content', this.getBackgroundColor())
      }
      this.toggleTranslucentUIColors()
    } else if (this.pendingNonLayerableLoads.size === 0) {
      this.flushDeferredRemovalLinks()
      this.syncThemeColorMetadata()
      this.toggleTranslucentUIColors()
    }
  }

  private getBackgroundColor() {
    const bgColor = getComputedStyle(document.documentElement).getPropertyValue('--sn-stylekit-background-color').trim()
    return bgColor.length ? bgColor : '#ffffff'
  }

  private shouldUseTranslucentUI() {
    return this.preferences.getLocalValue(LocalPrefKey.UseTranslucentUI, PrefDefaults[LocalPrefKey.UseTranslucentUI])
  }

  private toggleTranslucentUIColors() {
    if (!this.shouldUseTranslucentUI()) {
      document.documentElement.style.removeProperty('--popover-background-color')
      document.documentElement.style.removeProperty('--popover-backdrop-filter')
      document.body.classList.remove('translucent-ui')
      return
    }
    try {
      const backgroundColor = new Color(this.getBackgroundColor())
      const backdropFilter = backgroundColor.isDark()
        ? 'blur(12px) saturate(190%) contrast(70%) brightness(80%)'
        : 'blur(12px) saturate(190%) contrast(50%) brightness(130%)'
      const translucentBackgroundColor = backgroundColor.setAlpha(0.65).toString()
      document.documentElement.style.setProperty('--popover-background-color', translucentBackgroundColor)
      document.documentElement.style.setProperty('--popover-backdrop-filter', backdropFilter)
      document.body.classList.add('translucent-ui')
    } catch (error) {
      console.error(error)
    }
  }

  /**
   * Syncs the active theme's background color to the 'theme-color' meta tag
   * https://developer.mozilla.org/en-US/docs/Web/HTML/Element/meta/name/theme-color
   */
  private syncThemeColorMetadata() {
    /* Hand off from theme-boot.js: it painted the previous theme's colors
       as inline custom properties before first paint. Remove them first so
       the values read below come from the loaded theme stylesheet, which
       is authoritative from here on. */
    this.clearBootThemeStyles()

    const backgroundColor = this.getBackgroundColor()
    const computedStyle = getComputedStyle(document.documentElement)
    const contrastBackgroundColor = computedStyle.getPropertyValue('--sn-stylekit-contrast-background-color').trim()
    const foregroundColor = computedStyle.getPropertyValue('--sn-stylekit-foreground-color').trim()
    const contrastForegroundColor = computedStyle.getPropertyValue('--sn-stylekit-contrast-foreground-color').trim()
    const secondaryBackgroundColor = computedStyle.getPropertyValue('--sn-stylekit-secondary-background-color').trim()
    const borderColor = computedStyle.getPropertyValue('--sn-stylekit-border-color').trim()
    const contrastBorderColor = computedStyle.getPropertyValue('--sn-stylekit-contrast-border-color').trim()
    const secondaryBorderColor = computedStyle.getPropertyValue('--sn-stylekit-secondary-border-color').trim()
    const secondaryForegroundColor = computedStyle.getPropertyValue('--sn-stylekit-secondary-foreground-color').trim()
    const paragraphTextColor = computedStyle.getPropertyValue('--sn-stylekit-paragraph-text-color').trim()
    const navigationItemSelectedBackgroundColor = computedStyle
      .getPropertyValue('--navigation-item-selected-background-color')
      .trim()

    const themeColorMetaElement = document.querySelector('meta[name="theme-color"]')
    if (themeColorMetaElement) {
      themeColorMetaElement.setAttribute('content', backgroundColor)
    }

    try {
      const dark = new Color(backgroundColor).isDark()
      document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
      /* Mobile's shell paints this var on html/body; keep it synced to the
         active theme so handing off does not repaint the body black. */
      document.documentElement.style.setProperty('--sn-boot-background', backgroundColor)
      const bootTheme: Record<string, string | boolean | string[]> = { backgroundColor, dark }
      if (contrastBackgroundColor) {
        bootTheme.contrastBackgroundColor = contrastBackgroundColor
      }
      if (foregroundColor) {
        bootTheme.foregroundColor = foregroundColor
      }
      if (contrastForegroundColor) {
        bootTheme.contrastForegroundColor = contrastForegroundColor
      }
      if (secondaryBackgroundColor) {
        bootTheme.secondaryBackgroundColor = secondaryBackgroundColor
      }
      if (borderColor) {
        bootTheme.borderColor = borderColor
      }
      if (contrastBorderColor) {
        bootTheme.contrastBorderColor = contrastBorderColor
      }
      if (secondaryBorderColor) {
        bootTheme.secondaryBorderColor = secondaryBorderColor
      }
      if (secondaryForegroundColor) {
        bootTheme.secondaryForegroundColor = secondaryForegroundColor
      }
      if (paragraphTextColor) {
        bootTheme.paragraphTextColor = paragraphTextColor
      }
      if (navigationItemSelectedBackgroundColor) {
        bootTheme.navigationItemSelectedBackgroundColor = navigationItemSelectedBackgroundColor
      }
      bootTheme.identifiers = this.themesActiveInTheUI.getList().map((entry) => entry.value)
      bootTheme.useSystemColorScheme = this.preferences.getLocalValue(LocalPrefKey.UseSystemColorScheme, false)
      bootTheme.autoLightTheme = this.preferences.getLocalValue(
        LocalPrefKey.AutoLightThemeIdentifier,
        DefaultThemeIdentifier,
      )
      bootTheme.autoDarkTheme = this.preferences.getLocalValue(
        LocalPrefKey.AutoDarkThemeIdentifier,
        NativeFeatureIdentifier.TYPES.DarkTheme,
      )
      localStorage.setItem(BootThemeKey, JSON.stringify(bootTheme))
    } catch (error) {
      console.error(error)
    }
  }

  private clearBootThemeStyles() {
    const style = document.documentElement.style
    style.removeProperty('background-color')
    style.removeProperty('--sn-stylekit-background-color')
    style.removeProperty('--sn-stylekit-contrast-background-color')
    style.removeProperty('--sn-stylekit-foreground-color')
    style.removeProperty('--sn-stylekit-contrast-foreground-color')
    style.removeProperty('--sn-stylekit-secondary-background-color')
    style.removeProperty('--sn-stylekit-border-color')
    style.removeProperty('--sn-stylekit-contrast-border-color')
    style.removeProperty('--sn-stylekit-secondary-border-color')
    style.removeProperty('--sn-stylekit-secondary-foreground-color')
    style.removeProperty('--sn-stylekit-paragraph-text-color')
    style.removeProperty('--navigation-item-selected-background-color')
    style.removeProperty('--sn-boot-background')
  }

  private removeBootTheme() {
    try {
      localStorage.removeItem(BootThemeKey)
    } catch (error) {
      console.error(error)
    }
  }

  private async cacheThemeState() {
    const themes = this.themesActiveInTheUI.asThemes()

    if (themes.length === 0) {
      this.removeBootTheme()
    }

    const mapped = themes.map((theme) => {
      if (theme.isComponent) {
        const payload = theme.asComponent.payloadRepresentation()
        return CreateDecryptedLocalStorageContextPayload(payload)
      } else {
        const payload = theme.asFeatureDescription
        return payload
      }
    })

    return this.application.setValue(CachedThemesKey, mapped, StorageValueModes.Nonwrapped)
  }

  private getCachedThemes(): UIFeature<ThemeFeatureDescription>[] {
    const cachedThemes = this.application.getValue<LocalStorageDecryptedContextualPayload[]>(
      CachedThemesKey,
      StorageValueModes.Nonwrapped,
    )

    if (!cachedThemes) {
      return []
    }

    const features: UIFeature<ThemeFeatureDescription>[] = []

    for (const cachedTheme of cachedThemes) {
      if ('uuid' in cachedTheme) {
        const payload = this.application.items.createPayloadFromObject(cachedTheme)
        const theme = this.application.items.createItemFromPayload<ComponentInterface>(payload)
        features.push(new UIFeature<ThemeFeatureDescription>(theme))
      } else if ('identifier' in cachedTheme) {
        const feature = FindNativeTheme((cachedTheme as ThemeFeatureDescription).identifier)
        if (feature) {
          features.push(new UIFeature<ThemeFeatureDescription>(feature))
        }
      }
    }

    return features
  }
}
