import Dropdown from '@/Components/Dropdown/Dropdown'
import { DropdownItem } from '@/Components/Dropdown/DropdownItem'
import { Subtitle, Text, Title } from '@/Components/Preferences/PreferencesComponents/Content'
import { localizationStore } from '@/Controllers/Localization/LocalizationStore'
import { WebApplication } from '@/Application/WebApplication'
import { isDesktopApplication } from '@/Utils'
import { FunctionComponent, useCallback, useState } from 'react'
import { observer } from 'mobx-react-lite'
import PreferencesGroup from '../../PreferencesComponents/PreferencesGroup'
import PreferencesSegment from '../../PreferencesComponents/PreferencesSegment'
import { c } from 'ttag'
import { ElementIds } from '@/Constants/ElementIDs'

type Props = {
  application: WebApplication
}

const Language: FunctionComponent<Props> = ({ application }) => {
  const localeItems: DropdownItem[] = Object.entries(localizationStore.availableLocales)
    .sort(([, leftLabel], [, rightLabel]) => leftLabel.localeCompare(rightLabel))
    .map(([localeCode, label]) => ({
      label,
      value: localeCode,
    }))

  const showLanguageDropdown = localeItems.length > 0
  const showLanguageOptionsError = localizationStore.availableLocalesFailedToLoad
  const usesOsLanguage = isDesktopApplication() || application.isNativeMobileWeb()

  const [switchingToLocale, setSwitchingToLocale] = useState<string>()

  const onLocaleChange = useCallback(
    async (value: string) => {
      setSwitchingToLocale(value)
      const isReloading = await application.localizationController.changeLocaleAndReload(value)
      if (!isReloading) {
        setSwitchingToLocale(undefined)
      }
    },
    [application],
  )

  return (
    <PreferencesGroup id={ElementIds.LanguagePreferencesSection}>
      <PreferencesSegment>
        <div className="flex items-center justify-between">
          <div className="flex items-start">
            <Title>{c('B6.Preferences.General.Language.Title').t`Language Preferences`}</Title>
          </div>
        </div>

        <Text>
          {usesOsLanguage
            ? c('B6.Preferences.General.Language.Info')
                .t`Use the app in your preferred language. Your OS language is used when no preference is set.`
            : c('B6.Preferences.General.Language.Info')
                .t`Use the app in your preferred language. Your browser language is used when no preference is set.`}
        </Text>

        {showLanguageDropdown && (
          <div className="mt-4">
            <Subtitle>{c('B6.Preferences.General.Language.Subtitle').t`App language`}</Subtitle>
            <div className="mt-2">
              <Dropdown
                label={c('B6.Preferences.General.Language.Action').t`Select the app language`}
                items={localeItems}
                value={switchingToLocale ?? localizationStore.currentLocale}
                onChange={onLocaleChange}
                disabled={switchingToLocale !== undefined}
              />
            </div>
          </div>
        )}

        {showLanguageOptionsError && (
          <div className="mt-4 text-danger">
            {c('B6.Preferences.General.Language.Error')
              .t`Failed to load language options. Please reload the app and try again.`}
          </div>
        )}
      </PreferencesSegment>
    </PreferencesGroup>
  )
}

export default observer(Language)
