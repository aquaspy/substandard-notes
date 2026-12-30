import {
  NewNoteTitleFormat,
  PrefKey,
  TagPreferences,
  isSmartView,
  isSystemView,
  SystemViewId,
  PrefDefaults,
} from '@standardnotes/snjs'
import { observer } from 'mobx-react-lite'
import { ChangeEventHandler, FunctionComponent, useCallback, useEffect, useRef, useState } from 'react'
import Dropdown from '@/Components/Dropdown/Dropdown'
import { WebApplication } from '@/Application/WebApplication'
import { AnyTag } from '@/Controllers/Navigation/AnyTagType'
import { PreferenceMode } from './PreferenceMode'
import { classNames } from '@standardnotes/utils'
import { NOTE_TITLE_FORMAT_PATTERN_EXAMPLE, getNoteTitleFormatOptions } from './NoteTitleFormatOptions'
import { getDayjsFormattedString } from '@/Utils/GetDayjsFormattedString'
import { ErrorBoundary } from '@/Utils/ErrorBoundary'
import { jtString } from '@standardnotes/features'
import { c } from 'ttag'

const PrefChangeDebounceTimeInMs = 25

const HelpPageUrl = 'https://day.js.org/docs/en/display/format#list-of-all-available-formats'

type Props = {
  application: WebApplication
  selectedTag: AnyTag
  mode: PreferenceMode
  changePreferencesCallback: (properties: Partial<TagPreferences>) => Promise<void>
  disabled?: boolean
}

function CustomNoteTitleFormatPreview({ format }: { format: string }) {
  return <em>{getDayjsFormattedString(undefined, format)}</em>
}

const NewNotePreferences: FunctionComponent<Props> = ({
  application,
  selectedTag,
  mode,
  changePreferencesCallback,
  disabled,
}: Props) => {
  const isSystemTag = isSmartView(selectedTag) && isSystemView(selectedTag)
  const selectedTagPreferences = isSystemTag
    ? application.getPreference(PrefKey.SystemViewPreferences)?.[selectedTag.uuid as SystemViewId]
    : selectedTag.preferences

  const [newNoteTitleFormat, setNewNoteTitleFormat] = useState<NewNoteTitleFormat>(
    NewNoteTitleFormat.CurrentDateAndTime,
  )
  const [customNoteTitleFormat, setCustomNoteTitleFormat] = useState('')

  const reloadPreferences = useCallback(() => {
    if (mode === 'tag' && selectedTagPreferences?.newNoteTitleFormat) {
      setNewNoteTitleFormat(selectedTagPreferences?.newNoteTitleFormat)
    } else {
      setNewNoteTitleFormat(
        application.getPreference(PrefKey.NewNoteTitleFormat, PrefDefaults[PrefKey.NewNoteTitleFormat]),
      )
    }
  }, [mode, selectedTagPreferences?.newNoteTitleFormat, application])

  useEffect(() => {
    if (mode === 'tag' && selectedTagPreferences?.customNoteTitleFormat) {
      setCustomNoteTitleFormat(selectedTagPreferences?.customNoteTitleFormat)
    } else {
      setCustomNoteTitleFormat(
        application.getPreference(PrefKey.CustomNoteTitleFormat, PrefDefaults[PrefKey.CustomNoteTitleFormat]),
      )
    }
  }, [application, mode, selectedTag, selectedTagPreferences?.customNoteTitleFormat])

  useEffect(() => {
    void reloadPreferences()
  }, [reloadPreferences])

  const setNewNoteTitleFormatChange = (value: string) => {
    setNewNoteTitleFormat(value as NewNoteTitleFormat)
    if (mode === 'global') {
      void application.setPreference(PrefKey.NewNoteTitleFormat, value as NewNoteTitleFormat)
    } else {
      void changePreferencesCallback({ newNoteTitleFormat: value as NewNoteTitleFormat })
    }
  }

  const debounceTimeoutRef = useRef<number | undefined>(undefined)

  const handleCustomFormatInputChange: ChangeEventHandler<HTMLInputElement> = (event) => {
    const newFormat = event.currentTarget.value
    setCustomNoteTitleFormat(newFormat)

    if (debounceTimeoutRef.current) {
      clearTimeout(debounceTimeoutRef.current)
    }

    debounceTimeoutRef.current = window.setTimeout(async () => {
      if (mode === 'tag') {
        void changePreferencesCallback({ customNoteTitleFormat: newFormat })
      } else {
        void application.setPreference(PrefKey.CustomNoteTitleFormat, newFormat)
      }
    }, PrefChangeDebounceTimeInMs)
  }

  const titleFormatOptionsLink = (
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
      {c('B3.Notes.NoteList.Action').t`Options`}
    </a>
  )

  const bracketsLiteral = <code>[]</code>

  const titleFormatPreview = (
    <ErrorBoundary>
      <CustomNoteTitleFormatPreview format={customNoteTitleFormat} />
    </ErrorBoundary>
  )

  return (
    <div className="px-3 py-3">
      <div>
        <div className="mt-3 text-mobile-menu-item md:text-menu-item">{c('B3.Notes.NoteList.Label')
          .t`Title Format`}</div>
        <div className="mt-2">
          <Dropdown
            disabled={disabled}
            fullWidth={true}
            label={c('B3.Notes.NoteList.Label').t`Select the format for the note title`}
            items={getNoteTitleFormatOptions()}
            value={newNoteTitleFormat}
            onChange={setNewNoteTitleFormatChange}
          />
        </div>
      </div>
      {newNoteTitleFormat === NewNoteTitleFormat.CustomFormat && (
        <div className="mt-2">
          <div className="mt-2">
            <input
              disabled={disabled}
              className={classNames(
                'w-full min-w-55 rounded border border-solid border-passive-3 bg-default px-2 py-1.5 text-sm md:translucent-ui:bg-transparent',
                'focus-within:ring-2 focus-within:ring-info',
              )}
              placeholder={jtString(c('B3.Notes.NoteList.Label').jt`e.g. ${NOTE_TITLE_FORMAT_PATTERN_EXAMPLE}`)}
              value={customNoteTitleFormat}
              onChange={handleCustomFormatInputChange}
              spellCheck={false}
            />
          </div>
          <div className="mt-3 text-neutral">{c('B3.Notes.NoteList.Info').jt`Preview: ${titleFormatPreview}`}</div>
          <div className="mt-2 text-neutral">
            {c('B3.Notes.NoteList.Info').jt`${titleFormatOptionsLink}. Use ${bracketsLiteral} to escape formatting.`}
          </div>
        </div>
      )}
    </div>
  )
}

export default observer(NewNotePreferences)
