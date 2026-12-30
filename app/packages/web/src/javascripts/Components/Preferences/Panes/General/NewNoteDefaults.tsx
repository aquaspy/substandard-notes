import Dropdown from '@/Components/Dropdown/Dropdown'
import { Subtitle, Title } from '../../PreferencesComponents/Content'
import PreferencesGroup from '../../PreferencesComponents/PreferencesGroup'
import PreferencesSegment from '../../PreferencesComponents/PreferencesSegment'
import { ChangeEventHandler, useCallback, useEffect, useRef, useState } from 'react'
import { useApplication } from '@/Components/ApplicationProvider'
import { NewNoteTitleFormat, PrefDefaults, PrefKey, classNames } from '@standardnotes/snjs'
import {
  NOTE_TITLE_FORMAT_PATTERN_EXAMPLE,
  getNoteTitleFormatOptions,
} from '@/Components/ContentListView/Header/NoteTitleFormatOptions'
import { ErrorBoundary } from '@/Utils/ErrorBoundary'
import { getDayjsFormattedString } from '@/Utils/GetDayjsFormattedString'
import { jtString } from '@standardnotes/features'
import { c } from 'ttag'

const PrefChangeDebounceTimeInMs = 25
const HelpPageUrl = 'https://day.js.org/docs/en/display/format#list-of-all-available-formats'

const NewNoteDefaults = () => {
  const application = useApplication()

  const [newNoteTitleFormat, setNewNoteTitleFormat] = useState<NewNoteTitleFormat>(
    NewNoteTitleFormat.CurrentDateAndTime,
  )
  const [customNoteTitleFormat, setCustomNoteTitleFormat] = useState('')

  const reloadPreferences = useCallback(() => {
    setNewNoteTitleFormat(
      application.getPreference(PrefKey.NewNoteTitleFormat, PrefDefaults[PrefKey.NewNoteTitleFormat]),
    )

    setCustomNoteTitleFormat(
      application.getPreference(PrefKey.CustomNoteTitleFormat, PrefDefaults[PrefKey.CustomNoteTitleFormat]),
    )
  }, [application])

  useEffect(() => {
    void reloadPreferences()
  }, [reloadPreferences])

  const setNewNoteTitleFormatChange = useCallback(
    (value: string) => {
      setNewNoteTitleFormat(value as NewNoteTitleFormat)
      void application.setPreference(PrefKey.NewNoteTitleFormat, value as NewNoteTitleFormat)
    },
    [application],
  )

  const debounceTimeoutRef = useRef<number | undefined>(undefined)

  const handleCustomFormatInputChange: ChangeEventHandler<HTMLInputElement> = (event) => {
    const newFormat = event.currentTarget.value
    setCustomNoteTitleFormat(newFormat)

    if (debounceTimeoutRef.current) {
      clearTimeout(debounceTimeoutRef.current)
    }

    debounceTimeoutRef.current = window.setTimeout(async () => {
      void application.setPreference(PrefKey.CustomNoteTitleFormat, newFormat)
    }, PrefChangeDebounceTimeInMs)
  }

  return (
    <PreferencesGroup>
      <PreferencesSegment>
        <Title>{c('B6.Preferences.General.Title').t`New Note Defaults`}</Title>
        <div className="mt-2">
          <div>
            <Subtitle>{c('B6.Preferences.General.Subtitle').t`Title Format`}</Subtitle>
            <div className="mt-2">
              <Dropdown
                label={c('B6.Preferences.General.Action').t`Select the format for the note title`}
                items={getNoteTitleFormatOptions()}
                value={newNoteTitleFormat}
                onChange={setNewNoteTitleFormatChange}
              />
            </div>
            {newNoteTitleFormat === NewNoteTitleFormat.CustomFormat && (
              <div className="mt-2">
                <div className="mt-2">
                  <input
                    className={classNames(
                      'w-full min-w-55 rounded border border-solid border-passive-3 bg-default px-2 py-1.5 text-base md:w-auto md:translucent-ui:bg-transparent lg:text-sm',
                      'focus-within:ring-2 focus-within:ring-info',
                    )}
                    placeholder={jtString(
                      c('B6.Preferences.General.Placeholder').jt`e.g. ${NOTE_TITLE_FORMAT_PATTERN_EXAMPLE}`,
                    )}
                    value={customNoteTitleFormat}
                    onChange={handleCustomFormatInputChange}
                    spellCheck={false}
                  />
                </div>
                <div className="mt-3 text-neutral">
                  <span className="font-bold">{c('B6.Preferences.General.Label').t`Preview:`} </span>
                  <ErrorBoundary>
                    <em>{getDayjsFormattedString(undefined, customNoteTitleFormat)}</em>
                  </ErrorBoundary>
                </div>
                <div className="mt-2 text-neutral">
                  <a
                    className="underline"
                    href={HelpPageUrl}
                    rel="noreferrer"
                    target="_blank"
                    onClick={(event) => {
                      if (application.isNativeMobileWeb()) {
                        event.preventDefault()
                        application.mobileDevice.openUrl(HelpPageUrl)
                      }
                    }}
                  >
                    {c('B6.Preferences.General.Action').t`Options`}
                  </a>
                  {c('B6.Preferences.General.Info').t`. Use [] to escape formatting.`}
                </div>
              </div>
            )}
          </div>
        </div>
      </PreferencesSegment>
    </PreferencesGroup>
  )
}

export default NewNoteDefaults
