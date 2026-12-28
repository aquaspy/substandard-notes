import { UIFeature, NativeFeatureIdentifier, ThemeFeatureDescription } from '@standardnotes/snjs'
import { FunctionComponent, MouseEventHandler, useCallback, useMemo } from 'react'
import { isMobileScreen } from '@/Utils'
import { classNames } from '@standardnotes/utils'
import MenuSwitchButtonItem from '../Menu/MenuSwitchButtonItem'
import MenuRadioButtonItem from '../Menu/MenuRadioButtonItem'
import { useKeyboardService } from '../KeyboardServiceProvider'
import { TOGGLE_DARK_MODE_COMMAND } from '@standardnotes/ui-services'
import { KeyboardShortcutIndicator } from '../KeyboardShortcutIndicator/KeyboardShortcutIndicator'
import { useApplication } from '../ApplicationProvider'

type Props = {
  uiFeature: UIFeature<ThemeFeatureDescription>
}

const ThemesMenuButton: FunctionComponent<Props> = ({ uiFeature }) => {
  const application = useApplication()
  const keyboardService = useKeyboardService()

  const toggleTheme = useCallback(() => {
    const isThemeLayerable = uiFeature.layerable

    const themeIsLayerableOrNotActive = isThemeLayerable || !application.componentManager.isThemeActive(uiFeature)

    if (themeIsLayerableOrNotActive) {
      void application.componentManager.toggleTheme(uiFeature)
    }
  }, [application, uiFeature])

  const onClick: MouseEventHandler<HTMLButtonElement> = useCallback(
    (event) => {
      event.preventDefault()
      toggleTheme()
    },
    [toggleTheme],
  )

  const isMobile = application.isNativeMobileWeb() || isMobileScreen()
  const shouldHideButton = uiFeature.featureIdentifier === NativeFeatureIdentifier.TYPES.DynamicTheme && isMobile

  const darkThemeShortcut = useMemo(() => {
    if (uiFeature.featureIdentifier === NativeFeatureIdentifier.TYPES.DarkTheme) {
      return keyboardService.keyboardShortcutForCommand(TOGGLE_DARK_MODE_COMMAND)
    }
  }, [keyboardService, uiFeature.featureIdentifier])

  if (shouldHideButton) {
    return null
  }

  const themeActive = uiFeature ? application.componentManager.isThemeActive(uiFeature) : false

  const dockIcon = uiFeature.dockIcon

  return uiFeature.layerable ? (
    <MenuSwitchButtonItem checked={themeActive} onChange={() => toggleTheme()}>
      {uiFeature.displayName}
    </MenuSwitchButtonItem>
  ) : (
    <MenuRadioButtonItem checked={themeActive} onClick={onClick}>
      <span className={classNames('mr-auto', themeActive ? 'font-semibold' : undefined)}>{uiFeature.displayName}</span>
      {darkThemeShortcut && <KeyboardShortcutIndicator className="mr-2" shortcut={darkThemeShortcut} />}
      <div
        className="h-5 w-5 rounded-full"
        style={{
          backgroundColor: dockIcon?.background_color,
        }}
      ></div>
    </MenuRadioButtonItem>
  )
}

export default ThemesMenuButton
