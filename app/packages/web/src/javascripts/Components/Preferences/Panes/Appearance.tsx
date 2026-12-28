import Dropdown from '@/Components/Dropdown/Dropdown'
import { DropdownItem } from '@/Components/Dropdown/DropdownItem'
import HorizontalSeparator from '@/Components/Shared/HorizontalSeparator'
import Switch from '@/Components/Switch/Switch'
import { WebApplication } from '@/Application/WebApplication'
import { naturalSort, LocalPrefKey } from '@standardnotes/snjs'
import { observer } from 'mobx-react-lite'
import { FunctionComponent, useEffect, useState } from 'react'
import { Subtitle, Title, Text } from '@/Components/Preferences/PreferencesComponents/Content'
import PreferencesPane from '../PreferencesComponents/PreferencesPane'
import PreferencesGroup from '../PreferencesComponents/PreferencesGroup'
import PreferencesSegment from '../PreferencesComponents/PreferencesSegment'
import EditorAppearance from './Appearance/EditorAppearance'
import { GetAllThemesUseCase } from '@standardnotes/ui-services'
import { useLocalPreference } from '@/Hooks/usePreference'
import { c } from 'ttag'

type Props = {
  application: WebApplication
}

const Appearance: FunctionComponent<Props> = ({ application }) => {
  const [themeItems, setThemeItems] = useState<DropdownItem[]>([])

  const [autoLightTheme, setAutoLightTheme] = useLocalPreference(LocalPrefKey.AutoLightThemeIdentifier)
  const [autoDarkTheme, setAutoDarkTheme] = useLocalPreference(LocalPrefKey.AutoDarkThemeIdentifier)
  const [useDeviceSettings, setUseDeviceSettings] = useLocalPreference(LocalPrefKey.UseSystemColorScheme)

  const [useTranslucentUI, setUseTranslucentUI] = useLocalPreference(LocalPrefKey.UseTranslucentUI)
  const toggleTranslucentUI = () => {
    setUseTranslucentUI(!useTranslucentUI)
  }

  useEffect(() => {
    const usecase = new GetAllThemesUseCase(application.items)
    const { thirdParty, native } = usecase.execute({ excludeLayerable: true })

    const dropdownItems: DropdownItem[] = []

    dropdownItems.push({
      label: c('B6.Preferences.Appearance.Label').t`Default`,
      value: 'Default',
    })

    dropdownItems.push(
      ...native.map((theme) => {
        return {
          label: theme.displayName as string,
          value: theme.featureIdentifier,
        }
      }),
    )

    dropdownItems.push(
      ...thirdParty.map((theme) => {
        return {
          label: theme.displayName,
          value: theme.featureIdentifier,
        }
      }),
    )

    setThemeItems(naturalSort(dropdownItems, 'label'))
  }, [application])

  const toggleUseDeviceSettings = () => {
    setUseDeviceSettings(!useDeviceSettings)
    if (!application.preferences.getLocalValue(LocalPrefKey.AutoLightThemeIdentifier)) {
      setAutoLightTheme(autoLightTheme)
    }
    if (!application.preferences.getLocalValue(LocalPrefKey.AutoDarkThemeIdentifier)) {
      setAutoDarkTheme(autoDarkTheme)
    }
    setUseDeviceSettings(!useDeviceSettings)
  }

  const changeAutoLightTheme = (value: string) => {
    setAutoLightTheme(value)
  }

  const changeAutoDarkTheme = (value: string) => {
    setAutoDarkTheme(value)
  }

  return (
    <PreferencesPane>
      <PreferencesGroup>
        <PreferencesSegment>
          <Title>{c('B6.Preferences.Appearance.Title').t`Themes`}</Title>
          <div className="mt-2">
            <div className="flex justify-between gap-2 md:items-center">
              <div className="flex flex-col">
                <Subtitle>{c('B6.Preferences.Appearance.Subtitle').t`Disable translucent UI`}</Subtitle>
                <Text>{c('B6.Preferences.Appearance.Info')
                  .t`Use opaque style for UI elements instead of translucency`}</Text>
              </div>
              <Switch onChange={toggleTranslucentUI} checked={!useTranslucentUI} />
            </div>
            <HorizontalSeparator classes="my-4" />
            <div className="flex justify-between gap-2 md:items-center">
              <div className="flex flex-col">
                <Subtitle>{c('B6.Preferences.Appearance.Subtitle').t`Use system color scheme`}</Subtitle>
                <Text>{c('B6.Preferences.Appearance.Info')
                  .t`Automatically change active theme based on your system settings.`}</Text>
              </div>
              <Switch onChange={toggleUseDeviceSettings} checked={useDeviceSettings} />
            </div>
            <HorizontalSeparator classes="my-4" />
            <div>
              <Subtitle>{c('B6.Preferences.Appearance.Subtitle').t`Automatic Light Theme`}</Subtitle>
              <Text>{c('B6.Preferences.Appearance.Info').t`Theme to be used for system light mode:`}</Text>
              <div className="mt-2">
                <Dropdown
                  label={c('B6.Preferences.Appearance.Label').t`Select the automatic light theme`}
                  items={themeItems}
                  value={autoLightTheme}
                  onChange={changeAutoLightTheme}
                  disabled={!useDeviceSettings}
                />
              </div>
            </div>
            <HorizontalSeparator classes="my-4" />
            <div>
              <Subtitle>{c('B6.Preferences.Appearance.Subtitle').t`Automatic Dark Theme`}</Subtitle>
              <Text>{c('B6.Preferences.Appearance.Info').t`Theme to be used for system dark mode:`}</Text>
              <div className="mt-2">
                <Dropdown
                  label={c('B6.Preferences.Appearance.Label').t`Select the automatic dark theme`}
                  items={themeItems}
                  value={autoDarkTheme}
                  onChange={changeAutoDarkTheme}
                  disabled={!useDeviceSettings}
                />
              </div>
            </div>
          </div>
        </PreferencesSegment>
      </PreferencesGroup>
      <EditorAppearance application={application} />
    </PreferencesPane>
  )
}

export default observer(Appearance)
