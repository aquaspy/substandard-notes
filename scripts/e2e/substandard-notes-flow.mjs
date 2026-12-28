#!/usr/bin/env node
/**
 * End-to-end flow against a running Substandard Notes stack.
 *
 * Covers register, note persistence across reload, tag creation, UI text scan,
 * server restart, and a fresh-context login that proves data survived.
 *
 * Environment:
 *   BASE_URL     default http://localhost:8080
 *   COMPOSE      default "docker compose"
 *   SHOTS_DIR    default /tmp/opencode/substandard-notes-shots
 *   E2E_LOG      default /tmp/opencode/substandard-notes-e2e.log
 *   CHROME_PATH  default /usr/bin/chromium
 */
import { chromium } from 'playwright-core'
import { execSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(HERE, '../..')
const BASE = process.env.BASE_URL || 'http://localhost:8080'
const COMPOSE = process.env.COMPOSE || 'docker compose'
const SHOTS = process.env.SHOTS_DIR || '/tmp/opencode/substandard-notes-shots'
const LOG = process.env.E2E_LOG || '/tmp/opencode/substandard-notes-e2e.log'
const CHROME = process.env.CHROME_PATH || '/usr/bin/chromium'
const PASSWORD = 'TestPassw0rd!2026'
const EMAIL = process.env.E2E_EMAIL || `e2etest+${Date.now()}@example.com`

fs.mkdirSync(SHOTS, { recursive: true })
fs.mkdirSync(path.dirname(LOG), { recursive: true })
fs.writeFileSync(LOG, '')

function log(...parts) {
  const line = `[${new Date().toISOString()}] ${parts.join(' ')}`
  fs.appendFileSync(LOG, `${line}\n`)
  console.log(line)
}

function compose(args, options = {}) {
  return execSync(`${COMPOSE} ${args}`, { cwd: REPO, encoding: 'utf8', ...options })
}

const browser = await chromium.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
})

async function makePage() {
  const context = await browser.newContext({ acceptDownloads: true })
  const page = await context.newPage()
  const logs = []
  page.on('console', (msg) => logs.push(`[console:${msg.type()}] ${msg.text()}`))
  page.on('pageerror', (error) => logs.push(`[pageerror] ${error.message}`))
  page.on('requestfailed', (request) => logs.push(`[requestfailed] ${request.method()} ${request.url()} ${request.failure()?.errorText}`))
  return { context, page, logs }
}

async function dismissSpotlight(page) {
  const notNow = page.locator('button:visible', { hasText: 'Not now' })
  if (await notNow.count()) {
    await notNow.first().click()
    await page.waitForTimeout(250)
  }
}

async function openAccountMenu(page) {
  const menu = page.locator('footer button[aria-haspopup="true"]').first()
  if (await menu.count()) {
    if ((await menu.getAttribute('aria-expanded')) !== 'true') await menu.click()
  }
  await page.waitForTimeout(350)
}

async function register(page) {
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.waitForTimeout(700)
  await dismissSpotlight(page)
  await openAccountMenu(page)
  if (!(await page.locator('button:visible', { hasText: 'Create free account' }).count())) {
    await openAccountMenu(page)
  }
  await page.locator('button:visible', { hasText: 'Create free account' }).first().click()
  await page.waitForTimeout(300)
  await page.locator('input[type="email"]:visible').fill(EMAIL)
  await page.locator('input[type="password"]:visible').fill(PASSWORD)
  await page.locator('button:visible', { hasText: /^Next$/ }).first().click()
  await page.waitForTimeout(300)
  await page.locator('input[placeholder="Confirm password"]:visible').fill(PASSWORD)
  await page.locator('button:visible', { hasText: 'Create account & sign in' }).first().click()
  await page.waitForTimeout(4500)
}

async function signIn(page) {
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.waitForTimeout(700)
  await dismissSpotlight(page)
  await openAccountMenu(page)
  await page.locator('button:visible', { hasText: /^Sign in$/ }).last().click()
  await page.waitForTimeout(300)
  await page.locator('input[type="email"]:visible').fill(EMAIL)
  await page.locator('input[type="password"]:visible').fill(PASSWORD)
  await page.locator('button:visible', { hasText: /^Sign in$/ }).last().click()
  await page.waitForTimeout(4500)
}

