import puppeteer from 'puppeteer-core'
import fs from 'node:fs'

const CDP = process.env.ELECTRON_CDP || 'http://127.0.0.1:9223'
const PASSWORD = 'TestPassw0rd!2026'
const EMAIL = `electron45+${Date.now()}@example.com`
const LOG = '/tmp/opencode/electron45-e2e.log'

fs.writeFileSync(LOG, '')
function log(...parts) {
  const line = `[${new Date().toISOString()}] ${parts.join(' ')}`
  fs.appendFileSync(LOG, `${line}\n`)
  console.log(line)
}

async function clickText(page, matcher) {
  const ok = await page.evaluate(({ source, flags }) => {
    const re = new RegExp(source, flags)
    const els = [...document.querySelectorAll('button, [role="button"], a')]
    const el = els.find((e) => {
      const r = e.getBoundingClientRect()
      const s = getComputedStyle(e)
      return r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden' && re.test((e.textContent || '').trim())
    })
    if (!el) return false
    el.click()
    return true
  }, { source: matcher.source, flags: matcher.flags })
  if (!ok) throw new Error(`no clickable text ${matcher}`)
}

async function typeInto(page, selector, text) {
  await page.waitForSelector(selector, { visible: true, timeout: 30000 })
  await page.click(selector)
  await page.evaluate((sel) => {
    const el = document.querySelector(sel)
    if (el && 'value' in el) el.value = ''
  }, selector)
  await page.type(selector, text, { delay: 15 })
}

let browser
try {
  browser = await puppeteer.connect({ browserURL: CDP, defaultViewport: null })
  const pages = await browser.pages()
  const page = pages[0]
  if (!page) throw new Error('no page')
  log('PAGE', page.url())
  page.setDefaultTimeout(60000)

  await page.evaluate(() => {
    const el = [...document.querySelectorAll('button')].find((b) => /Not now/.test(b.textContent || ''))
    if (el) el.click()
  })
  await new Promise((r) => setTimeout(r, 500))

  const menuOpen = await page.evaluate(() => {
    const menu = document.querySelector('footer button[aria-haspopup="true"]')
    if (!menu) return false
    if (menu.getAttribute('aria-expanded') !== 'true') menu.click()
    return true
  })
  if (!menuOpen) await page.click('button[aria-haspopup="true"]')
  await new Promise((r) => setTimeout(r, 500))
  const hasCreate = await page.evaluate(() => [...document.querySelectorAll('button')].some((b) => /Create free account/.test(b.textContent || '')))
  if (!hasCreate) {
    await page.evaluate(() => {
      const menu = document.querySelector('footer button[aria-haspopup="true"]')
      if (menu && menu.getAttribute('aria-expanded') !== 'true') menu.click()
    })
    await new Promise((r) => setTimeout(r, 500))
  }
  await clickText(page, /Create free account/)
  await new Promise((r) => setTimeout(r, 500))
  await typeInto(page, 'input[type="email"]', EMAIL)
  await typeInto(page, 'input[type="password"]', PASSWORD)
  await clickText(page, /^Next$/)
  await new Promise((r) => setTimeout(r, 500))
  await typeInto(page, 'input[placeholder="Confirm password"]', PASSWORD)
  await clickText(page, /Create account & sign in/)
  await new Promise((r) => setTimeout(r, 6000))
  log('REGISTER', EMAIL)

  const noteText = `Electron 45 note ${Date.now()}`
  await page.click('button[aria-label^="Create a new note"]')
  await page.waitForSelector('#note-text-editor', { visible: true, timeout: 30000 })
  await typeInto(page, '#note-text-editor', noteText)
  await new Promise((r) => setTimeout(r, 3000))

  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector('button[aria-label^="Create a new note"]', { visible: true, timeout: 60000 })
  await new Promise((r) => setTimeout(r, 2000))
  await clickText(page, new RegExp(noteText.slice(0, 20)))
  await page.waitForSelector('#note-text-editor', { visible: true, timeout: 60000 })
  const value = await page.$eval('#note-text-editor', (el) => ('value' in el ? el.value : el.textContent))
  log('RELOAD', JSON.stringify(value))
  if (!value.includes(noteText)) throw new Error('note did not survive reload')
  log('E2E PASS')
  await browser.disconnect()
} catch (error) {
  log('E2E FAIL', error?.stack || String(error))
  if (browser) await browser.disconnect().catch(() => {})
  process.exitCode = 1
}
