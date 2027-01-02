import { ANDROID_WEBVIEW_ORIGIN, isAllowedCorsOrigin, isAndroidWebViewOrigin } from './CorsOrigin'

describe('isAndroidWebViewOrigin', () => {
  it('accepts the exact Android WebView origin', () => {
    expect(ANDROID_WEBVIEW_ORIGIN).toBe('https://appassets.androidplatform.net')
    expect(isAndroidWebViewOrigin('https://appassets.androidplatform.net')).toBe(true)
  })

  it('rejects look-alike and malicious origins', () => {
    expect(isAndroidWebViewOrigin('https://appassets.androidplatform.net.evil.com')).toBe(false)
    expect(isAndroidWebViewOrigin('http://appassets.androidplatform.net')).toBe(false)
    expect(isAndroidWebViewOrigin('https://appassets.androidplatform.net:8443')).toBe(false)
    expect(isAndroidWebViewOrigin('https://appassets.androidplatform.net/')).toBe(false)
    expect(isAndroidWebViewOrigin('https://appassets.androidplatform.net/index.html')).toBe(false)
    expect(isAndroidWebViewOrigin('HTTPS://APPASSETS.ANDROIDPLATFORM.NET')).toBe(false)
    expect(isAndroidWebViewOrigin('https://evil.com/?https://appassets.androidplatform.net')).toBe(false)
  })

  it('rejects empty and non-Android origins', () => {
    expect(isAndroidWebViewOrigin(undefined)).toBe(false)
    expect(isAndroidWebViewOrigin(null)).toBe(false)
    expect(isAndroidWebViewOrigin('')).toBe(false)
    expect(isAndroidWebViewOrigin('null')).toBe(false)
    expect(isAndroidWebViewOrigin('http://localhost:8080')).toBe(false)
    expect(isAndroidWebViewOrigin('https://notes.example.com')).toBe(false)
    expect(isAndroidWebViewOrigin('file://')).toBe(false)
  })
})

describe('isAllowedCorsOrigin', () => {
  describe('open mode (no extra origins configured)', () => {
    it('allows any origin when the list is empty', () => {
      expect(isAllowedCorsOrigin('https://anything.example.com', [])).toBe(true)
      expect(isAllowedCorsOrigin(ANDROID_WEBVIEW_ORIGIN, [])).toBe(true)
      expect(isAllowedCorsOrigin(undefined, [])).toBe(true)
    })
  })

  describe('strict mode (extra origins configured)', () => {
    const extra = ['https://app.example.com']

    it('always allows the exact Android WebView origin', () => {
      expect(isAllowedCorsOrigin('https://appassets.androidplatform.net', extra)).toBe(true)
    })

    it('rejects spoofed Android WebView origins even in strict mode', () => {
      expect(isAllowedCorsOrigin('https://appassets.androidplatform.net.evil.com', extra)).toBe(false)
      expect(isAllowedCorsOrigin('http://appassets.androidplatform.net', extra)).toBe(false)
      expect(isAllowedCorsOrigin('https://appassets.androidplatform.net:8443', extra)).toBe(false)
      expect(isAllowedCorsOrigin('https://appassets.androidplatform.net/index.html', extra)).toBe(false)
    })

    it('keeps allowing the pre-existing inherent origins', () => {
      expect(isAllowedCorsOrigin('file://', extra)).toBe(true)
      expect(isAllowedCorsOrigin('file:///home/user/app/index.html', extra)).toBe(true)
      expect(isAllowedCorsOrigin('moz-extension://abc123', extra)).toBe(true)
      expect(isAllowedCorsOrigin('http://localhost', extra)).toBe(true)
      expect(isAllowedCorsOrigin('http://localhost:8080', extra)).toBe(true)
      expect(isAllowedCorsOrigin(undefined, extra)).toBe(true)
      expect(isAllowedCorsOrigin('null', extra)).toBe(true)
    })

    it('rejects spoofed localhost origins that merely contain the pattern', () => {
      // The localhost regex is anchored (^...$): anything with a prefix,
      // suffix, userinfo trick, path or non-numeric port must be rejected.
      expect(isAllowedCorsOrigin('http://localhost:8080.evil.com', extra)).toBe(false)
      expect(isAllowedCorsOrigin('http://localhost:8080@evil.com', extra)).toBe(false)
      expect(isAllowedCorsOrigin('https://evil.com/http://localhost:3123', extra)).toBe(false)
      expect(isAllowedCorsOrigin('http://localhost:8080/path', extra)).toBe(false)
      expect(isAllowedCorsOrigin('http://localhost:8080?', extra)).toBe(false)
      expect(isAllowedCorsOrigin('http://localhost:abc', extra)).toBe(false)
      expect(isAllowedCorsOrigin('http://localhost:', extra)).toBe(false)
      expect(isAllowedCorsOrigin('https://localhost:8080', extra)).toBe(false)
      expect(isAllowedCorsOrigin('http://127.0.0.1:8080', extra)).toBe(false)
    })

    it('allows origins present in the extra list', () => {
      expect(isAllowedCorsOrigin('https://app.example.com', extra)).toBe(true)
    })

    it('rejects origins that are neither inherent nor listed', () => {
      expect(isAllowedCorsOrigin('https://evil.example.com', extra)).toBe(false)
      expect(isAllowedCorsOrigin('https://other.example.com', extra)).toBe(false)
    })
  })
})
