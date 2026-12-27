import { Title, Subtitle, Text } from '@/Components/Preferences/PreferencesComponents/Content'
import HorizontalSeparator from '@/Components/Shared/HorizontalSeparator'
import PreferencesPane from '../PreferencesComponents/PreferencesPane'
import PreferencesGroup from '../PreferencesComponents/PreferencesGroup'
import PreferencesSegment from '../PreferencesComponents/PreferencesSegment'
import { AppName } from '@standardnotes/features'
import { c } from 'ttag'

const HelpAndFeedback = () => {
  return (
    <PreferencesPane>
      <PreferencesGroup>
        <PreferencesSegment>
          <Title>{AppName}</Title>
          <div className="h-2 w-full" />
          <Subtitle>{c('B7.FilesSubscriptionHelp.Help.Confirmation').t`Who can read my private notes?`}</Subtitle>
          <Text>
            {c('B7.FilesSubscriptionHelp.Help.Info')
              .t`No one but you. Notes are end-to-end encrypted with your password before they ever leave this device, and your self-hosted server only stores ciphertext it cannot decrypt.`}
          </Text>
        </PreferencesSegment>
        <HorizontalSeparator classes="my-4" />
        <PreferencesSegment>
          <Subtitle>{c('B6.Preferences.Other.Label').t`About this app`}</Subtitle>
          <Text>
            {c('B6.Preferences.Other.Label')
              .t`Retro Notes is a community fork of Standard Notes, kept deliberately simple: plain-text notes, flat tags, end-to-end encryption, and sync with your own server. There are no paid plans — every feature this app offers is available to every account.`}
          </Text>
        </PreferencesSegment>
        <HorizontalSeparator classes="my-4" />
        <PreferencesSegment>
          <Subtitle>{c('B6.Preferences.Other.Label').t`Licenses`}</Subtitle>
          <Text>
            {c('B6.Preferences.Other.Label')
              .t`The web client is based on Standard Notes (AGPL-3.0) and the server on the Standard Notes server (GPL-3.0, some packages AGPL-3.0-or-later). Original license files and attribution are preserved in the source repositories.`}
          </Text>
        </PreferencesSegment>
      </PreferencesGroup>
    </PreferencesPane>
  )
}

export default HelpAndFeedback
