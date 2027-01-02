import { LOCALES_BASE_PATH } from '@standardnotes/i18n'
import { resolveWebLocalesBasePath } from './WebLocaleService'

describe('resolveWebLocalesBasePath', () => {
  describe('desktop applications (Electron file://, Tauri tauri://, Windows https://tauri.localhost)', () => {
    it.each(['file:', 'tauri:', 'https:', 'http:'])(
      'returns web/locales on %s regardless of protocol',
      (protocol) => {
        expect(resolveWebLocalesBasePath(protocol, true)).toBe('web/locales')
      },
    )

    it('returns web/locales on tauri: — the embedded Tauri frontend origin', () => {
      // Regression: previously a non-file: protocol fell through to the absolute
      // '/locales', which does not exist under the bundled tauri:// origin.
      expect(resolveWebLocalesBasePath('tauri:', true)).toBe('web/locales')
    })
  })

  describe('mobile file:// shells (non-desktop)', () => {
    it('returns web-src/locales on file:', () => {
      expect(resolveWebLocalesBasePath('file:', false)).toBe('web-src/locales')
    })
  })

  describe('plain web app (non-desktop, http/https)', () => {
    it.each(['http:', 'https:'])('returns the absolute /locales on %s', (protocol) => {
      expect(resolveWebLocalesBasePath(protocol, false)).toBe(LOCALES_BASE_PATH)
      expect(resolveWebLocalesBasePath(protocol, false)).toBe('/locales')
    })
  })
})
