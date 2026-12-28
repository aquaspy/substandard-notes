import { useCallback, useEffect, useMemo, useState } from 'react'
import { ServerType } from './ServerType'
import DecoratedInput from '@/Components/Input/DecoratedInput'
import Icon from '@/Components/Icon/Icon'
import { useApplication } from '@/Components/ApplicationProvider'
import { isDesktopApplication } from '@/Utils'
import RadioButtonGroup from '@/Components/RadioButtonGroup/RadioButtonGroup'
import { c } from 'ttag'

type Props = {
  className?: string
}

const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:[/?#]|$)/i

/**
 * External data crosses a boundary here: trim, add a scheme when missing,
 * reject non-http(s) and credentials, and drop the trailing slash so the same
 * server always compares equal to the stored host.
 */
export function normalizeServerUrl(raw: string): { url?: string; error?: string } {
  const trimmed = raw.trim()
  if (!trimmed) {
    return { error: c('B1.Account.SignIn.Error').t`Enter a server address.` }
  }

  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
  const candidate = hasScheme ? trimmed : (LOCAL_HOST.test(trimmed) ? 'http://' : 'https://') + trimmed

  let parsed: URL
  try {
    parsed = new URL(candidate)
  } catch {
    return { error: c('B1.Account.SignIn.Error').t`Enter a valid server address.` }
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { error: c('B1.Account.SignIn.Error').t`Only http and https servers are supported.` }
  }

  if (parsed.username || parsed.password) {
    return { error: c('B1.Account.SignIn.Error').t`Remove the username and password from the server address.` }
  }

  parsed.hash = ''

  return { url: parsed.toString().replace(/\/$/, '') }
}

export function deriveWebSocketUrl(host: string): string | undefined {
  try {
    const url = new URL(host)
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    url.hash = ''
    return url.toString().replace(/\/$/, '')
  } catch {
    return undefined
  }
}

const ServerPicker = ({ className }: Props) => {
  const application = useApplication()
  const defaultHost = application.options.defaultHost

  const [currentType, setCurrentType] = useState<ServerType>('standard')
  const [customServerInput, setCustomServerInput] = useState('')
  const [validationError, setValidationError] = useState<string | undefined>()

  const { server, setServer } = application.accountMenuController

  const determineServerType = useCallback(async () => {
    const homeServerUrl = await application.homeServer?.getHomeServerUrl()
    if (homeServerUrl && server === homeServerUrl) {
      setCurrentType('home server')
    } else if (server === defaultHost) {
      setCurrentType('standard')
    } else {
      setCurrentType('custom')
    }
  }, [application.homeServer, server, defaultHost])

  const handleSyncServerChange = useCallback(
    (server: string, websocketUrl?: string) => {
      setServer(server)
      void determineServerType()
      application.setCustomHost(server, websocketUrl).catch(console.error)
    },
    [application, setServer, determineServerType],
  )

  useEffect(() => {
    void determineServerType()
  }, [application, server, determineServerType])

  useEffect(() => {
    setCustomServerInput(server ?? '')
  }, [server])

  const commitCustomServer = useCallback(() => {
    const result = normalizeServerUrl(customServerInput)
    if (!result.url) {
      setValidationError(result.error)
      return
    }

    setValidationError(undefined)
    setCustomServerInput(result.url)
    handleSyncServerChange(result.url, deriveWebSocketUrl(result.url))
  }, [customServerInput, handleSyncServerChange])

  const selectTab = async (type: ServerType) => {
    setCurrentType(type)
    setValidationError(undefined)
    if (type === 'standard') {
      setCustomServerInput(defaultHost)
      handleSyncServerChange(defaultHost, application.options.webSocketUrl)
    } else if (type === 'custom') {
      setCustomServerInput(server ?? defaultHost)
    } else if (type === 'home server') {
      if (!application.homeServer) {
        application.alerts
          .alert(
            c('B1.Account.SignIn.Error')
              .t`Home server is not running. Please open the prefences and home server tab to start it.`,
          )
          .catch(console.error)

        return
      }

      const homeServerUrl = await application.homeServer.getHomeServerUrl()
      if (!homeServerUrl) {
        application.alerts
          .alert(
            c('B1.Account.SignIn.Error')
              .t`Home server is not running. Please open the prefences and home server tab to start it.`,
          )
          .catch(console.error)

        return
      }

      handleSyncServerChange(homeServerUrl)
    }
  }

  const options = useMemo(
    () =>
      [
        { label: c('B1.Account.SignIn.Option').t`Default`, value: 'standard' },
        { label: c('B1.Account.SignIn.Option').t`Custom`, value: 'custom' },
      ].concat(
        isDesktopApplication() ? [{ label: c('B1.Account.SignIn.Option').t`Home Server`, value: 'home server' }] : [],
      ) as {
        label: string
        value: ServerType
      }[],
    [],
  )

  return (
    <div className={`flex h-full flex-grow flex-col px-3 pb-1.5 ${className}`}>
      <div className="mb-2 flex font-bold">{c('B1.Account.SignIn.Label').t`Sync Server`}</div>
      <RadioButtonGroup value={currentType} items={options} onChange={selectTab} />
      {currentType === 'custom' && (
        <>
          <DecoratedInput
            className={{
              container: 'mt-1',
            }}
            type="text"
            left={[<Icon type="server" className="text-neutral" />]}
            placeholder={defaultHost}
            value={customServerInput}
            onChange={(value) => {
              setCustomServerInput(value)
              setValidationError(undefined)
            }}
            onBlur={commitCustomServer}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                commitCustomServer()
              }
            }}
            spellcheck={false}
            autocomplete={false}
          />
          {validationError && <div className="mt-1 px-1 text-xs text-danger">{validationError}</div>}
        </>
      )}
    </div>
  )
}

export default ServerPicker