const forbiddenText = /\b(super|files?|folders?|listed|clipper|moments|vaults?|upgrade|plans?|markdown|sheets)\b/i

async function scan(page, surface) {
  const visible = await page.locator('body').innerText()
  const lines = visible
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && forbiddenText.test(line))
  log(`SCAN ${surface}`, lines.length ? JSON.stringify(lines) : 'clean')
  if (lines.length) throw new Error(`forbidden visible UI text on ${surface}: ${JSON.stringify(lines)}`)
}

async function malformedUrlStatus() {
  const base = new URL(BASE)
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: base.hostname, port: Number(base.port || 80), path: '//[', method: 'GET' },
      (res) => {
        res.resume()
        resolve(res.statusCode)
      },
    )
    req.on('error', reject)
    req.end()
  })
}

async function waitForHealthy(container) {
  for (let attempt = 0; attempt < 40; attempt++) {
    const status = execSync(`docker inspect -f '{{.State.Health.Status}}' ${container}`, { encoding: 'utf8' }).trim()
    if (status === 'healthy') return true
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  return false
}

try {
  const { page } = await makePage()
  await register(page)
  log('REGISTER ok', EMAIL)
  log('CONFIG defaultSyncServer', await page.evaluate(() => window.defaultSyncServer))

  const cookies = await page.context().cookies()
  const refreshCookie = cookies.find((cookie) => cookie.name.startsWith('refresh_token_'))
  log('REFRESH cookie path', refreshCookie?.path)
  if (refreshCookie && refreshCookie.path !== '/api/v1/sessions/refresh') {
    throw new Error(`unexpected refresh cookie path: ${refreshCookie.path}`)
  }

  const malformed = await malformedUrlStatus()
  log('MALFORMED raw //[ status', malformed)
  if (malformed !== 400) throw new Error(`expected 400 for malformed URL, got ${malformed}`)
  const health = await page.request.get(`${BASE}/healthz`)
  if (health.status() !== 200) throw new Error('web server crashed on malformed URL')

  const noteText = `Substandard Notes E2E note ${Date.now()}`
  await page.locator('button[aria-label^="Create a new note"]').first().click()
  await page.waitForTimeout(1000)
  await page.locator('#note-text-editor').fill(noteText)
  await page.waitForTimeout(2000)
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForTimeout(1500)
  const persisted = await page.locator('#note-text-editor').inputValue()
  if (persisted !== noteText) throw new Error(`note did not persist after reload: ${JSON.stringify(persisted)}`)
  log('RELOAD note ok')

  await page.locator('button[aria-label^="Create a new tag"]').first().click()
  await page.waitForTimeout(300)
  const tagInput = page.locator('input.title.editing:visible')
  await tagInput.fill('e2e')
  await tagInput.press('Enter')
  await page.waitForTimeout(1000)
  await page.locator('button:visible', { hasText: /^Notes/ }).first().click()
  await page.waitForTimeout(700)
  await page.locator('button[aria-label="Note options menu"]').click()
  await page.waitForTimeout(300)
  await page.getByRole('menuitem', { name: /^Add tag$/ }).click()
  await page.waitForTimeout(300)
  await page.getByRole('menuitem', { name: /^e2e$/ }).click()
  await page.waitForTimeout(800)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)
  log('TAG created and applied')

  await scan(page, 'main')

  const serverContainer = compose('ps -q server').trim()
  if (!serverContainer) throw new Error('server container not found')
  log('RESTART server container', serverContainer)
  compose('restart server', { stdio: 'inherit' })
  if (!(await waitForHealthy(serverContainer))) throw new Error('server did not become healthy after restart')
  log('SERVER healthy after restart')

  const { page: fresh } = await makePage()
  await signIn(fresh)
  const afterRestart = await fresh.locator('body').innerText()
  if (!afterRestart.includes(noteText) || !afterRestart.includes('e2e')) {
    throw new Error('data did not persist after container restart')
  }
  await scan(fresh, 'after-restart')
  log('E2E RESULT PASS')
  await browser.close()
} catch (error) {
  log('E2E RESULT FAIL', error?.stack || String(error))
  await browser.close().catch(() => {})
  process.exitCode = 1
}
