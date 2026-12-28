import { PrefKey, Platform } from '@standardnotes/snjs'
import { Subtitle, Text, Title } from '@/Components/Preferences/PreferencesComponents/Content'
import { WebApplication } from '@/Application/WebApplication'
import { FunctionComponent, useState } from 'react'
import { observer } from 'mobx-react-lite'
import HorizontalSeparator from '@/Components/Shared/HorizontalSeparator'
import Switch from '@/Components/Switch/Switch'
import PreferencesGroup from '../../PreferencesComponents/PreferencesGroup'
import PreferencesSegment from '../../PreferencesComponents/PreferencesSegment'
import usePreference from '@/Hooks/usePreference'
import { c } from 'ttag'

type Props = {
  application: WebApplication
}

export const AndroidConfirmBeforeExitKey = 'ConfirmBeforeExit'

const Defaults: FunctionComponent<Props> = ({ application }) => {
  const [androidConfirmBeforeExit, setAndroidConfirmBeforeExit] = useState(
    () => (application.getValue(AndroidConfirmBeforeExitKey) as boolean) ?? true,
  )

  const spellcheck = usePreference(PrefKey.EditorSpellcheck)

  const restoreEditorPosition = usePreference(PrefKey.RestoreEditorPosition)

  const addNoteToParentFolders = usePreference(PrefKey.NoteAddToParentFolders)

  const showScrollToBottomButton = usePreference(PrefKey.ShowScrollToBottomButton)

  const toggleSpellcheck = () => {
    application.toggleGlobalSpellcheck().catch(console.error)
  }

  const toggleRestoreEditorPosition = () => {
    const next = !restoreEditorPosition
    void application
      .setPreference(PrefKey.RestoreEditorPosition, next)
      .then(() => {
        if (next) {
          return application.setPreference(PrefKey.RestoreEditorPositionEnabledAt, Date.now())
        }
      })
      .catch(console.error)
  }

  const toggleAndroidConfirmBeforeExit = () => {
    const newValue = !androidConfirmBeforeExit
    setAndroidConfirmBeforeExit(newValue)
    application.setValue(AndroidConfirmBeforeExitKey, newValue)
  }

  return (
    <PreferencesGroup>
      <PreferencesSegment>
        <Title>{c('B6.Preferences.General.Title').t`Defaults`}</Title>
        {application.platform === Platform.Android && (
          <>
            <div className="flex justify-between gap-2 md:items-center">
              <div className="flex flex-col">
                <Subtitle>{c('B6.Preferences.General.Subtitle').t`Always ask before closing app (Android)`}</Subtitle>
                <Text>{c('B6.Preferences.General.Info')
                  .t`Whether a confirmation dialog should be shown before closing the app.`}</Text>
              </div>
              <Switch onChange={toggleAndroidConfirmBeforeExit} checked={androidConfirmBeforeExit} />
            </div>
            <HorizontalSeparator classes="my-4" />
          </>
        )}
        <div className="flex justify-between gap-2 md:items-center">
          <div className="flex flex-col">
            <Subtitle>{c('B6.Preferences.General.Subtitle').t`Spellcheck`}</Subtitle>
            <Text>
              {c('B6.Preferences.General.Info')
                .t`The default spellcheck value for new notes. Spellcheck can be configured per note from the note context menu. Spellcheck may degrade overall typing performance with long notes.`}
            </Text>
          </div>
          <Switch onChange={toggleSpellcheck} checked={spellcheck} />
        </div>
        <HorizontalSeparator classes="my-4" />
        {application.featuresController.hasRestoreEditorPosition && (
          <>
            <div className="flex justify-between gap-2 md:items-center">
              <div className="flex flex-col">
                <Subtitle>{c('B6.Preferences.General.Subtitle').t`Restore cursor position`}</Subtitle>
                <Text>
                  {c('B6.Preferences.General.Info')
                    .t`When enabled, reopening a note restores the caret to where you left off, synced across your devices. The editor will also be focused automatically whenever you navigate to a note.`}
                </Text>
              </div>
              <Switch onChange={toggleRestoreEditorPosition} checked={restoreEditorPosition} />
            </div>
            <HorizontalSeparator classes="my-4" />
          </>
        )}
        {application.featuresController.hasScrollToBottom && (
          <>
            <div className="flex justify-between gap-2 md:items-center">
              <div className="flex flex-col">
                <Subtitle>{c('B6.Preferences.General.Subtitle').t`Show scroll to bottom`}</Subtitle>
                <Text>
                  {c('B6.Preferences.General.Info')
                    .t`When enabled, a button appears in long notes to quickly scroll to the end.`}
                </Text>
              </div>
              <Switch
                onChange={() => {
                  application
                    .setPreference(PrefKey.ShowScrollToBottomButton, !showScrollToBottomButton)
                    .catch(console.error)
                }}
                checked={showScrollToBottomButton}
              />
            </div>
            <HorizontalSeparator classes="my-4" />
          </>
        )}
      </PreferencesSegment>
    </PreferencesGroup>
  )
}

export default observer(Defaults)
