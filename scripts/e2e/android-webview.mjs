#!/usr/bin/env node
/**
 * End-to-end check inside the Android WebView, driven over Chrome DevTools.
 *
 * Uses puppeteer-core because Playwright's CDP client requires browser-context
 * management that Android WebView does not implement.
 *
 * Prerequisites:
 *   - emulator/device booted and the app launched
 *   - adb forward tcp:9222 localabstract:webview_devtools_remote_<pid>
 *
 * Usage:
 *   node scripts/e2e/android-webview.mjs
 */
import puppeteer from 'puppeteer-core'
import fs from 'node:fs'

const CDP = process.env.ANDROID_CDP || 'http://127.0.0.1:9222'
const PASSWORD = 'TestPassw0rd!2026'
const EMAIL = `androidtest+${Date.now()}@example.com`
const LOG = process.env.E2E_LOG || '/tmp/opencode/android-e2e.log'

fs.writeFileSync(LOG, '')
function log(...parts) {
  const line = `[${new Date().toISOString()}] ${parts.join(' ')}`
  fs.appendFileSync(LOG, `${line}\n`)
  console.log(line)
}

async function visible(page, selector) {
  return page.evaluate((value) => {
    const element = document.querySelector(value)
    if (!element) return false
    const rect = element.getBoundingClientRect()
    const style = getComputedStyle(element)
    return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none'
  }, selector)
}

async function clickSelector(page, selector) {
  if (!(await visible(page, selector))) throw new Error(`selector not visible: ${selector}`)
  await page.click(selector)
}

async function clickText(page, matcher) {
  const clicked = await page.evaluate(
    ({ source, flags }) => {
      const pattern = new RegExp(source, flags)
      const candidates = [...document.querySelectorAll('button, [role="button"], a')]
      const target = candidates.find((element) => {
        const rect = element.getBoundingClientRect()
        const style = getComputedStyle(element)
        const shown = rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none'
        return shown && !element.disabled && pattern.test((element.textContent || '').trim())
      })
      if (!target) return false
      target.click()
      return true
    },
    { source: matcher.source, flags: matcher.flags },
  )
  if (!clicked) throw new Error(`no clickable text matching ${matcher}`)
}

async function typeInto(page, selector, text) {
  await clickSelector(page, selector)
  await page.evaluate((value) => {
    const element = document.querySelector(value)
    if (element && 'value' in element) element.value = ''
  }, selector)
  await page.type(selector, text, { delay: 15 })
}

async function openAccountMenu(page) {
  const expanded = await page.evaluate(() => {
    const menu = document.querySelector('footer button[aria-haspopup="true"]')
    if (!menu) return null
    if (menu.getAttribute('aria-expanded') !== 'true') menu.click()
    return true
  })
  if (!expanded) await clickSelector(page, 'button[aria-haspopup="true"]')
  await new Promise((resolve) => setTimeout(resolve, 400))
}

async function createFreeAccount(page) {
  await openAccountMenu(page)
  for (let attempt = 0; attempt < 2; attempt++) {
    const exists = await page.evaluate(() => {
      const target = [...document.querySelectorAll('button')].find((element) =>
        /Create free account/.test((element.textContent || '').trim()),
      )
      return Boolean(target)
    })
    if (exists) break
    await openAccountMenu(page)
  }
  await clickText(page, /Create free account/)
  await new Promise((resolve) => setTimeout(resolve, 400))
  await typeInto(page, 'input[type="email"]', EMAIL)
  await typeInto(page, 'input[type="password"]', PASSWORD)
  await clickText(page, /^Next$/)
  await new Promise((resolve) => setTimeout(resolve, 400))
  await typeInto(page, 'input[placeholder="Confirm password"]', PASSWORD)
  await clickText(page, /Create account & sign in/)
  await new Promise((resolve) => setTimeout(resolve, 5500))
}

let browser
try {
  browser = await puppeteer.connect({ browserURL: CDP, defaultViewport: null })
  const pages = await browser.pages()
  const page = pages[0]
  if (!page) throw new Error('no WebView page exposed over CDP')
  log('PAGE', page.url())
  page.setDefaultTimeout(60000)

  await page.evaluate(() => {
    const notNow = [...document.querySelectorAll('button')].find((element) =>
      /Not now/.test((element.textContent || '').trim()),
    )
    if (notNow) notNow.click()
  })
  await new Promise((resolve) => setTimeout(resolve, 400))

  await createFreeAccount(page)
  log('REGISTER ok', EMAIL)

  const noteText = `Android WebView note ${Date.now()}`
  await clickSelector(page, 'button[aria-label^="Create a new note"]')
  await page.waitForSelector('#note-text-editor', { visible: true, timeout: 30000 })
  await typeInto(page, '#note-text-editor', noteText)
  await new Promise((resolve) => setTimeout(resolve, 3000))
  const typed = await page.$eval('#note-text-editor', (element) => ('value' in element ? element.value : element.textContent))
  if (!typed.includes(noteText)) throw new Error('note text was not entered before reload')

  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector('button[aria-label^="Create a new note"]', { visible: true, timeout: 60000 })
  await new Promise((resolve) => setTimeout(resolve, 2500))
  // After a reload the app shows the note list without selecting a note.
  await clickText(page, new RegExp(noteText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').slice(0, 24)))
  await page.waitForSelector('#note-text-editor', { visible: true, timeout: 60000 })
  await new Promise((resolve) => setTimeout(resolve, 1000))
  const persisted = await page.$eval('#note-text-editor', (element) => ('value' in element ? element.value : element.textContent))
  log('RELOAD value', JSON.stringify(persisted))
  if (!persisted.includes(noteText)) throw new Error('note did not survive reload in the Android WebView')

  log('ANDROID WEBVIEW RESULT PASS')
  await browser.disconnect()
} catch (error) {
  log('ANDROID WEBVIEW RESULT FAIL', error?.stack || String(error))
  if (browser) await browser.disconnect().catch(() => {})
  process.exitCode = 1
}
